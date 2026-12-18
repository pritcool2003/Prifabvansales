const db = require('../database');
const { Prisma } = require('@prisma/client');
const ledger = require('./stockLedgerService');
const auditService = require('./auditService');
const { calculateInvoice, roundCurrency } = require('./vatService');

const { loc, STOCK_STATUS, MOVEMENT_TYPES, StockLedgerError } = ledger;

class InventoryError extends StockLedgerError {}
const fail = (message, statusCode = 400, code = 'INVENTORY_ERROR', details) => new InventoryError(message, statusCode, code, details);

const uid = (user) => user?.userId;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
/**
 * P2028: transactions that reserve a document number queue behind the series row lock. With Prisma's default 2 s maxWait, a request still
 * waiting for a pool connection after 2 s was refused ("Unable to start a transaction in the given time") and answered HTTP 500.
 */
const NUMBERING_TX = { maxWait: 15000, timeout: 30000 };

/**
 * Reserve a document number, auto-provisioning the series on first use.
 * M4.3E: provisioning is concurrency-safe. The previous `upsert(update: {})` was SELECT-then-INSERT, so simultaneous first
 * uses could all see "missing" and the losers failed with P2002, refusing the whole document (HTTP 500). The series is now
 * created with INSERT ... ON CONFLICT DO NOTHING: if another transaction is creating it, this call waits for that
 * transaction and then does nothing (and if it rolled back, this insert goes through). An existing series (prefix, padding,
 * branch, active flag, counter) is never read back and rewritten, so it cannot be reset. The look-up first keeps the steady
 * state free of inserts (no serial id is consumed per document). Any other database error propagates unchanged.
 * The reservation itself is the atomic `next_no = next_no + 1` of db.reserveDocumentNumber, inside the caller's transaction,
 * so a failed document also rolls its number back (no gap and never a duplicate of a committed number).
 */
async function nextNumber(tx, type, prefix, padding = 5) {
  const existing = await tx.documentSeries.findFirst({ where: { type, branch: 'MAIN', active: true }, select: { id: true } });
  if (!existing) {
    await tx.documentSeries.createMany({ data: [{ type, branch: 'MAIN', prefix, padding, nextNo: 1, active: true }], skipDuplicates: true });
  }
  return db.reserveDocumentNumber(type, 'MAIN', tx);
}

const lockRow = (tx, table, id) => tx.$queryRaw(Prisma.sql`SELECT id FROM ${Prisma.raw(table)} WHERE id = ${id} FOR UPDATE`);

const assertWarehouse = async (tx, warehouseId) => {
  if (!warehouseId) throw fail('warehouseId is required', 400, 'WAREHOUSE_REQUIRED');
  const warehouse = await tx.warehouse.findUnique({ where: { id: warehouseId }, select: { id: true } });
  if (!warehouse) throw fail('Warehouse not found', 404, 'WAREHOUSE_NOT_FOUND');
};

const positiveInt = (value, name = 'quantity') => {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw fail(`${name} must be a positive integer`, 400, 'INVALID_QUANTITY');
  return n;
};

/* ================================================================ GRN */

/**
 * Idempotent entry point. Two simultaneous requests with the same clientRequestId can both pass the "already exists?" check
 * inside their own transactions; the loser then violates the unique index on client_request_id. That is a replay, not a
 * failure: return the receipt the winner created (found by the M4.2 concurrency suite: 8 of 100 duplicates answered HTTP 500).
 */
async function postGrn(data, user) {
  const clientRequestId = data.clientRequestId || data.client_request_id || null;
  try {
    return await postGrnOnce(data, user);
  } catch (error) {
    if (clientRequestId && error?.code === 'P2002') {
      const existing = await db.prisma.grn.findUnique({ where: { clientRequestId }, include: { items: true } });
      if (existing) return { ...existing, replayed: true };
    }
    throw error;
  }
}

