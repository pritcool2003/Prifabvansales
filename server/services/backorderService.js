const db = require('../database');
const auditService = require('./auditService');
const orderService = require('./orderService');

/**
 * Back-orders (M4.1). When an order is delivered short, the undelivered quantity becomes an OPEN back-order instead of
 * disappearing. A supervisor either raises a follow-up office order for it (status ORDERED, it then goes through the
 * normal approve -> allocate -> pick -> deliver flow and may itself create a further back-order) or cancels it with a
 * reason (status CANCELLED, audited). Nothing is dropped silently.
 */
class BackorderError extends Error {
  constructor(message, statusCode = 400, code = 'BACKORDER_ERROR', details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const uid = (user) => user?.userId || user?.id || null;
const MIN_REASON = 5;

/** Called inside the delivery transaction. `deliveredByProduct` is Map(productId -> units delivered now). */
async function recordShortfall(tx, orderId, deliveredByProduct, user) {
  const items = await tx.orderItem.findMany({ where: { orderId } });
  const ordered = new Map();
  const price = new Map();
  for (const it of items) { ordered.set(it.productId, (ordered.get(it.productId) || 0) + it.quantity); price.set(it.productId, Number(it.unitPrice)); }
  const created = [];
  for (const [productId, qtyOrdered] of ordered) {
    const got = deliveredByProduct.get(productId) || 0;
    if (qtyOrdered <= got) continue;
    const outstanding = qtyOrdered - got;
    const row = await tx.orderBackorder.upsert({
      where: { orderId_productId: { orderId, productId } },
      create: { orderId, productId, qtyOrdered, qtyDelivered: got, qtyOutstanding: outstanding, unitPrice: price.get(productId) || 0, status: 'OPEN' },
      update: { qtyOrdered, qtyDelivered: got, qtyOutstanding: outstanding, status: 'OPEN' }
    });
    created.push({ productId, qtyOrdered, qtyDelivered: got, qtyOutstanding: outstanding, id: row.id });
  }
  if (created.length) {
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'Order', entityId: orderId, action: 'BACKORDER_CREATED', details: { lines: created } });
  }
  return created;
}

/** Open and recent back-orders grouped by the order they came from. */
async function list({ status } = {}) {
  const rows = await db.prisma.orderBackorder.findMany({
    where: status ? { status: String(status).toUpperCase() } : { status: { in: ['OPEN', 'ORDERED'] } },
    include: {
      product: { select: { id: true, name: true, itemCode: true } },
      order: { select: { id: true, orderNumber: true, customer: { select: { id: true, name: true } } } }
    },
    orderBy: { createdAt: 'desc' },
    take: 500
  });
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.orderId)) groups.set(r.orderId, { orderId: r.orderId, orderNumber: r.order.orderNumber, customer: r.order.customer, lines: [] });
    groups.get(r.orderId).lines.push({ id: r.id, product: r.product, qtyOrdered: r.qtyOrdered, qtyDelivered: r.qtyDelivered, qtyOutstanding: r.qtyOutstanding, status: r.status, childOrderId: r.childOrderId, resolutionReason: r.resolutionReason });
  }
  return [...groups.values()];
}

async function lockOpen(tx, orderId) {
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
  const lines = await tx.orderBackorder.findMany({ where: { orderId, status: 'OPEN' } });
  if (!lines.length) throw new BackorderError('No open back-order for this order', 404, 'NOT_FOUND');
  return lines;
}

/** Raise one follow-up OFFICE order (PENDING, ready for approval and allocation) for all open lines of an order. */
async function createFollowUpOrder(orderId, user) {
  const parent = await db.prisma.order.findUnique({ where: { id: orderId } });
  if (!parent) throw new BackorderError('Order not found', 404, 'NOT_FOUND');
  // Claim the open lines first (row lock on the parent order): a second concurrent call finds nothing OPEN and is
  // refused, so a double click can never raise two follow-up orders for the same shortfall.
  const claimed = await db.prisma.$transaction(async (tx) => {
    const lines = await lockOpen(tx, orderId);
    await tx.orderBackorder.updateMany({ where: { orderId, status: 'OPEN' }, data: { status: 'ORDERING' } });
    return lines;
  });
  try {
    const total = claimed.reduce((sum, l) => sum + l.qtyOutstanding * Number(l.unitPrice), 0);
    const child = await orderService.createOrder({
      customer_id: parent.customerId, order_type: 'OFFICE', status: 'PENDING', notes: `Back-order of ${parent.orderNumber}`,
      warehouse_id: parent.warehouseId || undefined, total_amount: Math.round(total * 100) / 100,
      order_items: claimed.map((l) => ({ product_id: l.productId, quantity: l.qtyOutstanding, unit_price: Number(l.unitPrice) }))
    }, user, { allocateLater: true, followUpOfOrderId: orderId });
    await db.prisma.$transaction(async (tx) => {
      await tx.orderBackorder.updateMany({ where: { orderId, status: 'ORDERING' }, data: { status: 'ORDERED', childOrderId: child.id, resolvedById: uid(user), resolvedAt: new Date() } });
      await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'Order', entityId: orderId, action: 'BACKORDER_ORDERED', details: { childOrderId: child.id, childOrderNumber: child.orderNumber, lines: claimed.map((l) => ({ productId: l.productId, qty: l.qtyOutstanding })) } });
    });
    return { childOrder: child, lines: claimed.length };
  } catch (error) {
    await db.prisma.orderBackorder.updateMany({ where: { orderId, status: 'ORDERING' }, data: { status: 'OPEN' } });
    throw error;
  }
}

async function cancel(orderId, reason, user) {
  const why = String(reason || '').trim();
  if (why.length < MIN_REASON) throw new BackorderError(`A reason of at least ${MIN_REASON} characters is required to cancel a back-order`, 400, 'REASON_REQUIRED');
  return db.prisma.$transaction(async (tx) => {
    const lines = await lockOpen(tx, orderId);
    await tx.orderBackorder.updateMany({ where: { orderId, status: 'OPEN' }, data: { status: 'CANCELLED', resolutionReason: why, resolvedById: uid(user), resolvedAt: new Date() } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'Order', entityId: orderId, action: 'BACKORDER_CANCELLED', details: { reason: why, lines: lines.map((l) => ({ productId: l.productId, qty: l.qtyOutstanding })) } });
    return { cancelled: lines.length };
  });
}

module.exports = { BackorderError, recordShortfall, list, createFollowUpOrder, cancel };
