/**
 * Targets and achievement (competitor coverage, 2026-12-24): WINIT "advanced target setting: customer-wise and item-wise",
 * SalesWorx "target progress". Replaces the placeholder zeros the targets API returned before.
 *
 * Definitions (one place; documented in docs/takeover/COMPETITOR_COVERAGE.md):
 *  - Period = calendar month in UAE time (Asia/Dubai, UTC+4, no daylight saving).
 *  - Sales actual = invoice subtotals (excluding VAT, after discounts) of the salesman's orders, invoices created in the month,
 *    not cancelled, not deleted; minus approved credit notes (excluding VAT) dated in the month against his invoices.
 *  - Collections actual = collections received by the salesman in the month (not deleted).
 *  - Product line: quantity and amount (line total minus VAT) of that product on his invoices in the month.
 *  - Customer line: invoice subtotals of his invoices to that customer in the month.
 */
const { Prisma } = require('@prisma/client');
const db = require('../database');
const auditService = require('./auditService');

class TargetError extends Error {
  constructor(message, statusCode = 400, code = 'TARGET_ERROR', details) { super(message); this.statusCode = statusCode; this.code = code; this.details = details; }
}

const UAE_OFFSET_MS = 4 * 60 * 60 * 1000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pct = (actual, target) => (Number(target) > 0 ? Math.round((Number(actual) / Number(target)) * 1000) / 10 : null);

function periodRange(month, year) {
  const m = Number(month); const y = Number(year);
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000 || y > 2100) throw new TargetError('Invalid target period', 400, 'INVALID_PERIOD');
  return { start: new Date(Date.UTC(y, m - 1, 1) - UAE_OFFSET_MS), end: new Date(Date.UTC(y, m, 1) - UAE_OFFSET_MS) };
}

async function achievementFor(target) {
  const { start, end } = periodRange(target.targetPeriodMonth, target.targetPeriodYear);
  const salesmanId = target.salesmanId;
  const invoiceWhere = Prisma.sql`i.deleted_at IS NULL AND i.status <> 'CANCELLED' AND i.created_at >= ${start} AND i.created_at < ${end} AND o.salesman_id = ${salesmanId}`;
  const [salesRow] = await db.prisma.$queryRaw`SELECT COALESCE(SUM(i.subtotal), 0) AS amount FROM invoices i JOIN orders o ON o.id = i.order_id WHERE ${invoiceWhere}`;
  const [creditRow] = await db.prisma.$queryRaw`
    SELECT COALESCE(SUM(cn.total_ex_vat), 0) AS amount FROM credit_notes cn
    JOIN invoices i ON i.id = cn.original_invoice_id JOIN orders o ON o.id = i.order_id
    WHERE cn.status = 'Approved' AND cn.date >= ${start} AND cn.date < ${end} AND o.salesman_id = ${salesmanId}`;
  const collected = await db.prisma.collection.aggregate({ _sum: { amount: true }, where: { receivedById: salesmanId, deletedAt: null, collectedAt: { gte: start, lt: end } } });

  const lines = target.lines || [];
  const productIds = lines.filter((l) => l.kind === 'PRODUCT' && l.productId).map((l) => l.productId);
  const customerIds = lines.filter((l) => l.kind === 'CUSTOMER' && l.customerId).map((l) => l.customerId);
  const productActuals = new Map();
  if (productIds.length) {
    const rows = await db.prisma.$queryRaw`
      SELECT ii.product_id, COALESCE(SUM(ii.qty), 0) AS qty, COALESCE(SUM(ii.total - ii.tax), 0) AS amount
      FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id JOIN orders o ON o.id = i.order_id
      WHERE ${invoiceWhere} AND ii.product_id IN (${Prisma.join(productIds)}) GROUP BY ii.product_id`;
    rows.forEach((r) => productActuals.set(r.product_id, { quantity: Number(r.qty), amount: round2(r.amount) }));
  }
  const customerActuals = new Map();
  if (customerIds.length) {
    const rows = await db.prisma.$queryRaw`
      SELECT o.customer_id, COALESCE(SUM(i.subtotal), 0) AS amount FROM invoices i JOIN orders o ON o.id = i.order_id
      WHERE ${invoiceWhere} AND o.customer_id IN (${Prisma.join(customerIds)}) GROUP BY o.customer_id`;
    rows.forEach((r) => customerActuals.set(r.customer_id, { amount: round2(r.amount) }));
  }

  const actualSales = round2(Number(salesRow.amount) - Number(creditRow.amount));
  const actualCollections = round2(collected._sum.amount || 0);
  return {
    period: { month: target.targetPeriodMonth, year: target.targetPeriodYear, start, end },
    actualSales, actualCollections,
    salesAchievementPercentage: pct(actualSales, target.salesTargetAmount),
    collectionAchievementPercentage: pct(actualCollections, target.collectionTargetAmount),
    lines: lines.map((l) => {
      const a = l.kind === 'PRODUCT' ? productActuals.get(l.productId) || { quantity: 0, amount: 0 } : customerActuals.get(l.customerId) || { amount: 0 };
      return {
        id: l.id, kind: l.kind, productId: l.productId, customerId: l.customerId,
        name: l.product?.name || l.customer?.name || null,
        targetQuantity: l.targetQuantity === null ? null : Number(l.targetQuantity), targetAmount: l.targetAmount === null ? null : Number(l.targetAmount),
        actualQuantity: a.quantity ?? null, actualAmount: a.amount,
        quantityAchievementPercentage: l.targetQuantity === null ? null : pct(a.quantity || 0, l.targetQuantity),
        amountAchievementPercentage: l.targetAmount === null ? null : pct(a.amount, l.targetAmount),
      };
    }),
  };
}