async function postGrnOnce(data, user) {
  const items = data.items || [];
  if (!items.length) throw fail('At least one GRN item is required', 400, 'ITEMS_REQUIRED');
  const clientRequestId = data.clientRequestId || data.client_request_id || null;

  return db.prisma.$transaction(async (tx) => {
    if (clientRequestId) {
      const existing = await tx.grn.findUnique({ where: { clientRequestId }, include: { items: true } });
      if (existing) return { ...existing, replayed: true };
    }
    const warehouseId = data.warehouseId || data.warehouse_id;
    await assertWarehouse(tx, warehouseId);

    const purchaseOrderId = data.purchaseOrderId || data.purchase_order_id || null;
    let po = null;
    if (purchaseOrderId) {
      await lockRow(tx, 'purchase_orders', purchaseOrderId);
      po = await tx.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, include: { items: true } });
      if (!po) throw fail('Purchase order not found', 404, 'PO_NOT_FOUND');
      if (['CANCELLED', 'RECEIVED'].includes(po.status)) throw fail(`Purchase order is ${po.status}`, 409, 'PO_CLOSED');
    }

    const grnNumber = await nextNumber(tx, 'GRN', 'GRN-');
    const today = startOfToday();
    const prepared = items.map((item) => {
      const productId = item.productId || item.product_id;
      const quantity = positiveInt(item.quantity);
      const batch = ledger.normalizeBatch({ batchNumber: item.batchNumber || item.batch_number, batchKey: item.batchKey, expiryDate: item.expiryDate || item.expiry_date });
      if (batch.expiryDate && batch.expiryDate < today) throw fail(`Cannot receive expired goods (batch ${batch.batchKey})`, 409, 'EXPIRED_BATCH');
      return { productId, quantity, unitCost: item.unitCost ?? item.unit_cost ?? null, ...batch };
    });

    if (po) {
      const receivedNow = new Map();
      for (const it of prepared) receivedNow.set(it.productId, (receivedNow.get(it.productId) || 0) + it.quantity);
      for (const [productId, qty] of receivedNow) {
        const poItem = po.items.find((p) => p.productId === productId);
        if (!poItem) throw fail(`Product ${productId} is not on purchase order ${po.poNumber}`, 409, 'NOT_ON_PO');
        if (poItem.receivedQty + qty > poItem.quantity) {
          throw fail(`Over-receipt for product ${productId}: ordered ${poItem.quantity}, already received ${poItem.receivedQty}, now ${qty}`, 409, 'OVER_RECEIPT',
            { ordered: poItem.quantity, received: poItem.receivedQty, attempted: qty });
        }
        await tx.purchaseOrderItem.update({ where: { id: poItem.id }, data: { receivedQty: { increment: qty } } });
      }
      const refreshed = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId } });
      const complete = refreshed.every((p) => p.receivedQty >= p.quantity);
      await tx.purchaseOrder.update({ where: { id: purchaseOrderId }, data: { status: complete ? 'RECEIVED' : 'PARTIALLY_RECEIVED' } });
    }

    const grn = await tx.grn.create({
      data: {
        grnNumber, clientRequestId, purchaseOrderId, supplierId: data.supplierId || po?.supplierId || null, warehouseId,
        supplierDocNo: data.supplierDocNo || null, notes: data.notes || null, receivedById: uid(user),
        items: { create: prepared.map((p) => ({ productId: p.productId, quantity: p.quantity, batchNumber: p.batchNumber, batchKey: p.batchKey, expiryDate: p.expiryDate, unitCost: p.unitCost })) }
      },
      include: { items: true }
    });

    for (const item of grn.items) {
      await ledger.adjustWarehouseStock(tx, { warehouseId, productId: item.productId, delta: item.quantity, batchKey: item.batchKey, batchNumber: item.batchNumber, expiryDate: item.expiryDate });
      await ledger.createLedgerEntry(tx, {
        movementType: MOVEMENT_TYPES.GRN, productId: item.productId, quantity: item.quantity, batchKey: item.batchKey, batchNumber: item.batchNumber, expiryDate: item.expiryDate,
        sourceType: 'SUPPLIER', destinationType: 'WAREHOUSE', destinationId: warehouseId, fromLocation: loc.SUPPLIER, toLocation: loc.wh(warehouseId),
        referenceType: 'GRN', referenceId: grn.id, createdById: uid(user), idempotencyKey: `GRN:${grn.id}:${item.id}`
      });
    }
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'Grn', entityId: grn.id, action: 'GRN_POSTED',
      details: { grnNumber, warehouseId, purchaseOrderId, lines: grn.items.length, totalUnits: grn.items.reduce((s, i) => s + i.quantity, 0) } });
    return grn;
  }, NUMBERING_TX);
}

/* ================================================================ stock adjustments (warehouse) */

async function adjustWarehouse(data, user) {
  return db.prisma.$transaction(async (tx) => {
    await assertWarehouse(tx, data.warehouseId);
    const entry = await ledger.postAdjustment({
      scope: 'WAREHOUSE', warehouseId: data.warehouseId, productId: data.productId, delta: Number(data.delta), reason: data.reason,
      batchNumber: data.batchNumber, batchKey: data.batchKey, expiryDate: data.expiryDate, status: data.status || STOCK_STATUS.SALEABLE,
      referenceType: 'STOCK_ADJUSTMENT', createdById: uid(user), idempotencyKey: data.clientRequestId ? `ADJ:${data.clientRequestId}` : undefined
    }, tx);
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'StockLedger', entityId: entry.id, action: 'STOCK_ADJUSTED',
      details: { scope: 'WAREHOUSE', warehouseId: data.warehouseId, productId: data.productId, delta: Number(data.delta), reason: data.reason } });
    return entry;
  });
}

async function adjustVan(data, user) {
  return db.prisma.$transaction(async (tx) => {
    const entry = await ledger.postAdjustment({
      scope: 'VAN', salesmanId: data.salesmanId, productId: data.productId, delta: Number(data.delta), reason: data.reason,
      batchNumber: data.batchNumber, batchKey: data.batchKey, expiryDate: data.expiryDate,
      referenceType: 'STOCK_ADJUSTMENT', createdById: uid(user), idempotencyKey: data.clientRequestId ? `ADJ:${data.clientRequestId}` : undefined
    }, tx);
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'StockLedger', entityId: entry.id, action: 'STOCK_ADJUSTED',
      details: { scope: 'VAN', salesmanId: data.salesmanId, productId: data.productId, delta: Number(data.delta), reason: data.reason } });
    return entry;
  });
}

/* ================================================================ load request: request -> approve -> issue */

const LR_INCLUDE = { items: true };

async function createLoadRequest(data, user) {
  const items = data.items || [];
  if (!items.length) throw fail('At least one item is required', 400, 'ITEMS_REQUIRED');
  const salesmanId = user.role === 'SALESMAN' ? uid(user) : (data.salesmanId || data.salesman_id);
  if (!salesmanId) throw fail('salesmanId is required', 400, 'SALESMAN_REQUIRED');

  return db.prisma.$transaction(async (tx) => {
    const van = await tx.van.findUnique({ where: { salesmanId }, select: { id: true } });
    const requestNo = await nextNumber(tx, 'LR', 'LR-');
    const created = await tx.loadRequest.create({
      data: {
        requestNo, salesmanId, vanId: van?.id || data.vanId || null, status: 'PENDING', notes: data.notes || null, warehouseId: data.warehouseId || null,
        items: { create: items.map((item) => ({
          productId: item.productId || item.product_id, quantity: positiveInt(item.quantity),
          batchNumber: item.batchNumber || item.batch_number || null, expiryDate: (item.expiryDate || item.expiry_date) ? new Date(item.expiryDate || item.expiry_date) : null
        })) }
      },
      include: LR_INCLUDE
    });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'LoadRequest', entityId: created.id, action: 'LOAD_REQUESTED',
      details: { requestNo, salesmanId, lines: created.items.length } });
    return created;
  }, NUMBERING_TX);
}

