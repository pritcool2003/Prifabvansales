const db = require('../database');
const { Prisma } = require('@prisma/client');
const ledger = require('./stockLedgerService');
const auditService = require('./auditService');
const settingsService = require('./settingsService');
const invoiceService = require('./invoiceService');

const { loc, MOVEMENT_TYPES, StockLedgerError } = ledger;

/**
 * Office / pre-sales fulfilment: APPROVE (order CONFIRMED) -> ALLOCATE (reserve) -> PICK -> DELIVER (stock leaves) -> INVOICE.
 * Stock is deducted exactly once, at DELIVER, by consuming the reservation. Allocation, picking and invoicing never
 * reduce quantity. Van-sale orders are out of scope here: their stock leaves the van when the sale is confirmed.
 */

class FulfillmentError extends StockLedgerError {}
const fail = (m, status = 400, code = 'FULFILLMENT_ERROR', details) => new FulfillmentError(m, status, code, details);
const uid = (user) => user?.userId;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const lockRow = (tx, table, id) => tx.$queryRaw(Prisma.sql`SELECT id FROM ${Prisma.raw(table)} WHERE id = ${id} FOR UPDATE`);

async function freeRows(tx, warehouseId, productId) {
  const today = startOfToday();
  const rows = await tx.warehouseStock.findMany({ where: { warehouseId, productId, stockStatus: 'SALEABLE', quantity: { gt: 0 } } });
  return rows
    .map((r) => ({ ...r, free: r.quantity - r.reservedQty }))
    .filter((r) => r.free > 0 && (!r.expiryDate || new Date(r.expiryDate) >= today))
    .sort((a, b) => (a.expiryDate ? new Date(a.expiryDate).getTime() : Infinity) - (b.expiryDate ? new Date(b.expiryDate).getTime() : Infinity) || String(a.batchKey).localeCompare(String(b.batchKey)));
}

/** Free (unreserved, unexpired, saleable) units per warehouse for the given products, in ONE query. */
async function freeByWarehouse(tx, productIds) {
  const today = startOfToday();
  const rows = await tx.warehouseStock.findMany({
    where: { productId: { in: productIds }, stockStatus: 'SALEABLE', quantity: { gt: 0 } },
    select: { warehouseId: true, quantity: true, reservedQty: true, expiryDate: true }
  });
  const totals = new Map();
  for (const r of rows) {
    if (r.expiryDate && new Date(r.expiryDate) < today) continue;
    const free = r.quantity - r.reservedQty;
    if (free > 0) totals.set(r.warehouseId, (totals.get(r.warehouseId) || 0) + free);
  }
  return totals;
}

/** Ordered list of warehouses to try for this order according to the configured strategy. */
async function resolveCandidates(tx, order, cfg, requestedWarehouseId, productIds) {
  const all = await tx.warehouse.findMany({ select: { id: true, name: true } });
  if (!all.length) throw fail('No warehouse is configured', 409, 'NO_WAREHOUSE');
  const ids = new Set(all.map((w) => w.id));

  const territory = order.customer?.territoryId
    ? await tx.territory.findUnique({ where: { id: order.customer.territoryId }, select: { defaultWarehouseId: true } })
    : null;

  let strategyPrimary = null;
  let ordered = [];
  switch (cfg.strategy) {
    case 'MANUAL': break;
    case 'MOST_STOCK': {
      const free = await freeByWarehouse(tx, productIds);
      ordered = all.map((w) => ({ id: w.id, free: free.get(w.id) || 0 })).sort((a, b) => b.free - a.free).map((w) => w.id);
      strategyPrimary = ordered[0] || null;
      break;
    }
    case 'PRIORITY_LIST':
      ordered = (cfg.warehousePriority || []).filter((id) => ids.has(id));
      strategyPrimary = ordered[0] || null;
      break;
    case 'TERRITORY_DEFAULT':
    default:
      strategyPrimary = territory?.defaultWarehouseId || (all.length === 1 ? all[0].id : null);
      ordered = strategyPrimary ? [strategyPrimary] : [];
  }

  let primary = strategyPrimary;
  let overridden = false;
  if (requestedWarehouseId) {
    if (!ids.has(requestedWarehouseId)) throw fail('Warehouse not found', 404, 'WAREHOUSE_NOT_FOUND');
    if (requestedWarehouseId !== strategyPrimary) overridden = true;
    primary = requestedWarehouseId;
    ordered = [requestedWarehouseId];
  }
  if (!primary) throw fail('No warehouse could be chosen automatically; a dispatcher must select one', 409, 'WAREHOUSE_REQUIRED', { strategy: cfg.strategy });

  return { candidates: ordered.length ? ordered : [primary], primary, strategyPrimary, overridden, all: all.map((w) => w.id) };
}