const targetInclude = { salesman: { select: { id: true, name: true, email: true } }, lines: { include: { product: { select: { name: true, itemCode: true } }, customer: { select: { name: true, customerCode: true } } }, orderBy: { createdAt: 'asc' } } };

async function replaceLines(targetId, lines, user) {
  if (!Array.isArray(lines)) throw new TargetError('lines must be an array', 400, 'INVALID_LINES');
  if (lines.length > 500) throw new TargetError('At most 500 target lines', 400, 'TOO_MANY_LINES');
  const seen = new Set();
  const data = lines.map((l, i) => {
    const kind = String(l.kind || '').toUpperCase();
    if (!['PRODUCT', 'CUSTOMER'].includes(kind)) throw new TargetError(`Line ${i + 1}: kind must be PRODUCT or CUSTOMER`, 400, 'INVALID_LINES');
    const ref = kind === 'PRODUCT' ? l.productId : l.customerId;
    if (!ref || typeof ref !== 'string') throw new TargetError(`Line ${i + 1}: ${kind === 'PRODUCT' ? 'productId' : 'customerId'} is required`, 400, 'INVALID_LINES');
    if (seen.has(`${kind}:${ref}`)) throw new TargetError(`Line ${i + 1}: duplicate ${kind.toLowerCase()}`, 400, 'DUPLICATE_LINE');
    seen.add(`${kind}:${ref}`);
    const q = l.targetQuantity === undefined || l.targetQuantity === null || l.targetQuantity === '' ? null : Number(l.targetQuantity);
    const a = l.targetAmount === undefined || l.targetAmount === null || l.targetAmount === '' ? null : Number(l.targetAmount);
    if ((q !== null && (!Number.isFinite(q) || q <= 0)) || (a !== null && (!Number.isFinite(a) || a <= 0)) || (q === null && a === null)) {
      throw new TargetError(`Line ${i + 1}: give a positive target quantity and/or amount`, 400, 'INVALID_LINES');
    }
    if (kind === 'CUSTOMER' && q !== null) throw new TargetError(`Line ${i + 1}: customer targets are amounts`, 400, 'INVALID_LINES');
    return { kind, productId: kind === 'PRODUCT' ? ref : null, customerId: kind === 'CUSTOMER' ? ref : null, targetQuantity: q, targetAmount: a };
  });
  return db.prisma.$transaction(async (tx) => {
    const target = await tx.salesTarget.findUnique({ where: { id: targetId } });
    if (!target) throw new TargetError('Target not found', 404, 'TARGET_NOT_FOUND');
    const pids = data.filter((d) => d.productId).map((d) => d.productId);
    const cids = data.filter((d) => d.customerId).map((d) => d.customerId);
    if (pids.length && (await tx.product.count({ where: { id: { in: pids } } })) !== pids.length) throw new TargetError('Unknown product in target lines', 400, 'PRODUCT_NOT_FOUND');
    if (cids.length && (await tx.customer.count({ where: { id: { in: cids }, deletedAt: null } })) !== cids.length) throw new TargetError('Unknown customer in target lines', 400, 'CUSTOMER_NOT_FOUND');
    await tx.salesTargetLine.deleteMany({ where: { targetId } });
    if (data.length) await tx.salesTargetLine.createMany({ data: data.map((d) => ({ ...d, targetId })) });
    await auditService.record({ prisma: tx, actor: user, entity: 'SalesTarget', entityId: targetId, action: 'TARGET_LINES_REPLACED', details: { lines: data.length } });
    return tx.salesTarget.findUnique({ where: { id: targetId }, include: targetInclude });
  });
}