async function approveLoadRequest(id, data, user) {
  return db.prisma.$transaction(async (tx) => {
    await lockRow(tx, 'load_requests', id);
    const lr = await tx.loadRequest.findUnique({ where: { id }, include: LR_INCLUDE });
    if (!lr) throw fail('Load request not found', 404, 'NOT_FOUND');
    if (lr.status !== 'PENDING') throw fail(`Load request is ${lr.status}`, 409, 'INVALID_STATE');

    const overrides = new Map((data.items || []).map((i) => [i.id, i]));
    for (const item of lr.items) {
      const o = overrides.get(item.id);
      const approvedQty = o && o.approvedQty !== undefined ? Number(o.approvedQty) : item.quantity;
      if (!Number.isInteger(approvedQty) || approvedQty < 0) throw fail('Approved quantity must be a non-negative integer', 400, 'INVALID_QUANTITY');
      if (approvedQty > item.quantity && !data.allowIncrease) throw fail(`Approved quantity ${approvedQty} exceeds requested ${item.quantity}`, 409, 'EXCEEDS_REQUEST');
      await tx.loadRequestItem.update({ where: { id: item.id }, data: { approvedQty, ...(o?.batchNumber ? { batchNumber: o.batchNumber } : {}), ...(o?.expiryDate ? { expiryDate: new Date(o.expiryDate) } : {}) } });
    }
    await tx.loadRequest.update({ where: { id }, data: { status: 'APPROVED', approvedById: uid(user), approvedAt: new Date(), warehouseId: data.warehouseId || lr.warehouseId } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'LoadRequest', entityId: id, action: 'LOAD_APPROVED', details: { requestNo: lr.requestNo } });
    if (data.issueNow) return issueLoadRequest(id, { warehouseId: data.warehouseId, partial: data.partial }, user, tx);
    return tx.loadRequest.findUnique({ where: { id }, include: LR_INCLUDE });
  }, { timeout: 30000 });
}

/** Physically issue approved quantities from the warehouse onto the van. All-or-nothing unless partial. */
async function issueLoadRequest(id, data, user, outerTx) {
  const run = async (tx) => {
    if (!outerTx) await lockRow(tx, 'load_requests', id);
    const lr = await tx.loadRequest.findUnique({ where: { id }, include: LR_INCLUDE });
    if (!lr) throw fail('Load request not found', 404, 'NOT_FOUND');
    if (lr.status !== 'APPROVED') throw fail(`Load request is ${lr.status}; only APPROVED requests can be issued`, 409, 'INVALID_STATE');
    let warehouseId = data?.warehouseId || lr.warehouseId || null;
    if (!warehouseId) {
      // One warehouse configured: use it. None: legacy product-master stock. Several: the issuer must choose.
      const all = await tx.warehouse.findMany({ select: { id: true }, take: 2 });
      if (all.length === 1) warehouseId = all[0].id;
      else if (all.length > 1) throw fail('warehouseId is required to issue stock when several warehouses exist', 400, 'WAREHOUSE_REQUIRED');
    }
    if (warehouseId) await assertWarehouse(tx, warehouseId);

    for (const item of lr.items) {
      const approved = item.approvedQty ?? 0;
      if (approved <= 0) continue;
      let qty = approved;
      if (data?.partial && warehouseId) {
        const rows = await tx.warehouseStock.findMany({ where: { warehouseId, productId: item.productId, stockStatus: 'SALEABLE', quantity: { gt: 0 } } });
        const today = startOfToday();
        qty = Math.min(approved, rows.filter((r) => !r.expiryDate || new Date(r.expiryDate) >= today).reduce((s, r) => s + (r.quantity - r.reservedQty), 0));
        if (qty <= 0) continue;
      }
      await ledger.loadVanStock({
        salesmanId: lr.salesmanId, vanId: lr.vanId, productId: item.productId, quantity: qty, warehouseId,
        batchNumber: item.batchNumber, expiryDate: item.expiryDate, referenceType: 'LOAD_REQUEST', referenceId: lr.id,
        createdById: uid(user), notes: `Load request ${lr.requestNo}`, idempotencyKey: `LOADREQ:${lr.id}:${item.id}`
      }, tx);
      await tx.loadRequestItem.update({ where: { id: item.id }, data: { issuedQty: qty } });
    }
    await tx.loadRequest.update({ where: { id }, data: { status: 'LOADED', issuedById: uid(user), issuedAt: new Date(), warehouseId } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'LoadRequest', entityId: id, action: 'VAN_LOADED',
      details: { requestNo: lr.requestNo, warehouseId, partial: Boolean(data?.partial) } });
    return tx.loadRequest.findUnique({ where: { id }, include: LR_INCLUDE });
  };
  return outerTx ? run(outerTx) : db.prisma.$transaction(run, { timeout: 30000 });
}

async function closeLoadRequest(id, status, reason, user) {
  return db.prisma.$transaction(async (tx) => {
    await lockRow(tx, 'load_requests', id);
    const lr = await tx.loadRequest.findUnique({ where: { id } });
    if (!lr) throw fail('Load request not found', 404, 'NOT_FOUND');
    if (!['PENDING', 'APPROVED'].includes(lr.status)) throw fail(`Load request is ${lr.status}`, 409, 'INVALID_STATE');
    if (status === 'REJECTED' && !String(reason || '').trim()) throw fail('A rejection reason is required', 400, 'REASON_REQUIRED');
    const updated = await tx.loadRequest.update({ where: { id }, data: { status, rejectionReason: reason || null }, include: LR_INCLUDE });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'LoadRequest', entityId: id, action: `LOAD_${status}`, details: { reason: reason || null } });
    return updated;
  });
}

