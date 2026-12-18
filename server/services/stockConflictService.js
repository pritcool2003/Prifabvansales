const db = require('../database');
const auditService = require('./auditService');
const orderService = require('./orderService');
const { assertOrderCanSync } = require('./syncConflictService');

const PRICE_REFUSALS = new Set(['PRICE_CHANGED', 'PRICE_RULE_CONFLICT', 'INVALID_ORDER_LINE', 'PRODUCT_NOT_FOUND', 'DISCOUNT_NOT_PERMITTED']);

/**
 * Inventory conflict policy for offline sales (M4).
 *  - A sale captured offline is applied only if the salesman's van still holds the stock. If not, the operation is
 *    rejected with STOCK_CONFLICT and its payload is parked here (never silently accepted as negative stock).
 *  - A supervisor resolves it: REJECT (nothing posted), or APPROVE_OVERRIDE with a mandatory reason; the sale is then
 *    posted, the negative balance is flagged in the ledger metadata and an audit entry records who approved and why.
 */
class StockConflictError extends Error {
  constructor(message, statusCode = 400, code = 'STOCK_CONFLICT_ERROR', details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const MIN_REASON = 10;
const uid = (user) => user?.userId || user?.id || null;

/** Park the operation (idempotent per clientRequestId + salesman). Called by POST /api/sync/push on STOCK_CONFLICT. */
async function record({ clientRequestId, entity = 'orders', salesmanId, payload, error }) {
  if (!clientRequestId || !salesmanId) return null;
  const details = error?.details || null;
  const row = await db.prisma.stockConflict.upsert({
    where: { clientRequestId_salesmanId: { clientRequestId, salesmanId } },
    update: { details },
    create: { clientRequestId, entity, salesmanId, payload, details }
  });
  await auditService.recordSafe({
    actor: { userId: salesmanId }, entity: 'StockConflict', entityId: row.id, action: 'STOCK_CONFLICT_RAISED',
    details: { clientRequestId, ...details }
  });
  return row;
}

async function list({ status, limit = 100 } = {}) {
  return db.prisma.stockConflict.findMany({
    where: status ? { status: String(status).toUpperCase() } : {},
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500)
  });
}

const lockPending = async (tx, id) => {
  await tx.$queryRaw`SELECT id FROM stock_conflicts WHERE id = ${id} FOR UPDATE`;
  const row = await tx.stockConflict.findUnique({ where: { id } });
  if (!row) throw new StockConflictError('Conflict not found', 404, 'NOT_FOUND');
  if (row.status !== 'PENDING') throw new StockConflictError(`Conflict is already ${row.status}`, 409, 'INVALID_STATE');
  return row;
};

async function reject(id, reason, user) {
  const why = String(reason || '').trim();
  if (why.length < MIN_REASON) throw new StockConflictError(`A reason of at least ${MIN_REASON} characters is required`, 400, 'REASON_REQUIRED');
  return db.prisma.$transaction(async (tx) => {
    await lockPending(tx, id);
    const row = await tx.stockConflict.update({ where: { id }, data: { status: 'REJECTED', resolutionReason: why, resolvedById: uid(user), resolvedAt: new Date() } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'StockConflict', entityId: id, action: 'STOCK_CONFLICT_REJECTED', details: { reason: why, clientRequestId: row.clientRequestId } });
    return row;
  });
}

async function approveOverride(id, reason, user) {
  const why = String(reason || '').trim();
  if (why.length < MIN_REASON) throw new StockConflictError(`An override reason of at least ${MIN_REASON} characters is required`, 400, 'REASON_REQUIRED');
  const pending = await db.prisma.stockConflict.findUnique({ where: { id } });
  if (!pending) throw new StockConflictError('Conflict not found', 404, 'NOT_FOUND');
  if (pending.status !== 'PENDING') throw new StockConflictError(`Conflict is already ${pending.status}`, 409, 'INVALID_STATE');

  // VS-PRICING-1 (D-2): the parked prices must still be acceptable at the approval instant (server clock). A refusal leaves the
  // conflict PENDING, posts nothing and records who tried, when, and what the expected price was. Request fields other than
  // the reason are never read, so an approver cannot change a price.
  const salesman = { role: 'SALESMAN', userId: pending.salesmanId };
  const approvalInstant = new Date();
  let priceCheck;
  try {
    priceCheck = await assertOrderCanSync({ ...pending.payload }, salesman, { t: approvalInstant });
  } catch (error) {
    if (PRICE_REFUSALS.has(error.code)) {
      const ev = error.evidence || {};
      await auditService.record({
        prisma: db.prisma, actor: { userId: uid(user) }, entity: 'StockConflict', entityId: id, action: 'STOCK_OVERRIDE_PRICE_REFUSED',
        details: { code: error.code, productId: ev.productId ?? error.details?.productId ?? null, submittedPrice: ev.submittedPrice ?? null,
          expectedPriceAtApproval: ev.expectedPriceAtApproval ?? null, approvalInstant: approvalInstant.toISOString(), reason: why, clientRequestId: pending.clientRequestId }
      });
    }
    throw error;
  }

  // Claim first (row lock), then post the order as the salesman with the override flag, then record the outcome.
  const claimed = await db.prisma.$transaction(async (tx) => {
    const row = await lockPending(tx, id);
    return tx.stockConflict.update({ where: { id }, data: { status: 'APPROVED_OVERRIDE', resolutionReason: why, resolvedById: uid(user), resolvedAt: new Date() } });
  });
  try {
    const order = await orderService.createOrder(
      { ...claimed.payload, clientRequestId: claimed.clientRequestId },
      { role: 'SALESMAN', userId: claimed.salesmanId },
      { isOfflineSync: true, allowNegativeStock: true, overrideReason: why, overrideById: uid(user) }
    );
    const row = await db.prisma.stockConflict.update({ where: { id }, data: { resultingOrderId: order.id } });
    await auditService.record({
      prisma: db.prisma, actor: { userId: uid(user) }, entity: 'StockConflict', entityId: id, action: 'STOCK_OVERRIDE_APPROVED',
      details: { reason: why, clientRequestId: claimed.clientRequestId, orderId: order.id, salesmanId: claimed.salesmanId, conflict: claimed.details,
        approvalInstant: approvalInstant.toISOString(),
        lines: priceCheck.lines.map((l) => ({ productId: l.productId, submittedPrice: l.submittedPrice, expectedPriceAtApproval: l.expectedPriceAtApproval, acceptanceBasis: l.acceptanceBasis })) }
    });
    return { conflict: row, order };
  } catch (error) {
    // Posting failed: return the conflict to PENDING so it can be handled again.
    await db.prisma.stockConflict.update({ where: { id }, data: { status: 'PENDING', resolutionReason: null, resolvedById: null, resolvedAt: null } });
    throw error;
  }
}

module.exports = { StockConflictError, record, list, reject, approveOverride };