const aggregateByProduct = (items) => {
  const map = new Map();
  for (const i of items) map.set(i.productId, (map.get(i.productId) || 0) + i.quantity);
  return map;
};

async function allocate(orderId, opts = {}, user, outerTx) {
  const run = async (tx) => {
    if (!outerTx) await lockRow(tx, 'orders', orderId);
    const order = await tx.order.findFirst({ where: { id: orderId, deletedAt: null }, include: { orderItems: true, customer: { select: { territoryId: true } }, fulfillment: true } });
    if (!order) throw fail('Order not found', 404, 'NOT_FOUND');
    if (order.orderType === 'VAN_SALE') throw fail('Van-sale orders use the van stock; they are not allocated from a warehouse', 409, 'VAN_SALE_ORDER');
    if (order.status !== 'CONFIRMED') throw fail(`Order must be approved (CONFIRMED) before allocation (status: ${order.status})`, 409, 'INVALID_STATE');
    if (order.fulfillment && order.fulfillment.status !== 'CANCELLED') throw fail(`Order already has fulfilment in status ${order.fulfillment.status}`, 409, 'ALREADY_ALLOCATED');

    const cfg = await settingsService.get('inventory.allocation', tx);
    const need = aggregateByProduct(order.orderItems);
    const productIds = [...need.keys()];
    const route = await resolveCandidates(tx, order, cfg, opts.warehouseId, productIds);

    if (route.overridden) {
      if (!(cfg.overrideRoles || []).includes(user?.role)) throw fail('You are not allowed to override the warehouse', 403, 'OVERRIDE_FORBIDDEN');
      if (!String(opts.reason || '').trim()) throw fail('A reason is required to override the warehouse', 400, 'REASON_REQUIRED');
    }
    const allowSplit = opts.allowSplit !== undefined ? Boolean(opts.allowSplit) : cfg.allowSplit;
    const allowPartial = opts.allowPartial !== undefined ? Boolean(opts.allowPartial) : cfg.allowPartial;
    if (opts.allowSplit && !cfg.allowSplit && !(cfg.overrideRoles || []).includes(user?.role)) throw fail('Split fulfilment is not permitted for your role', 403, 'OVERRIDE_FORBIDDEN');

    let warehouses = route.candidates;
    if (allowSplit) {
      const free = await freeByWarehouse(tx, productIds);
      // only warehouses that actually hold free stock of these products are worth trying
      const rest = route.all.filter((id) => !warehouses.includes(id) && (free.get(id) || 0) > 0);
      warehouses = warehouses.concat(rest.sort((a, b) => (free.get(b) || 0) - (free.get(a) || 0)));
    }

    const lines = [];
    const shortages = [];
    for (const [productId, qtyNeeded] of need) {
      let remaining = qtyNeeded;
      for (const warehouseId of warehouses) {
        if (remaining <= 0) break;
        for (const row of await freeRows(tx, warehouseId, productId)) {
          if (remaining <= 0) break;
          const take = Math.min(row.free, remaining);
          lines.push({ productId, warehouseId, batchKey: row.batchKey, batchNumber: row.batchNumber, expiryDate: row.expiryDate, qtyAllocated: take });
          remaining -= take;
        }
      }
      if (remaining > 0) shortages.push({ productId, requested: qtyNeeded, available: qtyNeeded - remaining });
    }
    if (shortages.length && !allowPartial) {
      throw fail('Insufficient stock to fulfil the order', 409, 'INSUFFICIENT_STOCK', { shortages, warehouses });
    }
    if (!lines.length) throw fail('No stock available to allocate', 409, 'INSUFFICIENT_STOCK', { shortages });

    for (const l of lines) await ledger.reserveWarehouseStock(tx, { warehouseId: l.warehouseId, productId: l.productId, batchKey: l.batchKey, quantity: l.qtyAllocated });

    if (order.fulfillment) await tx.orderFulfillment.delete({ where: { id: order.fulfillment.id } });
    const fulfillment = await tx.orderFulfillment.create({
      data: {
        orderId, status: 'ALLOCATED', strategy: cfg.strategy, overrideReason: route.overridden ? String(opts.reason).trim() : null, allocatedById: uid(user),
        lines: { create: lines }
      },
      include: { lines: true }
    });
    await tx.order.update({ where: { id: orderId }, data: { warehouseId: route.primary } });

    await auditService.record({
      prisma: tx, actor: { userId: uid(user) }, entity: 'Order', entityId: orderId, action: route.overridden ? 'WAREHOUSE_OVERRIDE' : 'WAREHOUSE_ALLOCATED',
      details: {
        strategy: cfg.strategy, strategyWarehouse: route.strategyPrimary, chosenWarehouse: route.primary, overridden: route.overridden, reason: opts.reason || null,
        split: new Set(lines.map((l) => l.warehouseId)).size > 1, warehouses: [...new Set(lines.map((l) => l.warehouseId))], shortages
      }
    });
    return { ...fulfillment, shortages };
  };
  return outerTx ? run(outerTx) : db.prisma.$transaction(run, { timeout: 30000 });
}