/* ================================================================ warehouse -> warehouse transfer */

const WT_INCLUDE = { items: true };

/**
 * A warehouse transfer may only be created / approved for quantity that is actually free: saleable stock minus
 * reservations minus quantity already committed to other APPROVED (not yet dispatched) transfers from the same warehouse.
 * Dispatch still re-checks atomically; this stops impossible transfers from being queued and approved.
 */
async function assertTransferStock(tx, warehouseId, items, excludeTransferId, { lock = false } = {}) {
  const wanted = new Map();
  for (const item of items) wanted.set(item.productId, (wanted.get(item.productId) || 0) + Number(item.quantity));
  const productIds = [...wanted.keys()];
  if (lock) {
    // Serialise concurrent approvals that draw on the same stock: without the row lock several approvals all see the same
    // "free" quantity and over-commit it (M4.2 concurrency suite: 9 approvals of 5 units were accepted against 30 in stock).
    await tx.$queryRaw`SELECT id FROM warehouse_stocks WHERE warehouse_id = ${warehouseId} AND product_id IN (${Prisma.join(productIds)}) ORDER BY id FOR UPDATE`;
  }
  const [stock, committed] = await Promise.all([
    tx.warehouseStock.findMany({ where: { warehouseId, productId: { in: productIds }, stockStatus: 'SALEABLE' }, select: { productId: true, quantity: true, reservedQty: true } }),
    tx.stockTransferItem.findMany({ where: { productId: { in: productIds }, stockTransfer: { sourceWarehouseId: warehouseId, status: 'APPROVED', ...(excludeTransferId ? { id: { not: excludeTransferId } } : {}) } }, select: { productId: true, quantity: true } })
  ]);
  for (const [productId, requested] of wanted) {
    const free = stock.filter((r) => r.productId === productId).reduce((sum, r) => sum + r.quantity - r.reservedQty, 0);
    const alreadyCommitted = committed.filter((r) => r.productId === productId).reduce((sum, r) => sum + r.quantity, 0);
    const available = free - alreadyCommitted;
    if (requested > available) {
      throw fail(`Insufficient stock to transfer: ${available} available (free ${free}, already committed to approved transfers ${alreadyCommitted}), requested ${requested}`, 409, 'INSUFFICIENT_STOCK', { productId, requested, available, free, committed: alreadyCommitted });
    }
  }
}

async function createWarehouseTransfer(data, user) {
  const items = data.items || [];
  if (!items.length) throw fail('At least one item is required', 400, 'ITEMS_REQUIRED');
  const sourceWarehouseId = data.sourceWarehouseId;
  const targetWarehouseId = data.targetWarehouseId;
  if (!sourceWarehouseId || !targetWarehouseId) throw fail('Source and target warehouse are required', 400, 'WAREHOUSE_REQUIRED');
  if (sourceWarehouseId === targetWarehouseId) throw fail('Source and target warehouse must differ', 400, 'SAME_WAREHOUSE');

  return db.prisma.$transaction(async (tx) => {
    await assertWarehouse(tx, sourceWarehouseId);
    await assertWarehouse(tx, targetWarehouseId);
    await assertTransferStock(tx, sourceWarehouseId, items.map((i) => ({ productId: i.productId, quantity: positiveInt(i.quantity) })), null);
    const transferNumber = await nextNumber(tx, 'WT', 'WT-');
    const created = await tx.stockTransfer.create({
      data: {
        transferNumber, sourceWarehouseId, targetWarehouseId, notes: data.notes || null, status: 'PENDING', createdById: uid(user),
        items: { create: items.map((item) => {
          const batch = ledger.normalizeBatch({ batchNumber: item.batchNumber, batchKey: item.batchKey, expiryDate: item.expiryDate });
          return { productId: item.productId, quantity: positiveInt(item.quantity), ...(item.batchNumber || item.batchKey || item.expiryDate ? batch : {}) };
        }) }
      },
      include: WT_INCLUDE
    });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'StockTransfer', entityId: created.id, action: 'WH_TRANSFER_CREATED',
      details: { transferNumber, sourceWarehouseId, targetWarehouseId, lines: created.items.length } });
    return created;
  }, { maxWait: NUMBERING_TX.maxWait }); // P2028: queued behind the WT series row, wait for a connection up to 15 s (timeout: Prisma default 5 s)
}

async function loadTransferLocked(tx, id) {
  await lockRow(tx, 'stock_transfers', id);
  const transfer = await tx.stockTransfer.findUnique({ where: { id }, include: WT_INCLUDE });
  if (!transfer) throw fail('Transfer not found', 404, 'NOT_FOUND');
  return transfer;
}

const expectStatus = (transfer, allowed, action) => {
  if (!allowed.includes(transfer.status)) {
    throw fail(`Cannot ${action} a transfer in status ${transfer.status}`, 409, 'INVALID_STATE', { status: transfer.status, allowed });
  }
};

async function approveWarehouseTransfer(id, user) {
  return db.prisma.$transaction(async (tx) => {
    const t = await loadTransferLocked(tx, id);
    expectStatus(t, ['PENDING'], 'approve');
    if (t.createdById && t.createdById === uid(user) && user.role !== 'ADMIN') throw fail('Maker-checker: you cannot approve your own transfer', 403, 'SELF_APPROVAL');
    await assertTransferStock(tx, t.sourceWarehouseId, t.items.map((i) => ({ productId: i.productId, quantity: i.quantity })), id, { lock: true });
    const updated = await tx.stockTransfer.update({ where: { id }, data: { status: 'APPROVED', approvedById: uid(user), approvedAt: new Date() }, include: WT_INCLUDE });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'StockTransfer', entityId: id, action: 'WH_TRANSFER_APPROVED', details: { transferNumber: t.transferNumber } });
    return updated;
  });
}