/** Current month's target (UAE time) with achievement, for the salesman's own dashboard. */
async function myCurrentTarget(user, now = new Date()) {
  const local = new Date(now.getTime() + UAE_OFFSET_MS);
  const target = await db.prisma.salesTarget.findUnique({
    where: { salesmanId_targetPeriodMonth_targetPeriodYear: { salesmanId: user.userId, targetPeriodMonth: local.getUTCMonth() + 1, targetPeriodYear: local.getUTCFullYear() } },
    include: targetInclude,
  });
  if (!target) return null;
  return { target: serialize(target), achievement: await achievementFor(target) };
}

/** The salesman's own month (UAE time): what he did, and the share of his sales target when the office has set one. */
async function myMonth(user, now = new Date()) {
  const local = new Date(now.getTime() + UAE_OFFSET_MS); const month = local.getUTCMonth() + 1; const year = local.getUTCFullYear();
  const { start, end } = periodRange(month, year);
  const target = await db.prisma.salesTarget.findUnique({ where: { salesmanId_targetPeriodMonth_targetPeriodYear: { salesmanId: user.userId, targetPeriodMonth: month, targetPeriodYear: year } } });
  const [done, visits, orders] = await Promise.all([
    achievementFor({ salesmanId: user.userId, targetPeriodMonth: month, targetPeriodYear: year, salesTargetAmount: target?.salesTargetAmount || 0, collectionTargetAmount: target?.collectionTargetAmount || 0, lines: [] }),
    db.prisma.customerVisit.count({ where: { userId: user.userId, checkInTime: { gte: start, lt: end } } }),
    db.prisma.order.count({ where: { salesmanId: user.userId, deletedAt: null, status: { not: 'CANCELLED' }, orderDate: { gte: start, lt: end } } }),
  ]);
  return { month, year, visits, orders, sales: done.actualSales, collections: done.actualCollections, salesTarget: target ? Number(target.salesTargetAmount) : null, salesTargetPercent: done.salesAchievementPercentage };
}

function serialize(t) {
  return {
    id: t.id, salesmanId: t.salesmanId, salesmanName: t.salesman?.name, month: t.targetPeriodMonth, year: t.targetPeriodYear,
    salesTargetAmount: Number(t.salesTargetAmount), collectionTargetAmount: Number(t.collectionTargetAmount), notes: t.notes,
  };
}

/* ----------------------------------------------------- recommended order */

const LOOKBACK_DAYS = 180;
const MAX_ORDERS = 12;
const MIN_FREQUENCY = 0.3;

/**
 * Suggested order per customer (SalesWorx "Order Recommendation", WINIT "recommended sales orders"), from the customer's own
 * history: the last MAX_ORDERS orders within LOOKBACK_DAYS. A product is suggested when it appears in at least 30% of them;
 * the quantity is the rounded average quantity per order it appeared in. Free goods and cancelled orders are ignored.
 * Returns { [customerId]: [{ productId, name, quantity, frequency, lastOrderedAt }] } sorted by frequency.
 */
async function recommendedOrders(customerIds, now = new Date()) {
  if (!customerIds.length) return {};
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86400000);
  const rows = await db.prisma.$queryRaw`
    WITH recent AS (
      SELECT id, customer_id, created_at, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC) AS rn
      FROM orders
      WHERE customer_id IN (${Prisma.join(customerIds)}) AND deleted_at IS NULL AND status::text <> 'CANCELLED' AND created_at >= ${since}
    ),
    picked AS (SELECT * FROM recent WHERE rn <= ${MAX_ORDERS}),
    counts AS (SELECT customer_id, COUNT(*)::int AS orders FROM picked GROUP BY customer_id)
    SELECT p.customer_id, oi.product_id, pr.name, c.orders,
           COUNT(DISTINCT p.id)::int AS times, SUM(oi.quantity)::float AS qty, MAX(p.created_at) AS last_at
    FROM picked p
    JOIN order_items oi ON oi.order_id = p.id AND COALESCE(oi.is_free_good, false) = false
    JOIN products pr ON pr.id = oi.product_id AND pr.deleted_at IS NULL
    JOIN counts c ON c.customer_id = p.customer_id
    GROUP BY p.customer_id, oi.product_id, pr.name, c.orders`;
  const out = {};
  for (const r of rows) {
    const frequency = r.times / r.orders;
    if (frequency < MIN_FREQUENCY) continue;
    (out[r.customer_id] ||= []).push({ productId: r.product_id, name: r.name, quantity: Math.max(1, Math.round(r.qty / r.times)), frequency: Math.round(frequency * 100) / 100, lastOrderedAt: r.last_at });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => b.frequency - a.frequency || a.name.localeCompare(b.name));
  return out;
}

module.exports = { TargetError, periodRange, achievementFor, replaceLines, myCurrentTarget, myMonth, serialize, targetInclude, recommendedOrders, LOOKBACK_DAYS, MAX_ORDERS, MIN_FREQUENCY };