async function loadLocked(tx, orderId) {
  await lockRow(tx, 'orders', orderId);
  const order = await tx.order.findFirst({ where: { id: orderId, deletedAt: null }, include: { fulfillment: { include: { lines: true } }, orderItems: true } });
  if (!order) throw fail('Order not found', 404, 'NOT_FOUND');
  if (!order.fulfillment) throw fail('Order has not been allocated', 409, 'NOT_ALLOCATED');
  return order;
}

async function pick(orderId, data, user) {
  return db.prisma.$transaction(async (tx) => {
    const order = await loadLocked(tx, orderId);
    const f = order.fulfillment;
    if (f.status !== 'ALLOCATED') throw fail(`Cannot pick: fulfilment is ${f.status}`, 409, 'INVALID_STATE');
    const picked = new Map((data?.lines || []).map((l) => [l.lineId || l.id, Number(l.qtyPicked)]));
    let totalPicked = 0;
    for (const line of f.lines) {
      const qty = picked.size ? (picked.get(line.id) ?? 0) : line.qtyAllocated;
      if (!Number.isInteger(qty) || qty < 0 || qty > line.qtyAllocated) throw fail(`Picked quantity must be between 0 and ${line.qtyAllocated}`, 400, 'INVALID_QUANTITY', { lineId: line.id });
      const shortage = line.qtyAllocated - qty;
      if (shortage > 0) await ledger.releaseWarehouseReservation(tx, { warehouseId: line.warehouseId, productId: line.productId, batchKey: line.batchKey, quantity: shortage });
      await tx.orderFulfillmentLine.update({ where: { id: line.id }, data: { qtyPicked: qty, qtyReleased: shortage } });
      totalPicked += qty;
    }
    if (totalPicked === 0) throw fail('Nothing was picked; cancel the fulfilment instead', 409, 'NOTHING_PICKED');
    await tx.orderFulfillment.update({ where: { id: f.id }, data: { status: 'PICKED', pickedById: uid(user), pickedAt: new Date() } });
    await tx.order.update({ where: { id: orderId }, data: { status: 'DISPATCHED' } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'Order', entityId: orderId, action: 'ORDER_PICKED', details: { totalPicked } });
    return tx.orderFulfillment.findUnique({ where: { id: f.id }, include: { lines: true } });
  });
}