async function rejectOrCancelWarehouseTransfer(id, status, reason, user) {
  if (String(reason || '').trim().length < 5) throw fail(`A reason is required to ${status === 'REJECTED' ? 'reject' : 'cancel'} a transfer`, 400, 'REASON_REQUIRED');
  return db.prisma.$transaction(async (tx) => {
    const t = await loadTransferLocked(tx, id);
    expectStatus(t, status === 'REJECTED' ? ['PENDING'] : ['PENDING', 'APPROVED'], status === 'REJECTED' ? 'reject' : 'cancel');
    const updated = await tx.stockTransfer.update({ where: { id }, data: { status, notes: reason ? `${t.notes ? `${t.notes}\n` : ''}${status}: ${reason}` : t.notes }, include: WT_INCLUDE });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'StockTransfer', entityId: id, action: `WH_TRANSFER_${status}`, details: { reason: reason || null } });
    return updated;
  });
}

/** Dispatch: stock leaves the source warehouse and sits in TRANSIT:<id> until received. */
async function dispatchWarehouseTransfer(id, user) {
  return db.prisma.$transaction(async (tx) => {
    const t = await loadTransferLocked(tx, id);
    expectStatus(t, ['APPROVED'], 'dispatch');

    for (const item of t.items) {
      const explicit = item.batchKey && item.batchKey !== 'NO_BATCH' ? ledger.normalizeBatch({ batchKey: item.batchKey, batchNumber: item.batchNumber, expiryDate: item.expiryDate }) : null;
      const picks = await ledger.pickWarehouseStock(tx, { warehouseId: t.sourceWarehouseId, productId: item.productId, quantity: item.quantity, batch: explicit });

      let first = true;
      for (const pick of picks) {
        let target = item;
        if (first) {
          target = await tx.stockTransferItem.update({ where: { id: item.id }, data: { quantity: pick.quantity, batchKey: pick.batchKey, batchNumber: pick.batchNumber, expiryDate: pick.expiryDate, dispatchedQty: pick.quantity } });
          first = false;
        } else {
          target = await tx.stockTransferItem.create({ data: { stockTransferId: id, productId: item.productId, quantity: pick.quantity, batchKey: pick.batchKey, batchNumber: pick.batchNumber, expiryDate: pick.expiryDate, dispatchedQty: pick.quantity } });
        }
        await ledger.adjustWarehouseStock(tx, { warehouseId: t.sourceWarehouseId, productId: item.productId, delta: -pick.quantity, ...pick });
        await ledger.createLedgerEntry(tx, {
          movementType: MOVEMENT_TYPES.WH_TRANSFER_DISPATCH, productId: item.productId, quantity: pick.quantity, ...pick,
          sourceType: 'WAREHOUSE', sourceId: t.sourceWarehouseId, destinationType: 'TRANSIT', destinationId: id,
          fromLocation: loc.wh(t.sourceWarehouseId), toLocation: loc.transit(id), referenceType: 'STOCK_TRANSFER', referenceId: id,
          createdById: uid(user), idempotencyKey: `WTD:${id}:${target.id}`
        });
      }
    }
    const updated = await tx.stockTransfer.update({ where: { id }, data: { status: 'IN_TRANSIT', dispatchedById: uid(user), dispatchedAt: new Date() }, include: WT_INCLUDE });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'StockTransfer', entityId: id, action: 'WH_TRANSFER_DISPATCHED', details: { transferNumber: t.transferNumber } });
    return updated;
  }, { timeout: 30000 });
}

/**
 * Receive at the target warehouse. `items[].receivedQty` is the CUMULATIVE received quantity for that line,
 * so replaying the same request is harmless. Omit items to receive everything dispatched.
 */
async function receiveWarehouseTransfer(id, data, user) {
  return db.prisma.$transaction(async (tx) => {
    const t = await loadTransferLocked(tx, id);
    expectStatus(t, ['IN_TRANSIT', 'PARTIALLY_RECEIVED'], 'receive');
    const requested = new Map((data?.items || []).map((i) => [i.itemId || i.id, Number(i.receivedQty)]));
    // M4.4.1: every named line must belong to this transfer. Before, an unknown itemId was silently ignored, so a receipt that
    // received nothing still flipped IN_TRANSIT to PARTIALLY_RECEIVED and stamped receivedBy/receivedAt.
    const known = new Set(t.items.map((i) => i.id));
    const unknown = [...requested.keys()].filter((k) => !known.has(k));
    if (unknown.length) throw fail('Receipt names a line that is not part of this transfer', 400, 'UNKNOWN_ITEM', { itemIds: unknown });

    for (const item of t.items) {
      const target = requested.size ? requested.get(item.id) : item.dispatchedQty;
      if (target === undefined) continue;
      if (!Number.isInteger(target) || target < 0) throw fail('receivedQty must be a non-negative integer', 400, 'INVALID_QUANTITY');
      if (target > item.dispatchedQty) throw fail(`Cannot receive ${target}; only ${item.dispatchedQty} were dispatched`, 409, 'OVER_RECEIPT', { itemId: item.id });
      if (target < item.receivedQty) throw fail('receivedQty cannot decrease', 409, 'INVALID_QUANTITY', { itemId: item.id });
      const delta = target - item.receivedQty;
      if (delta === 0) continue;
      await ledger.adjustWarehouseStock(tx, { warehouseId: t.targetWarehouseId, productId: item.productId, delta, batchKey: item.batchKey, batchNumber: item.batchNumber, expiryDate: item.expiryDate });
      await ledger.createLedgerEntry(tx, {
        movementType: MOVEMENT_TYPES.WH_TRANSFER_RECEIPT, productId: item.productId, quantity: delta, batchKey: item.batchKey, batchNumber: item.batchNumber, expiryDate: item.expiryDate,
        sourceType: 'TRANSIT', sourceId: id, destinationType: 'WAREHOUSE', destinationId: t.targetWarehouseId,
        fromLocation: loc.transit(id), toLocation: loc.wh(t.targetWarehouseId), referenceType: 'STOCK_TRANSFER', referenceId: id,
        createdById: uid(user), idempotencyKey: `WTR:${id}:${item.id}:${target}`
      });
      await tx.stockTransferItem.update({ where: { id: item.id }, data: { receivedQty: target } });
    }

    const items = await tx.stockTransferItem.findMany({ where: { stockTransferId: id } });
    const complete = items.every((i) => i.receivedQty === i.dispatchedQty);
    const updated = await tx.stockTransfer.update({
      where: { id }, data: { status: complete ? 'RECEIVED' : 'PARTIALLY_RECEIVED', receivedById: uid(user), receivedAt: new Date() }, include: WT_INCLUDE
    });
    const shortages = items.filter((i) => i.receivedQty < i.dispatchedQty).map((i) => ({ itemId: i.id, productId: i.productId, batchKey: i.batchKey, dispatched: i.dispatchedQty, received: i.receivedQty, shortage: i.dispatchedQty - i.receivedQty }));
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'StockTransfer', entityId: id, action: complete ? 'WH_TRANSFER_RECEIVED' : 'WH_TRANSFER_PARTIALLY_RECEIVED', details: { transferNumber: t.transferNumber, shortages } });
    return { ...updated, discrepancies: shortages };
  }, { timeout: 30000 });
}

/** Close a transfer that has a shortage: return the missing units to the source or write them off. */
async function resolveWarehouseTransfer(id, data, user) {
  const action = String(data?.action || '').toUpperCase();
  if (!['RETURN_TO_SOURCE', 'WRITE_OFF'].includes(action)) throw fail('action must be RETURN_TO_SOURCE or WRITE_OFF', 400, 'INVALID_ACTION');
  if (!String(data?.reason || '').trim()) throw fail('A reason is required', 400, 'REASON_REQUIRED');

  return db.prisma.$transaction(async (tx) => {
    const t = await loadTransferLocked(tx, id);
    expectStatus(t, ['PARTIALLY_RECEIVED'], 'resolve');
    for (const item of t.items) {
      const shortage = item.dispatchedQty - item.receivedQty;
      if (shortage <= 0) continue;
      if (action === 'RETURN_TO_SOURCE') {
        await ledger.adjustWarehouseStock(tx, { warehouseId: t.sourceWarehouseId, productId: item.productId, delta: shortage, batchKey: item.batchKey, batchNumber: item.batchNumber, expiryDate: item.expiryDate });
      }
      await ledger.createLedgerEntry(tx, {
        movementType: action === 'RETURN_TO_SOURCE' ? MOVEMENT_TYPES.WH_TRANSFER_SHORTAGE_RETURN : MOVEMENT_TYPES.WH_TRANSFER_WRITE_OFF,
        productId: item.productId, quantity: shortage, batchKey: item.batchKey, batchNumber: item.batchNumber, expiryDate: item.expiryDate,
        sourceType: 'TRANSIT', sourceId: id, destinationType: action === 'RETURN_TO_SOURCE' ? 'WAREHOUSE' : 'ADJUSTMENT',
        destinationId: action === 'RETURN_TO_SOURCE' ? t.sourceWarehouseId : null,
        fromLocation: loc.transit(id), toLocation: action === 'RETURN_TO_SOURCE' ? loc.wh(t.sourceWarehouseId) : loc.DISPOSAL,
        referenceType: 'STOCK_TRANSFER', referenceId: id, createdById: uid(user), notes: data.reason, idempotencyKey: `WTX:${id}:${item.id}`
      });
    }
    const updated = await tx.stockTransfer.update({
      where: { id }, data: { status: 'CLOSED_WITH_VARIANCE', resolution: `${action}: ${data.reason}`, resolvedById: uid(user), resolvedAt: new Date() }, include: WT_INCLUDE
    });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'StockTransfer', entityId: id, action: 'WH_TRANSFER_RESOLVED', details: { action, reason: data.reason } });
    return updated;
  });
}

/* ================================================================ van -> van transfer */

async function createVanTransfer(data, user) {
  const fromSalesmanId = user.role === 'SALESMAN' ? uid(user) : data.fromSalesmanId;
  const toSalesmanId = data.toSalesmanId;
  const items = data.items || [];
  if (!fromSalesmanId || !toSalesmanId) throw fail('fromSalesmanId and toSalesmanId are required', 400, 'SALESMAN_REQUIRED');
  if (fromSalesmanId === toSalesmanId) throw fail('Source and destination van must differ', 400, 'SAME_VAN');
  if (!items.length) throw fail('At least one item is required', 400, 'ITEMS_REQUIRED');

  return db.prisma.$transaction(async (tx) => {
    const transferNumber = await db.reserveDocumentNumber('ST', 'MAIN', tx);
    const created = await tx.vanTransfer.create({
      data: {
        transferNumber, fromSalesmanId, toSalesmanId, reason: data.reason || null, status: 'PENDING',
        items: { create: items.map((i) => ({ productId: i.productId, quantity: positiveInt(i.quantity) })) }
      },
      include: { items: true }
    });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'VanTransfer', entityId: created.id, action: 'VAN_TRANSFER_CREATED', details: { transferNumber, fromSalesmanId, toSalesmanId } });
    return created;
  });
}