async function deliver(orderId, data, user) {
  return db.prisma.$transaction(async (tx) => {
    const order = await loadLocked(tx, orderId);
    const f = order.fulfillment;
    if (f.status === 'DELIVERED') throw fail('Order has already been delivered', 409, 'ALREADY_DELIVERED');
    if (f.status !== 'PICKED') throw fail(`Cannot deliver: fulfilment is ${f.status}`, 409, 'INVALID_STATE');
    const delivered = new Map((data?.lines || []).map((l) => [l.lineId || l.id, Number(l.qtyDelivered)]));

    const deliveredByProduct = new Map();
    for (const line of f.lines) {
      const qty = delivered.size ? (delivered.get(line.id) ?? 0) : line.qtyPicked;
      if (!Number.isInteger(qty) || qty < 0 || qty > line.qtyPicked) throw fail(`Delivered quantity must be between 0 and ${line.qtyPicked}`, 400, 'INVALID_QUANTITY', { lineId: line.id });
      const back = line.qtyPicked - qty; // picked but refused / not delivered: back to free stock
      if (back > 0) await ledger.releaseWarehouseReservation(tx, { warehouseId: line.warehouseId, productId: line.productId, batchKey: line.batchKey, quantity: back });
      if (qty > 0) {
        await ledger.adjustWarehouseStock(tx, { warehouseId: line.warehouseId, productId: line.productId, delta: -qty, batchKey: line.batchKey, batchNumber: line.batchNumber, expiryDate: line.expiryDate, consumeReserved: true });
        await ledger.createLedgerEntry(tx, {
          movementType: MOVEMENT_TYPES.DELIVERY, productId: line.productId, quantity: qty, batchKey: line.batchKey, batchNumber: line.batchNumber, expiryDate: line.expiryDate,
          sourceType: 'WAREHOUSE', sourceId: line.warehouseId, destinationType: 'CUSTOMER', fromLocation: loc.wh(line.warehouseId), toLocation: loc.CUSTOMER,
          referenceType: 'ORDER_DELIVERY', referenceId: orderId, createdById: uid(user), idempotencyKey: `DELIV:${line.id}`
        });
        deliveredByProduct.set(line.productId, (deliveredByProduct.get(line.productId) || 0) + qty);
      }
      await tx.orderFulfillmentLine.update({ where: { id: line.id }, data: { qtyDelivered: qty, qtyReleased: line.qtyReleased + back } });
    }
    if (deliveredByProduct.size === 0) throw fail('Nothing was delivered; cancel the fulfilment instead', 409, 'NOTHING_DELIVERED');

    await tx.orderFulfillment.update({ where: { id: f.id }, data: { status: 'DELIVERED', deliveredById: uid(user), deliveredAt: new Date() } });
    await tx.order.update({ where: { id: orderId }, data: { status: 'DELIVERED' } });
    // Anything ordered but not delivered becomes a tracked back-order (never silently dropped)
    const backorders = await require('./backorderService').recordShortfall(tx, orderId, deliveredByProduct, user);

    const cfg = await settingsService.get('inventory.allocation', tx);
    let invoice = await tx.invoice.findFirst({ where: { orderId, deletedAt: null, status: { not: 'CANCELLED' } } });
    let shortInvoiced = false;
    if (!invoice && cfg.invoiceOn === 'DELIVERY') invoice = await invoiceService.createInvoiceForOrder(orderId, { quantities: deliveredByProduct, prisma: tx });
    else if (invoice) {
      // invoice issued before delivery: any undelivered quantity must be corrected with a credit note
      const invoiced = new Map();
      for (const item of await tx.invoiceItem.findMany({ where: { invoiceId: invoice.id } })) invoiced.set(item.productId, (invoiced.get(item.productId) || 0) + item.qty);
      shortInvoiced = [...invoiced].some(([pid, qty]) => (deliveredByProduct.get(pid) || 0) < qty);
    }
    if (invoice) {
      const existingDelivery = await tx.delivery.findFirst({ where: { invoiceId: invoice.id, deletedAt: null } });
      if (existingDelivery) await tx.delivery.update({ where: { id: existingDelivery.id }, data: { status: 'DELIVERED', deliveredAt: new Date(), signedBy: data?.signedBy || existingDelivery.signedBy, proofUrl: data?.proofUrl || existingDelivery.proofUrl } });
      else await tx.delivery.create({ data: { invoiceId: invoice.id, status: 'DELIVERED', deliveredAt: new Date(), signedBy: data?.signedBy || null, proofUrl: data?.proofUrl || null } });
    }
    await auditService.record({
      prisma: tx, actor: { userId: uid(user) }, entity: 'Order', entityId: orderId, action: 'ORDER_DELIVERED',
      details: { delivered: Object.fromEntries(deliveredByProduct), invoiceId: invoice?.id || null, invoiceNo: invoice?.invoiceNo || null, shortInvoiced, backorderLines: backorders.length }
    });
    return { fulfillment: await tx.orderFulfillment.findUnique({ where: { id: f.id }, include: { lines: true } }), invoice: invoice ? { id: invoice.id, invoiceNo: invoice.invoiceNo, grandTotal: invoice.grandTotal } : null, shortInvoiced, backorders };
  }, { timeout: 30000 });
}

/** Release reservations and cancel the fulfilment (before delivery). */
async function cancelFulfillment(orderId, reason, user, outerTx) {
  const run = async (tx) => {
    const f = await tx.orderFulfillment.findUnique({ where: { orderId }, include: { lines: true } });
    if (!f) return null;
    if (f.status === 'CANCELLED') return f;
    if (f.status === 'DELIVERED') throw fail('A delivered order cannot be cancelled; process a return', 409, 'ALREADY_DELIVERED');
    for (const line of f.lines) {
      const held = line.qtyAllocated - line.qtyReleased - line.qtyDelivered;
      if (held > 0) await ledger.releaseWarehouseReservation(tx, { warehouseId: line.warehouseId, productId: line.productId, batchKey: line.batchKey, quantity: held });
    }
    const updated = await tx.orderFulfillment.update({ where: { id: f.id }, data: { status: 'CANCELLED', cancelledAt: new Date() }, include: { lines: true } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'Order', entityId: orderId, action: 'FULFILLMENT_CANCELLED', details: { reason: reason || null } });
    return updated;
  };
  return outerTx ? run(outerTx) : db.prisma.$transaction(async (tx) => { await lockRow(tx, 'orders', orderId); return run(tx); });
}

async function getFulfillment(orderId) {
  return db.prisma.orderFulfillment.findUnique({ where: { orderId }, include: { lines: { include: { product: { select: { name: true, itemCode: true } }, warehouse: { select: { name: true } } } } } });
}

module.exports = { FulfillmentError, allocate, pick, deliver, cancelFulfillment, getFulfillment };