async function decideVanTransfer(id, decision, user) {
  return db.prisma.$transaction(async (tx) => {
    await lockRow(tx, 'van_transfers', id);
    const t = await tx.vanTransfer.findUnique({ where: { id } });
    if (!t) throw fail('Transfer not found', 404, 'NOT_FOUND');
    if (t.status !== 'PENDING') throw fail(`Transfer is ${t.status}`, 409, 'INVALID_STATE');
    if (decision === 'APPROVED' && t.fromSalesmanId === uid(user)) throw fail('You cannot approve a transfer of your own van', 403, 'SELF_APPROVAL');
    const updated = await tx.vanTransfer.update({ where: { id }, data: { status: decision, approvedById: uid(user) }, include: { items: true } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'VanTransfer', entityId: id, action: `VAN_TRANSFER_${decision}`, details: { transferNumber: t.transferNumber } });
    return updated;
  });
}

async function completeVanTransfer(id, user) {
  return db.prisma.$transaction(async (tx) => {
    await lockRow(tx, 'van_transfers', id);
    const t = await tx.vanTransfer.findUnique({ where: { id }, include: { items: true } });
    if (!t) throw fail('Transfer not found', 404, 'NOT_FOUND');
    if (t.status !== 'APPROVED') throw fail(`Only APPROVED transfers can be completed (status: ${t.status})`, 409, 'INVALID_STATE');
    await ledger.transferVanStock({ fromSalesmanId: t.fromSalesmanId, toSalesmanId: t.toSalesmanId, items: t.items, referenceId: t.id, createdById: uid(user) }, tx);
    const updated = await tx.vanTransfer.update({ where: { id }, data: { status: 'COMPLETED', dateCompleted: new Date() }, include: { items: true } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'VanTransfer', entityId: id, action: 'VAN_TRANSFER_COMPLETED', details: { transferNumber: t.transferNumber, lines: t.items.length } });
    return updated;
  }, { timeout: 30000 });
}

/* ================================================================ van unload */

async function unloadVan(data, user) {
  const salesmanId = user.role === 'SALESMAN' ? uid(user) : data.salesmanId;
  if (!salesmanId) throw fail('salesmanId is required', 400, 'SALESMAN_REQUIRED');
  return db.prisma.$transaction(async (tx) => {
    await assertWarehouse(tx, data.warehouseId);
    const referenceId = data.clientRequestId || data.referenceId || `${salesmanId}:${Date.now()}`;
    const entries = await ledger.unloadVanStock({ salesmanId, warehouseId: data.warehouseId, items: data.items, referenceId, createdById: uid(user), notes: data.notes }, tx);
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'VanStock', entityId: salesmanId, action: 'VAN_UNLOADED',
      details: { warehouseId: data.warehouseId, referenceId, movements: entries.length, units: entries.reduce((s, e) => s + e.quantity, 0) } });
    return { referenceId, entries };
  });
}

/* ================================================================ sales returns: approve -> inspect -> restock */

async function approveSalesReturn(id, decision, user) {
  if (!['APPROVED', 'REJECTED'].includes(decision)) throw fail('status must be APPROVED or REJECTED', 400, 'INVALID_STATUS');
  return db.prisma.$transaction(async (tx) => {
    await lockRow(tx, 'sales_returns', id);
    const ret = await tx.salesReturn.findUnique({ where: { id }, include: { items: { include: { product: true } }, creditNote: true } });
    if (!ret) throw fail('Return not found', 404, 'NOT_FOUND');
    if (ret.status !== 'PENDING') throw fail(`Return is already ${ret.status}`, 409, 'INVALID_STATE');

    let creditNote = ret.creditNote;
    if (decision === 'APPROVED' && !creditNote) {
      const lines = ret.items.map((item) => ({
        productId: item.productId, quantity: item.quantity, unitPrice: Number(item.unitPrice), discount: 0, vatClass: item.product?.vatClass || 'STANDARD5'
      }));
      const totals = calculateInvoice(lines);
      const number = await db.reserveDocumentNumber('CN', 'MAIN', tx);
      creditNote = await tx.creditNote.create({
        data: {
          number, customerId: ret.customerId, salesReturnId: ret.id, originalInvoiceId: ret.invoiceId, reason: ret.reason || 'Sales return',
          totalExVat: totals.subtotal, totalVat: totals.taxTotal, totalIncVat: totals.grandTotal, status: 'Pending Approval',
          lines: { create: totals.lines.map((l, i) => ({
            productId: lines[i].productId, description: ret.items[i].product?.name || 'Returned item', qty: l.quantity, unitPrice: l.unitPrice,
            vatClass: l.vatClass, vatAmount: l.vatAmount, lineTotalExVat: l.totalExVat, lineTotalIncVat: l.totalIncVat
          })) }
        }
      });
    }
    const updated = await tx.salesReturn.update({
      where: { id }, data: { status: decision, approvedById: uid(user), approvedAt: new Date() }, include: { items: true }
    });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'SalesReturn', entityId: id, action: `RETURN_${decision}`,
      details: { returnNumber: ret.returnNumber, creditNote: creditNote?.number || null, totalAmount: Number(ret.totalAmount) } });
    return { ...updated, creditNote: creditNote ? { id: creditNote.id, number: creditNote.number, status: creditNote.status } : null };
  });
}

/**
 * Goods inspection at the depot. Stock is restored ONLY here and only into the bucket the inspector chooses:
 * saleable -> warehouse saleable, damaged -> damaged bucket, expired -> expired bucket, rejected -> no stock.
 */
async function inspectSalesReturn(id, data, user) {
  return db.prisma.$transaction(async (tx) => {
    await lockRow(tx, 'sales_returns', id);
    const ret = await tx.salesReturn.findUnique({ where: { id }, include: { items: true } });
    if (!ret) throw fail('Return not found', 404, 'NOT_FOUND');
    if (ret.status !== 'APPROVED') throw fail(`Return must be APPROVED before inspection (status: ${ret.status})`, 409, 'INVALID_STATE');
    if (ret.inspectionStatus === 'INSPECTED') throw fail('Return has already been inspected', 409, 'ALREADY_INSPECTED');
    await assertWarehouse(tx, data.warehouseId);

    const byId = new Map((data.items || []).map((i) => [i.returnItemId || i.id, i]));
    const today = startOfToday();
    const summary = [];

    for (const item of ret.items) {
      const input = byId.get(item.id);
      if (!input) throw fail(`Inspection missing for return item ${item.id}`, 400, 'INSPECTION_INCOMPLETE', { itemId: item.id });
      const q = { saleable: Number(input.saleableQty ?? 0), damaged: Number(input.damagedQty ?? 0), expired: Number(input.expiredQty ?? 0), rejected: Number(input.rejectedQty ?? 0) };
      if (!Object.values(q).every((n) => Number.isInteger(n) && n >= 0)) throw fail('Inspection quantities must be non-negative integers', 400, 'INVALID_QUANTITY');
      const sum = q.saleable + q.damaged + q.expired + q.rejected;
      if (sum !== item.quantity) throw fail(`Inspected quantity (${sum}) must equal returned quantity (${item.quantity})`, 400, 'QUANTITY_MISMATCH', { itemId: item.id });

      const batch = ledger.normalizeBatch({ batchNumber: input.batchNumber, batchKey: input.batchKey, expiryDate: input.expiryDate });
      if (q.saleable > 0 && batch.expiryDate && batch.expiryDate < today) throw fail('Expired goods cannot be restocked as saleable', 409, 'EXPIRED_BATCH', { itemId: item.id });

      const buckets = [[STOCK_STATUS.SALEABLE, q.saleable, MOVEMENT_TYPES.RETURN_GOOD], [STOCK_STATUS.DAMAGED, q.damaged, MOVEMENT_TYPES.RETURN_DAMAGED], [STOCK_STATUS.EXPIRED, q.expired, MOVEMENT_TYPES.EXPIRY]];
      for (const [status, qty, movementType] of buckets) {
        if (qty === 0) continue;
        await ledger.adjustWarehouseStock(tx, { warehouseId: data.warehouseId, productId: item.productId, delta: qty, ...batch, status });
        await ledger.createLedgerEntry(tx, {
          movementType, productId: item.productId, quantity: qty, ...batch, sourceType: 'CUSTOMER', destinationType: 'WAREHOUSE', destinationId: data.warehouseId,
          fromLocation: loc.CUSTOMER, toLocation: loc.wh(data.warehouseId, status), referenceType: 'SALES_RETURN', referenceId: id,
          createdById: uid(user), metadata: { disposition: status, returnNumber: ret.returnNumber }, idempotencyKey: `RETURN:${id}:${item.id}:${status}`
        });
      }
      await tx.returnItem.update({ where: { id: item.id }, data: { saleableQty: q.saleable, damagedQty: q.damaged, expiredQty: q.expired, rejectedQty: q.rejected } });
      summary.push({ itemId: item.id, productId: item.productId, ...q });
    }

    const updated = await tx.salesReturn.update({
      where: { id }, data: { inspectionStatus: 'INSPECTED', inspectedById: uid(user), inspectedAt: new Date(), inspectionWarehouseId: data.warehouseId, status: 'COMPLETED' }, include: { items: true }
    });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'SalesReturn', entityId: id, action: 'RETURN_INSPECTED',
      details: { returnNumber: ret.returnNumber, warehouseId: data.warehouseId, summary } });
    return updated;
  }, { timeout: 30000 });
}

// M4.4.4 (T1/T2): read model for the web transfer screens. Read-only: no posting code is involved.
const TRANSFER_READ_INCLUDE = {
  items: {
    include: { product: { select: { id: true, name: true, itemCode: true } } },
    orderBy: [{ productId: 'asc' }, { batchKey: 'asc' }, { id: 'asc' }]
  },
  sourceWarehouse: { select: { id: true, name: true } },
  targetWarehouse: { select: { id: true, name: true } }
};
const OUTSTANDING_STATUSES = ['IN_TRANSIT', 'PARTIALLY_RECEIVED'];
/** outstandingQty = dispatched - received while goods can still arrive or be resolved; 0 before dispatch and once the transfer is closed. */
const presentTransfer = (t) => ({
  ...t,
  items: t.items.map((i) => ({ ...i, outstandingQty: OUTSTANDING_STATUSES.includes(t.status) ? Math.max(i.dispatchedQty - i.receivedQty, 0) : 0 }))
});
async function listWarehouseTransfers() {
  const rows = await db.prisma.stockTransfer.findMany({ include: TRANSFER_READ_INCLUDE, orderBy: { createdAt: 'desc' }, take: 200 });
  return rows.map(presentTransfer);
}
async function getWarehouseTransfer(id) {
  const t = await db.prisma.stockTransfer.findUnique({ where: { id }, include: TRANSFER_READ_INCLUDE });
  if (!t) throw fail('Transfer not found', 404, 'NOT_FOUND');
  return presentTransfer(t);
}

module.exports = {
  InventoryError,
  listWarehouseTransfers,
  getWarehouseTransfer,
  nextNumber,
  postGrn,
  adjustWarehouse,
  adjustVan,
  createLoadRequest,
  approveLoadRequest,
  issueLoadRequest,
  closeLoadRequest,
  createWarehouseTransfer,
  approveWarehouseTransfer,
  rejectOrCancelWarehouseTransfer,
  dispatchWarehouseTransfer,
  receiveWarehouseTransfer,
  resolveWarehouseTransfer,
  createVanTransfer,
  decideVanTransfer,
  completeVanTransfer,
  unloadVan,
  approveSalesReturn,
  inspectSalesReturn,
  roundCurrency
};
