const db = require('../database');
const { Prisma } = require('@prisma/client');
const integrationService = require('./integrationService');
const auditService = require('./auditService');

/**
 * Inventory source of truth
 * -------------------------
 * `stock_ledger` is the authoritative history. Balance tables are materialised views of it that are
 * updated in the SAME transaction as the ledger row:
 *   - warehouse_stocks  (warehouse x product x batch x status[SALEABLE|DAMAGED|EXPIRED])
 *   - products.stock_quantity  (cached total of SALEABLE warehouse stock; legacy "unassigned" stock allowed)
 *   - van_stocks        (salesman x product x batch)
 * Every movement carries canonical from/to locations (WH:<id>[:STATUS], VAN:<salesmanId>, TRANSIT:<id>,
 * SUPPLIER, CUSTOMER, ADJUSTMENT, DISPOSAL, MASTER) and an optional unique idempotency key so a business
 * document can never post the same movement twice.
 */

const NO_BATCH = 'NO_BATCH';

const MOVEMENT_TYPES = Object.freeze({
  WAREHOUSE_LOAD: 'WAREHOUSE_LOAD',
  VAN_LOAD: 'VAN_LOAD',
  SALE: 'SALE',
  RETURN_GOOD: 'RETURN_GOOD',
  RETURN_DAMAGED: 'RETURN_DAMAGED',
  EXPIRY: 'EXPIRY',
  UNLOAD: 'UNLOAD',
  TRANSFER: 'TRANSFER',
  ADJUSTMENT: 'ADJUSTMENT',
  GRN: 'GRN',
  DELIVERY: 'DELIVERY',
  OPENING_BALANCE: 'OPENING_BALANCE',
  WH_TRANSFER_DISPATCH: 'WH_TRANSFER_DISPATCH',
  WH_TRANSFER_RECEIPT: 'WH_TRANSFER_RECEIPT',
  WH_TRANSFER_SHORTAGE_RETURN: 'WH_TRANSFER_SHORTAGE_RETURN',
  WH_TRANSFER_WRITE_OFF: 'WH_TRANSFER_WRITE_OFF',
  REVERSAL: 'REVERSAL'
});

const STOCK_STATUS = Object.freeze({ SALEABLE: 'SALEABLE', DAMAGED: 'DAMAGED', EXPIRED: 'EXPIRED' });

class StockLedgerError extends Error {
  constructor(message, statusCode = 400, code = 'STOCK_ERROR', details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/* ---------------------------------------------------------------- helpers */

const loc = Object.freeze({
  wh: (warehouseId, status = STOCK_STATUS.SALEABLE) =>
    status === STOCK_STATUS.SALEABLE ? `WH:${warehouseId}` : `WH:${warehouseId}:${status}`,
  van: (salesmanId) => `VAN:${salesmanId}`,
  transit: (transferId) => `TRANSIT:${transferId}`,
  SUPPLIER: 'SUPPLIER',
  CUSTOMER: 'CUSTOMER',
  ADJUSTMENT: 'ADJUSTMENT',
  DISPOSAL: 'DISPOSAL',
  MASTER: 'MASTER'
});

const parseLocation = (location) => {
  if (!location) return { kind: 'NONE' };
  if (location.startsWith('WH:')) {
    const [, warehouseId, status] = location.split(':');
    return { kind: 'WH', warehouseId, status: status || STOCK_STATUS.SALEABLE };
  }
  if (location.startsWith('VAN:')) return { kind: 'VAN', salesmanId: location.slice(4) };
  if (location.startsWith('TRANSIT:')) return { kind: 'TRANSIT', transferId: location.slice(8) };
  return { kind: location };
};

const toDateOrNull = (value) => (value ? new Date(value) : null);

const normalizeBatch = ({ batchKey, batchNumber, expiryDate } = {}) => {
  const normalizedExpiry = toDateOrNull(expiryDate);
  const expiryKey = normalizedExpiry ? normalizedExpiry.toISOString().slice(0, 10) : null;
  const cleanBatchNumber = batchNumber ? String(batchNumber).trim() : null;

  return {
    batchNumber: cleanBatchNumber,
    batchKey: batchKey || cleanBatchNumber || (expiryKey ? `EXP:${expiryKey}` : NO_BATCH),
    expiryDate: normalizedExpiry
  };
};

const assertPositiveInteger = (quantity, fieldName = 'quantity') => {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new StockLedgerError(`${fieldName} must be a positive integer`, 400, 'INVALID_QUANTITY');
  }
};

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

const getVanForSalesman = async (salesmanId, prisma = db.prisma) => {
  if (!salesmanId) return null;
  return prisma.van.findUnique({ where: { salesmanId }, select: { id: true } });
};

const deriveLocation = (type, id, salesmanId) => {
  if (type === 'WAREHOUSE' && id) return loc.wh(id);
  if (type === 'VAN') return salesmanId ? loc.van(salesmanId) : null;
  if (type === 'SUPPLIER') return loc.SUPPLIER;
  if (type === 'CUSTOMER') return loc.CUSTOMER;
  if (type === 'ADJUSTMENT') return loc.ADJUSTMENT;
  if (type === 'PRODUCT_MASTER') return loc.MASTER;
  return null;
};

/* ---------------------------------------------------------------- ledger */

const createLedgerEntry = async (prisma, data) => {
  const quantity = Number(data.quantity);
  assertPositiveInteger(quantity);

  const batch = normalizeBatch(data);

  if (data.idempotencyKey) {
    const existing = await prisma.stockLedger.findUnique({ where: { idempotencyKey: data.idempotencyKey }, select: { id: true } });
    if (existing) {
      throw new StockLedgerError('This stock movement has already been posted', 409, 'DUPLICATE_MOVEMENT', { idempotencyKey: data.idempotencyKey });
    }
  }

  let entry;
  try {
    entry = await prisma.stockLedger.create({
      data: {
        movementType: data.movementType,
        productId: data.productId,
        batchNumber: batch.batchNumber,
        batchKey: batch.batchKey,
        expiryDate: batch.expiryDate,
        quantity,
        sourceType: data.sourceType || null,
        sourceId: data.sourceId || null,
        destinationType: data.destinationType || null,
        destinationId: data.destinationId || null,
        salesmanId: data.salesmanId || null,
        vanId: data.vanId || null,
        referenceType: data.referenceType || null,
        referenceId: data.referenceId || null,
        notes: data.notes || null,
        metadata: data.metadata || undefined,
        reversalOfId: data.reversalOfId || null,
        createdById: data.createdById || null,
        idempotencyKey: data.idempotencyKey || null,
        fromLocation: data.fromLocation || deriveLocation(data.sourceType, data.sourceId, data.salesmanId),
        toLocation: data.toLocation || deriveLocation(data.destinationType, data.destinationId, data.salesmanId)
      }
    });
  } catch (error) {
    if (error.code === 'P2002' && String(error.meta?.target || '').includes('idempotency_key')) {
      throw new StockLedgerError('This stock movement has already been posted', 409, 'DUPLICATE_MOVEMENT', { idempotencyKey: data.idempotencyKey });
    }
    throw error;
  }

  await integrationService.createOutboxEvent({
    eventType: integrationService.OUTBOX_EVENT_TYPES.STOCK_MOVEMENT_POSTED,
    aggregateType: 'StockLedger',
    aggregateId: entry.id,
    payload: {
      stockLedgerId: entry.id,
      movementType: entry.movementType,
      productId: entry.productId,
      batchNumber: entry.batchNumber,
      batchKey: entry.batchKey,
      expiryDate: entry.expiryDate,
      quantity: entry.quantity,
      sourceType: entry.sourceType,
      sourceId: entry.sourceId,
      destinationType: entry.destinationType,
      destinationId: entry.destinationId,
      fromLocation: entry.fromLocation,
      toLocation: entry.toLocation,
      salesmanId: entry.salesmanId,
      vanId: entry.vanId,
      referenceType: entry.referenceType,
      referenceId: entry.referenceId,
      createdAt: entry.createdAt
    },
    prisma
  });

  return entry;
};

/* ---------------------------------------------------------------- balance primitives */

/** Atomic product-master (cached saleable total) adjustment. Never goes negative. */
const adjustProductMaster = async (prisma, productId, delta) => {
  if (delta === 0) return;
  if (delta < 0) {
    const result = await prisma.product.updateMany({
      where: { id: productId, stockQuantity: { gte: -delta } },
      data: { stockQuantity: { decrement: -delta } }
    });
    if (result.count === 0) {
      const product = await prisma.product.findUnique({ where: { id: productId }, select: { stockQuantity: true } });
      if (!product) throw new StockLedgerError(`Product not found: ${productId}`, 404, 'PRODUCT_NOT_FOUND');
      throw new StockLedgerError(
        `Insufficient warehouse stock for product ${productId}. Available: ${product.stockQuantity}`,
        400, 'INSUFFICIENT_STOCK', { productId, available: product.stockQuantity, requested: -delta }
      );
    }
    return;
  }
  const result = await prisma.product.updateMany({ where: { id: productId }, data: { stockQuantity: { increment: delta } } });
  if (result.count === 0) throw new StockLedgerError(`Product not found: ${productId}`, 404, 'PRODUCT_NOT_FOUND');
};

/**
 * Atomic warehouse balance adjustment for one (warehouse, product, batch, status) row.
 * Decrements use a conditional UPDATE (quantity >= n) so concurrent callers cannot oversell.
 * SALEABLE changes are mirrored on the product master inside the same transaction.
 */
const adjustWarehouseStock = async (prisma, { warehouseId, productId, delta, batchKey, batchNumber, expiryDate, status = STOCK_STATUS.SALEABLE, touchMaster = true, consumeReserved = false }) => {
  if (!warehouseId) throw new StockLedgerError('warehouseId is required', 400, 'WAREHOUSE_REQUIRED');
  if (!Number.isInteger(delta) || delta === 0) return;
  const batch = normalizeBatch({ batchKey, batchNumber, expiryDate });
  const key = { warehouseId, productId, batchKey: batch.batchKey, stockStatus: status };

  if (delta < 0) {
    const n = -delta;
    // Conditional UPDATE: free stock (quantity - reserved) must cover the decrement, unless the caller ships units
    // that were reserved for it (consumeReserved), in which case the reservation is released together with the stock.
    const affected = consumeReserved
      ? await prisma.$executeRaw`UPDATE warehouse_stocks SET quantity = quantity - ${n}, reserved_qty = reserved_qty - ${n}, updated_at = NOW()
          WHERE warehouse_id = ${warehouseId} AND product_id = ${productId} AND batch_key = ${batch.batchKey} AND stock_status = ${status}
          AND reserved_qty >= ${n} AND quantity >= ${n}`
      : await prisma.$executeRaw`UPDATE warehouse_stocks SET quantity = quantity - ${n}, updated_at = NOW()
          WHERE warehouse_id = ${warehouseId} AND product_id = ${productId} AND batch_key = ${batch.batchKey} AND stock_status = ${status}
          AND quantity - reserved_qty >= ${n}`;
    if (affected === 0) {
      const existing = await prisma.warehouseStock.findFirst({ where: key, select: { quantity: true, reservedQty: true } });
      const free = existing ? existing.quantity - existing.reservedQty : 0;
      throw new StockLedgerError(
        `Insufficient ${status.toLowerCase()} warehouse stock for product ${productId} (batch ${batch.batchKey}). Available: ${free}${existing?.reservedQty ? ` (${existing.reservedQty} reserved)` : ''}`,
        400, 'INSUFFICIENT_STOCK', { productId, warehouseId, batchKey: batch.batchKey, available: free, reserved: existing?.reservedQty || 0, requested: n }
      );
    }
  } else {
    await prisma.warehouseStock.upsert({
      where: { warehouseId_productId_batchKey_stockStatus: { warehouseId, productId, batchKey: batch.batchKey, stockStatus: status } },
      update: { quantity: { increment: delta }, ...(batch.expiryDate ? { expiryDate: batch.expiryDate } : {}), ...(batch.batchNumber ? { batchNumber: batch.batchNumber } : {}) },
      create: { warehouseId, productId, batchKey: batch.batchKey, batchNumber: batch.batchNumber, expiryDate: batch.expiryDate, stockStatus: status, quantity: delta }
    });
  }
  if (status === STOCK_STATUS.SALEABLE && touchMaster) await adjustProductMaster(prisma, productId, delta);
};

/** Reserve free saleable units of one batch row for an order. Never reserves more than quantity - reserved. */
const reserveWarehouseStock = async (prisma, { warehouseId, productId, batchKey, quantity }) => {
  const affected = await prisma.$executeRaw`UPDATE warehouse_stocks SET reserved_qty = reserved_qty + ${quantity}, updated_at = NOW()
    WHERE warehouse_id = ${warehouseId} AND product_id = ${productId} AND batch_key = ${batchKey} AND stock_status = 'SALEABLE'
    AND quantity - reserved_qty >= ${quantity}`;
  if (affected === 0) throw new StockLedgerError(`Stock for product ${productId} (batch ${batchKey}) is no longer available to reserve`, 409, 'INSUFFICIENT_STOCK', { productId, warehouseId, batchKey, requested: quantity });
};

const releaseWarehouseReservation = async (prisma, { warehouseId, productId, batchKey, quantity }) => {
  if (quantity <= 0) return;
  const affected = await prisma.$executeRaw`UPDATE warehouse_stocks SET reserved_qty = reserved_qty - ${quantity}, updated_at = NOW()
    WHERE warehouse_id = ${warehouseId} AND product_id = ${productId} AND batch_key = ${batchKey} AND stock_status = 'SALEABLE' AND reserved_qty >= ${quantity}`;
  if (affected === 0) throw new StockLedgerError('Reservation to release was not found (data inconsistency)', 409, 'RESERVATION_MISSING', { productId, warehouseId, batchKey, quantity });
};

const upsertVanStock = async (prisma, { salesmanId, vanId, productId, quantityDelta, batchNumber, batchKey, expiryDate, isOfflineSync, allowNegativeStock }) => {
  const batch = normalizeBatch({ batchNumber, batchKey, expiryDate });
  const where = { salesmanId_productId_batchKey: { salesmanId, productId, batchKey: batch.batchKey } };

  if (quantityDelta < 0) {
    const absDelta = Math.abs(quantityDelta);
    if (!isOfflineSync || !allowNegativeStock) {
      // ONLINE PATH, and OFFLINE-SYNC unless a supervisor override is in force: atomic conditional decrement; cannot go
      // below zero. An offline sale the van cannot cover is a STOCK_CONFLICT (parked for supervisor resolution).
      const result = await prisma.vanStock.updateMany({
        where: { salesmanId, productId, batchKey: batch.batchKey, quantity: { gte: absDelta } },
        data: {
          quantity: { decrement: absDelta },
          ...(vanId ? { vanId } : {}),
          batchNumber: batch.batchNumber,
          expiryDate: batch.expiryDate
        }
      });
      if (result.count === 0) {
        const existing = await prisma.vanStock.findUnique({ where });
        const detail = { productId, salesmanId, batchKey: batch.batchKey, available: existing?.quantity || 0, requested: absDelta };
        if (isOfflineSync) throw new StockLedgerError(`Offline sale exceeds van stock for product ${productId}. Available: ${detail.available}, sold offline: ${absDelta}`, 409, 'STOCK_CONFLICT', detail);
        throw new StockLedgerError(
          `Insufficient van stock for product ${productId}. Available: ${existing?.quantity || 0}`,
          400, 'INSUFFICIENT_STOCK', detail
        );
      }
      return { stock: await prisma.vanStock.findUnique({ where }), negativeStockVariance: false };
    }
    // OFFLINE-SYNC PATH WITH AUTHORISED OVERRIDE: the sale already happened in the field; post it, flag the variance.
    const existing = await prisma.vanStock.findUnique({ where });
    const prevQuantity = existing?.quantity || 0;
    const updated = await prisma.vanStock.upsert({
      where,
      update: {
        quantity: { increment: quantityDelta },
        ...(vanId || existing?.vanId ? { vanId: vanId || existing?.vanId } : {}),
        batchNumber: batch.batchNumber,
        expiryDate: batch.expiryDate
      },
      create: { salesmanId, vanId: vanId || null, productId, batchNumber: batch.batchNumber, batchKey: batch.batchKey, expiryDate: batch.expiryDate, quantity: quantityDelta }
    });
    return { stock: updated, negativeStockVariance: prevQuantity + quantityDelta < 0, previousQuantity: prevQuantity, resultingQuantity: updated.quantity };
  }

  const updated = await prisma.vanStock.upsert({
    where,
    update: { quantity: { increment: quantityDelta }, ...(vanId ? { vanId } : {}), batchNumber: batch.batchNumber, expiryDate: batch.expiryDate },
    create: { salesmanId, vanId: vanId || null, productId, batchNumber: batch.batchNumber, batchKey: batch.batchKey, expiryDate: batch.expiryDate, quantity: quantityDelta }
  });
  return { stock: updated, negativeStockVariance: false };
};

/** Apply a signed quantity to whatever a canonical location points at. */
const applyLocationDelta = async (prisma, location, { productId, delta, batchKey, batchNumber, expiryDate, vanId }) => {
  const parsed = parseLocation(location);
  if (parsed.kind === 'WH') {
    return adjustWarehouseStock(prisma, { warehouseId: parsed.warehouseId, productId, delta, batchKey, batchNumber, expiryDate, status: parsed.status });
  }
  if (parsed.kind === 'VAN') {
    return upsertVanStock(prisma, { salesmanId: parsed.salesmanId, vanId, productId, quantityDelta: delta, batchKey, batchNumber, expiryDate });
  }
  if (parsed.kind === 'MASTER') return adjustProductMaster(prisma, productId, delta);
  return undefined; // SUPPLIER / CUSTOMER / ADJUSTMENT / DISPOSAL / TRANSIT: no balance row
};

/** FEFO selection of saleable warehouse stock; excludes expired batches unless a batch is named. */
const pickWarehouseStock = async (prisma, { warehouseId, productId, quantity, batch }) => {
  const where = { warehouseId, productId, stockStatus: STOCK_STATUS.SALEABLE, quantity: { gt: 0 }, ...(batch ? { batchKey: batch.batchKey } : {}) };
  const rows = (await prisma.warehouseStock.findMany({ where })).map((r) => ({ ...r, quantity: r.quantity - r.reservedQty })).filter((r) => r.quantity > 0);
  const today = startOfToday();
  const usable = rows.filter((r) => batch || !r.expiryDate || new Date(r.expiryDate) >= today);
  if (batch && usable.some((r) => r.expiryDate && new Date(r.expiryDate) < today)) {
    throw new StockLedgerError(`Batch ${batch.batchKey} is expired and cannot be issued as saleable stock`, 409, 'EXPIRED_BATCH');
  }
  usable.sort((a, b) => {
    const at = a.expiryDate ? new Date(a.expiryDate).getTime() : Number.MAX_SAFE_INTEGER;
    const bt = b.expiryDate ? new Date(b.expiryDate).getTime() : Number.MAX_SAFE_INTEGER;
    return at - bt || String(a.batchKey).localeCompare(String(b.batchKey));
  });
  let remaining = quantity;
  const picks = [];
  for (const row of usable) {
    if (remaining <= 0) break;
    const take = Math.min(row.quantity, remaining);
    picks.push({ batchKey: row.batchKey, batchNumber: row.batchNumber, expiryDate: row.expiryDate, quantity: take });
    remaining -= take;
  }
  if (remaining > 0) {
    throw new StockLedgerError(
      `Insufficient warehouse stock for product ${productId}. Available: ${quantity - remaining}`,
      400, 'INSUFFICIENT_STOCK', { productId, warehouseId, available: quantity - remaining, requested: quantity }
    );
  }
  return picks;
};

/* ---------------------------------------------------------------- van allocation (sales) */

const allocateVanStock = async (prisma, { salesmanId, productId, quantity, batchNumber, batchKey, expiryDate, isOfflineSync }) => {
  assertPositiveInteger(quantity);
  const requestedBatch = batchNumber || batchKey || expiryDate;

  if (requestedBatch) {
    const batch = normalizeBatch({ batchNumber, batchKey, expiryDate });
    const stock = await prisma.vanStock.findUnique({
      where: { salesmanId_productId_batchKey: { salesmanId, productId, batchKey: batch.batchKey } }
    });
    if (!isOfflineSync && (!stock || stock.quantity < quantity)) {
      throw new StockLedgerError(`Insufficient van stock for product ${productId}. Available: ${stock?.quantity || 0}`, 400, 'INSUFFICIENT_STOCK');
    }
    return [{
      stock: stock || { salesmanId, productId, batchNumber: batch.batchNumber, batchKey: batch.batchKey, expiryDate: batch.expiryDate, vanId: null, quantity: 0 },
      quantity
    }];
  }

  const stocks = await prisma.vanStock.findMany({ where: { salesmanId, productId, quantity: { gt: 0 } } });
  const orderedStocks = stocks.sort((a, b) => {
    const aTime = a.expiryDate ? new Date(a.expiryDate).getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = b.expiryDate ? new Date(b.expiryDate).getTime() : Number.MAX_SAFE_INTEGER;
    return aTime - bTime;
  });

  let remaining = quantity;
  const allocations = [];
  for (const stock of orderedStocks) {
    if (remaining <= 0) break;
    const allocated = Math.min(stock.quantity, remaining);
    allocations.push({ stock, quantity: allocated });
    remaining -= allocated;
  }

  if (remaining > 0) {
    if (!isOfflineSync) {
      throw new StockLedgerError(`Insufficient van stock for product ${productId}. Available: ${quantity - remaining}`, 400, 'INSUFFICIENT_STOCK');
    }
    const primaryStock = orderedStocks[0] || { salesmanId, productId, batchNumber: null, batchKey: NO_BATCH, expiryDate: null, vanId: null, quantity: 0 };
    allocations.push({ stock: primaryStock, quantity: remaining });
  }
  return allocations;
};

/* ---------------------------------------------------------------- warehouse -> van */

/**
 * Issue stock from a warehouse (FEFO) onto a salesman's van. Posts one ledger row per batch consumed.
 * Without warehouseId the legacy "product master only" path is used (stock not assigned to a warehouse).
 */
const loadVanStock = async ({
  salesmanId, vanId, productId, quantity, batchNumber, batchKey, expiryDate, warehouseId,
  referenceType, referenceId, createdById, notes, idempotencyKey
}, prisma) => {
  const tx = prisma || db.prisma;
  assertPositiveInteger(quantity);
  const resolvedVanId = vanId || (await getVanForSalesman(salesmanId, tx))?.id || null;
  const explicit = Boolean(batchNumber || batchKey || expiryDate);
  const entries = [];

  const post = async (pick, index) => {
    await upsertVanStock(tx, { salesmanId, vanId: resolvedVanId, productId, quantityDelta: pick.quantity, batchNumber: pick.batchNumber, batchKey: pick.batchKey, expiryDate: pick.expiryDate });
    entries.push(await createLedgerEntry(tx, {
      movementType: MOVEMENT_TYPES.VAN_LOAD,
      productId,
      quantity: pick.quantity,
      batchNumber: pick.batchNumber,
      batchKey: pick.batchKey,
      expiryDate: pick.expiryDate,
      sourceType: warehouseId ? 'WAREHOUSE' : 'PRODUCT_MASTER',
      sourceId: warehouseId || null,
      destinationType: 'VAN',
      destinationId: resolvedVanId || salesmanId,
      fromLocation: warehouseId ? loc.wh(warehouseId) : loc.MASTER,
      toLocation: loc.van(salesmanId),
      salesmanId,
      vanId: resolvedVanId,
      referenceType,
      referenceId,
      createdById,
      notes,
      idempotencyKey: idempotencyKey ? `${idempotencyKey}:${pick.batchKey}:${index}` : undefined
    }));
  };

  if (!warehouseId) {
    const batch = normalizeBatch({ batchNumber, batchKey, expiryDate });
    await adjustProductMaster(tx, productId, -quantity);
    await post({ quantity, ...batch }, 0);
  } else {
    const picks = await pickWarehouseStock(tx, { warehouseId, productId, quantity, batch: explicit ? normalizeBatch({ batchNumber, batchKey, expiryDate }) : null });
    let i = 0;
    for (const pick of picks) {
      await adjustWarehouseStock(tx, { warehouseId, productId, delta: -pick.quantity, batchKey: pick.batchKey, batchNumber: pick.batchNumber, expiryDate: pick.expiryDate });
      await post(pick, i);
      i += 1;
    }
  }
  return Object.assign(entries[0], { entries });
};

/** Van -> warehouse return of unsold stock, split by disposition. */
const unloadVanStock = async ({ salesmanId, warehouseId, items, referenceType = 'VAN_UNLOAD', referenceId, createdById, notes }, prisma) => {
  const tx = prisma || db.prisma;
  if (!warehouseId) throw new StockLedgerError('warehouseId is required for unload', 400, 'WAREHOUSE_REQUIRED');
  if (!Array.isArray(items) || !items.length) throw new StockLedgerError('At least one unload item is required', 400, 'ITEMS_REQUIRED');
  const resolvedVanId = (await getVanForSalesman(salesmanId, tx))?.id || null;
  const today = startOfToday();
  const entries = [];
  let seq = 0;

  for (const item of items) {
    const productId = item.productId || item.product_id;
    let batch = normalizeBatch({ batchNumber: item.batchNumber || item.batch_number, batchKey: item.batchKey || item.batch_key, expiryDate: item.expiryDate || item.expiry_date });
    const batchGiven = Boolean(item.batchNumber || item.batch_number || item.batchKey || item.batch_key || item.expiryDate || item.expiry_date);
    if (!batchGiven) {
      // No batch named: resolve it when the van holds exactly one batch of the product, otherwise ask for one.
      const held = await tx.vanStock.findMany({ where: { salesmanId, productId, quantity: { gt: 0 } } });
      if (held.length > 1) {
        throw new StockLedgerError(`Product ${productId} is on the van in several batches; specify batchKey`, 400, 'BATCH_REQUIRED', { batches: held.map((h) => ({ batchKey: h.batchKey, quantity: h.quantity })) });
      }
      if (held.length === 1) batch = normalizeBatch({ batchNumber: held[0].batchNumber, batchKey: held[0].batchKey, expiryDate: held[0].expiryDate });
    }
    const buckets = [
      [STOCK_STATUS.SALEABLE, Number(item.saleableQty ?? item.saleable_qty ?? 0)],
      [STOCK_STATUS.DAMAGED, Number(item.damagedQty ?? item.damaged_qty ?? 0)],
      [STOCK_STATUS.EXPIRED, Number(item.expiredQty ?? item.expired_qty ?? 0)]
    ];
    for (const [, qty] of buckets) {
      if (!Number.isInteger(qty) || qty < 0) throw new StockLedgerError('Unload quantities must be non-negative integers', 400, 'INVALID_QUANTITY');
    }
    const total = buckets.reduce((s, [, q]) => s + q, 0);
    if (total === 0) continue;

    const van = await tx.vanStock.findUnique({ where: { salesmanId_productId_batchKey: { salesmanId, productId, batchKey: batch.batchKey } } });
    const stockExpiry = van?.expiryDate || batch.expiryDate;
    const saleableQty = buckets[0][1];
    if (saleableQty > 0 && stockExpiry && new Date(stockExpiry) < today) {
      throw new StockLedgerError(`Batch ${batch.batchKey} is expired; unload it as expired stock`, 409, 'EXPIRED_BATCH');
    }

    await upsertVanStock(tx, { salesmanId, vanId: resolvedVanId, productId, quantityDelta: -total, ...batch, expiryDate: stockExpiry });
    for (const [status, qty] of buckets) {
      if (qty === 0) continue;
      await adjustWarehouseStock(tx, { warehouseId, productId, delta: qty, ...batch, expiryDate: stockExpiry, status });
      entries.push(await createLedgerEntry(tx, {
        movementType: MOVEMENT_TYPES.UNLOAD,
        productId,
        quantity: qty,
        ...batch,
        expiryDate: stockExpiry,
        sourceType: 'VAN',
        sourceId: resolvedVanId || salesmanId,
        destinationType: 'WAREHOUSE',
        destinationId: warehouseId,
        fromLocation: loc.van(salesmanId),
        toLocation: loc.wh(warehouseId, status),
        salesmanId,
        vanId: resolvedVanId,
        referenceType,
        referenceId,
        createdById,
        notes,
        metadata: { disposition: status },
        idempotencyKey: referenceId ? `${referenceType}:${referenceId}:${productId}:${batch.batchKey}:${status}:${seq}` : undefined
      }));
      seq += 1;
    }
  }
  if (!entries.length) throw new StockLedgerError('Nothing to unload', 400, 'ITEMS_REQUIRED');
  return entries;
};

/* ---------------------------------------------------------------- sales */

const recordVanSale = async ({ salesmanId, vanId, items, orderId, createdById }, options = {}, prisma) => {
  const tx = (prisma || (options && (options.prisma || (options.$transaction ? options : null)))) || db.prisma;
  const isOfflineSync = Boolean(options?.isOfflineSync);
  const resolvedVanId = vanId || (await getVanForSalesman(salesmanId, tx))?.id || null;
  const ledgerEntries = [];

  if (isOfflineSync && !options?.allowNegativeStock) {
    // Pre-flight: report the whole product shortfall (the conditional decrements below remain the race-safe guard).
    const wanted = new Map();
    for (const item of items) { const pid = item.product_id || item.productId; wanted.set(pid, (wanted.get(pid) || 0) + Number(item.quantity)); }
    for (const [pid, requested] of wanted) {
      const rows = await tx.vanStock.findMany({ where: { salesmanId, productId: pid, quantity: { gt: 0 } }, select: { quantity: true } });
      const available = rows.reduce((sum, r) => sum + r.quantity, 0);
      if (requested > available) {
        throw new StockLedgerError(`Offline sale exceeds van stock for product ${pid}. Available: ${available}, sold offline: ${requested}`, 409, 'STOCK_CONFLICT', { productId: pid, salesmanId, available, requested });
      }
    }
  }

  for (const item of items) {
    const productId = item.product_id || item.productId;
    const quantity = Number(item.quantity);
    const allocations = await allocateVanStock(tx, {
      salesmanId,
      productId,
      quantity,
      batchNumber: item.batch_number || item.batchNumber,
      batchKey: item.batch_key || item.batchKey,
      expiryDate: item.expiry_date || item.expiryDate,
      isOfflineSync
    });

    for (const allocation of allocations) {
      const result = await upsertVanStock(tx, {
        salesmanId,
        vanId: resolvedVanId || allocation.stock.vanId,
        productId,
        quantityDelta: -allocation.quantity,
        batchNumber: allocation.stock.batchNumber,
        batchKey: allocation.stock.batchKey,
        expiryDate: allocation.stock.expiryDate,
        isOfflineSync,
        allowNegativeStock: Boolean(options?.allowNegativeStock)
      });

      const metadata = isOfflineSync ? {
        isOfflineSync: true,
        negativeStockVariance: result.negativeStockVariance,
        previousQuantity: result.previousQuantity,
        resultingQuantity: result.resultingQuantity,
        ...(options?.allowNegativeStock ? { supervisorOverride: true, overrideReason: options.overrideReason || null, overrideById: options.overrideById || null } : {})
      } : undefined;
      const notes = result.negativeStockVariance
        ? `OFFLINE SYNC: Negative van stock variance created (resulting quantity: ${result.resultingQuantity})`
        : undefined;

      ledgerEntries.push(await createLedgerEntry(tx, {
        movementType: MOVEMENT_TYPES.SALE,
        productId,
        quantity: allocation.quantity,
        batchNumber: allocation.stock.batchNumber,
        batchKey: allocation.stock.batchKey,
        expiryDate: allocation.stock.expiryDate,
        sourceType: 'VAN',
        sourceId: resolvedVanId || allocation.stock.vanId || salesmanId,
        destinationType: 'CUSTOMER',
        destinationId: null,
        fromLocation: loc.van(salesmanId),
        toLocation: loc.CUSTOMER,
        salesmanId,
        vanId: resolvedVanId || allocation.stock.vanId,
        referenceType: 'ORDER',
        referenceId: orderId,
        createdById,
        metadata,
        notes,
        // one order can only post its sale once, whatever the retry path
        idempotencyKey: orderId ? `SALE:${orderId}:${productId}:${allocation.stock.batchKey}:${ledgerEntries.length}` : undefined
      }));
    }
  }
  return ledgerEntries;
};

/* ---------------------------------------------------------------- van <-> van */

const transferVanStock = async ({ fromSalesmanId, toSalesmanId, items, referenceId, createdById }, prisma) => {
  const tx = prisma || db.prisma;
  if (fromSalesmanId === toSalesmanId) throw new StockLedgerError('Source and destination van must differ', 400, 'SAME_VAN');
  const fromVanId = (await getVanForSalesman(fromSalesmanId, tx))?.id || null;
  const toVanId = (await getVanForSalesman(toSalesmanId, tx))?.id || null;
  const ledgerEntries = [];

  for (const item of items) {
    const productId = item.productId || item.product_id;
    const quantity = Number(item.quantity);
    const allocations = await allocateVanStock(tx, {
      salesmanId: fromSalesmanId,
      productId,
      quantity,
      batchNumber: item.batchNumber || item.batch_number,
      batchKey: item.batchKey || item.batch_key,
      expiryDate: item.expiryDate || item.expiry_date
    });

    for (const allocation of allocations) {
      await upsertVanStock(tx, {
        salesmanId: fromSalesmanId, vanId: fromVanId || allocation.stock.vanId, productId, quantityDelta: -allocation.quantity,
        batchNumber: allocation.stock.batchNumber, batchKey: allocation.stock.batchKey, expiryDate: allocation.stock.expiryDate
      });
      await upsertVanStock(tx, {
        salesmanId: toSalesmanId, vanId: toVanId, productId, quantityDelta: allocation.quantity,
        batchNumber: allocation.stock.batchNumber, batchKey: allocation.stock.batchKey, expiryDate: allocation.stock.expiryDate
      });

      ledgerEntries.push(await createLedgerEntry(tx, {
        movementType: MOVEMENT_TYPES.TRANSFER,
        productId,
        quantity: allocation.quantity,
        batchNumber: allocation.stock.batchNumber,
        batchKey: allocation.stock.batchKey,
        expiryDate: allocation.stock.expiryDate,
        sourceType: 'VAN',
        sourceId: fromVanId || fromSalesmanId,
        destinationType: 'VAN',
        destinationId: toVanId || toSalesmanId,
        fromLocation: loc.van(fromSalesmanId),
        toLocation: loc.van(toSalesmanId),
        salesmanId: fromSalesmanId,
        vanId: fromVanId,
        referenceType: 'VAN_TRANSFER',
        referenceId,
        createdById,
        metadata: { toSalesmanId, toVanId },
        idempotencyKey: referenceId ? `VAN_TRANSFER:${referenceId}:${productId}:${allocation.stock.batchKey}:${ledgerEntries.length}` : undefined
      }));
    }
  }
  return ledgerEntries;
};

/* ---------------------------------------------------------------- reversal */

const reverseLedgerEntry = async (ledgerId, user) => {
  return db.prisma.$transaction(async (prisma) => {
    // Claim the entry atomically: only one concurrent reverser can win.
    const claim = await prisma.stockLedger.updateMany({ where: { id: ledgerId, reversedAt: null }, data: { reversedAt: new Date() } });
    const entry = await prisma.stockLedger.findUnique({ where: { id: ledgerId } });
    if (!entry) throw new StockLedgerError('Ledger entry not found', 404, 'NOT_FOUND');
    if (claim.count === 0) throw new StockLedgerError('Ledger entry is already reversed', 409, 'ALREADY_REVERSED');
    if (entry.movementType === MOVEMENT_TYPES.REVERSAL) throw new StockLedgerError('A reversal cannot be reversed', 409, 'NOT_REVERSIBLE');
    if (entry.movementType === MOVEMENT_TYPES.SALE) {
      throw new StockLedgerError('Sales stock movements are reversed by cancelling the order/invoice, not directly', 409, 'NOT_REVERSIBLE');
    }
    if (!entry.fromLocation && !entry.toLocation) {
      throw new StockLedgerError('Legacy ledger entry without locations cannot be reversed automatically; post an adjustment', 409, 'LEGACY_ENTRY');
    }

    const batch = { batchNumber: entry.batchNumber, batchKey: entry.batchKey, expiryDate: entry.expiryDate };
    // Inverse effect: take it back from where it went, return it to where it came from.
    await applyLocationDelta(prisma, entry.toLocation, { productId: entry.productId, delta: -entry.quantity, vanId: entry.vanId, ...batch });
    await applyLocationDelta(prisma, entry.fromLocation, { productId: entry.productId, delta: entry.quantity, vanId: entry.vanId, ...batch });

    const reversal = await createLedgerEntry(prisma, {
      movementType: MOVEMENT_TYPES.REVERSAL,
      productId: entry.productId,
      quantity: entry.quantity,
      ...batch,
      sourceType: entry.destinationType,
      sourceId: entry.destinationId,
      destinationType: entry.sourceType,
      destinationId: entry.sourceId,
      fromLocation: entry.toLocation,
      toLocation: entry.fromLocation,
      salesmanId: entry.salesmanId,
      vanId: entry.vanId,
      referenceType: 'STOCK_LEDGER',
      referenceId: ledgerId,
      reversalOfId: ledgerId,
      createdById: user?.userId,
      notes: `Reversal of ${entry.movementType} movement`,
      idempotencyKey: `REVERSAL:${ledgerId}`
    });
    await auditService.record({
      prisma, actor: { userId: user?.userId }, entity: 'StockLedger', entityId: ledgerId, action: 'STOCK_MOVEMENT_REVERSED',
      details: { movementType: entry.movementType, productId: entry.productId, quantity: entry.quantity, from: entry.fromLocation, to: entry.toLocation }
    });
    return reversal;
  });
};

/** Return the van stock sold on an order (used when a confirmed order is cancelled). Idempotent. */
const reverseOrderSale = async (prisma, orderId, user) => {
  const sales = await prisma.stockLedger.findMany({ where: { movementType: MOVEMENT_TYPES.SALE, referenceType: 'ORDER', referenceId: orderId, reversedAt: null } });
  for (const entry of sales) {
    const claim = await prisma.stockLedger.updateMany({ where: { id: entry.id, reversedAt: null }, data: { reversedAt: new Date() } });
    if (claim.count === 0) continue;
    await upsertVanStock(prisma, {
      salesmanId: entry.salesmanId, vanId: entry.vanId, productId: entry.productId, quantityDelta: entry.quantity,
      batchNumber: entry.batchNumber, batchKey: entry.batchKey, expiryDate: entry.expiryDate
    });
    await createLedgerEntry(prisma, {
      movementType: MOVEMENT_TYPES.REVERSAL, productId: entry.productId, quantity: entry.quantity,
      batchNumber: entry.batchNumber, batchKey: entry.batchKey, expiryDate: entry.expiryDate,
      sourceType: 'CUSTOMER', destinationType: 'VAN', destinationId: entry.sourceId, fromLocation: loc.CUSTOMER, toLocation: loc.van(entry.salesmanId),
      salesmanId: entry.salesmanId, vanId: entry.vanId, referenceType: 'ORDER', referenceId: orderId, reversalOfId: entry.id,
      createdById: user?.userId, notes: 'Order cancelled: sale reversed', idempotencyKey: `REVERSAL:${entry.id}`
    });
  }
  return sales.length;
};

/* ---------------------------------------------------------------- manual movements / adjustments */

/**
 * Signed stock adjustment (stock count correction, damage write-off, etc.) with mandatory reason.
 *  scope WAREHOUSE: { warehouseId, status }   scope VAN: { salesmanId }
 */
const postAdjustment = async ({ scope, warehouseId, salesmanId, productId, delta, reason, batchNumber, batchKey, expiryDate, status = STOCK_STATUS.SALEABLE, referenceType = 'ADJUSTMENT', referenceId, idempotencyKey, createdById, metadata }, prisma) => {
  const tx = prisma || db.prisma;
  if (!reason || !String(reason).trim()) throw new StockLedgerError('A reason is required for stock adjustments', 400, 'REASON_REQUIRED');
  if (!Number.isInteger(delta) || delta === 0) throw new StockLedgerError('Adjustment delta must be a non-zero integer', 400, 'INVALID_QUANTITY');
  const batch = normalizeBatch({ batchNumber, batchKey, expiryDate });
  const target = scope === 'VAN' ? loc.van(salesmanId) : loc.wh(warehouseId, status);
  if (scope === 'VAN' && !salesmanId) throw new StockLedgerError('salesmanId is required', 400, 'SALESMAN_REQUIRED');
  if (scope !== 'VAN' && !warehouseId) throw new StockLedgerError('warehouseId is required', 400, 'WAREHOUSE_REQUIRED');

  const vanId = scope === 'VAN' ? (await getVanForSalesman(salesmanId, tx))?.id || null : null;
  await applyLocationDelta(tx, target, { productId, delta, vanId, ...batch });
  return createLedgerEntry(tx, {
    movementType: MOVEMENT_TYPES.ADJUSTMENT,
    productId,
    quantity: Math.abs(delta),
    ...batch,
    sourceType: delta < 0 ? (scope === 'VAN' ? 'VAN' : 'WAREHOUSE') : 'ADJUSTMENT',
    sourceId: delta < 0 ? (scope === 'VAN' ? vanId || salesmanId : warehouseId) : null,
    destinationType: delta > 0 ? (scope === 'VAN' ? 'VAN' : 'WAREHOUSE') : 'ADJUSTMENT',
    destinationId: delta > 0 ? (scope === 'VAN' ? vanId || salesmanId : warehouseId) : null,
    fromLocation: delta < 0 ? target : loc.ADJUSTMENT,
    toLocation: delta > 0 ? target : loc.ADJUSTMENT,
    salesmanId: scope === 'VAN' ? salesmanId : null,
    vanId,
    referenceType,
    referenceId,
    createdById,
    notes: String(reason).trim(),
    metadata: { ...(metadata || {}), scope, status },
    idempotencyKey
  });
};

const recordManualMovement = async (data, user) => {
  const movementType = String(data.movementType || '').toUpperCase();
  if (!Object.values(MOVEMENT_TYPES).includes(movementType)) {
    throw new StockLedgerError('Invalid movement type', 400, 'INVALID_MOVEMENT_TYPE');
  }
  const quantity = Number(data.quantity);
  assertPositiveInteger(quantity);

  return db.prisma.$transaction(async (prisma) => {
    const createdById = user?.userId;
    switch (movementType) {
      case MOVEMENT_TYPES.VAN_LOAD:
        return loadVanStock({ ...data, quantity, createdById, referenceType: data.referenceType || 'MANUAL_LOAD' }, prisma);

      case MOVEMENT_TYPES.WAREHOUSE_LOAD: {
        // Receipt without a GRN document (opening balance / direct receipt). Prefer POST /api/inventory/grn.
        if (!data.warehouseId) throw new StockLedgerError('warehouseId is required', 400, 'WAREHOUSE_REQUIRED');
        const batch = normalizeBatch(data);
        await adjustWarehouseStock(prisma, { warehouseId: data.warehouseId, productId: data.productId, delta: quantity, ...batch });
        return createLedgerEntry(prisma, {
          ...data, movementType, quantity, ...batch,
          sourceType: 'SUPPLIER', destinationType: 'WAREHOUSE', destinationId: data.warehouseId,
          fromLocation: loc.SUPPLIER, toLocation: loc.wh(data.warehouseId), createdById
        });
      }

      case MOVEMENT_TYPES.ADJUSTMENT: {
        const delta = Number(data.delta ?? (data.direction === 'DECREASE' ? -quantity : quantity));
        return postAdjustment({
          scope: data.salesmanId && !data.warehouseId ? 'VAN' : 'WAREHOUSE',
          warehouseId: data.warehouseId, salesmanId: data.salesmanId, productId: data.productId, delta,
          reason: data.reason || data.notes, batchNumber: data.batchNumber, batchKey: data.batchKey, expiryDate: data.expiryDate,
          status: data.status || STOCK_STATUS.SALEABLE, createdById, referenceType: 'MANUAL_ADJUSTMENT'
        }, prisma);
      }

      case MOVEMENT_TYPES.UNLOAD:
        return (await unloadVanStock({
          salesmanId: data.salesmanId, warehouseId: data.warehouseId, createdById, notes: data.notes,
          items: [{ productId: data.productId, batchNumber: data.batchNumber, batchKey: data.batchKey, expiryDate: data.expiryDate, saleableQty: quantity }]
        }, prisma))[0];

      case MOVEMENT_TYPES.RETURN_DAMAGED:
      case MOVEMENT_TYPES.EXPIRY: {
        // Write-off of van stock that became damaged/expired. With warehouseId it is held as damaged/expired stock there.
        if (!data.salesmanId) throw new StockLedgerError('salesmanId is required', 400, 'SALESMAN_REQUIRED');
        const status = movementType === MOVEMENT_TYPES.EXPIRY ? STOCK_STATUS.EXPIRED : STOCK_STATUS.DAMAGED;
        return (await unloadVanStock({
          salesmanId: data.salesmanId, warehouseId: data.warehouseId, createdById, notes: data.notes,
          items: [{ productId: data.productId, batchNumber: data.batchNumber, batchKey: data.batchKey, expiryDate: data.expiryDate, [status === STOCK_STATUS.EXPIRED ? 'expiredQty' : 'damagedQty']: quantity }]
        }, prisma))[0];
      }

      case MOVEMENT_TYPES.RETURN_GOOD:
        throw new StockLedgerError('Returned goods are restocked through return inspection (POST /api/inventory/returns/:id/inspect)', 409, 'USE_RETURN_INSPECTION');
      case MOVEMENT_TYPES.TRANSFER:
        throw new StockLedgerError('Use the transfer endpoints for stock transfers', 409, 'USE_TRANSFER_ENDPOINTS');
      default:
        throw new StockLedgerError(`Movement type ${movementType} cannot be posted manually`, 409, 'NOT_MANUAL');
    }
  });
};

/* ---------------------------------------------------------------- reconciliation */

/**
 * Ledger-derived movement summary for one salesman's van in (periodStart, periodEnd].
 * Returns Map<productId:batchKey, {...flows}> using canonical locations.
 */
const summariseVanMovements = async (prisma, salesmanId, startSeq, endSeq) => {
  const van = loc.van(salesmanId);
  const entries = await prisma.stockLedger.findMany({
    // Corrections posted by an approved reconciliation are already inside the next opening balance (the physical count).
    // NULL-safe exclusion: a plain NOT (reference_type = 'RECONCILIATION') would also drop rows whose reference_type is NULL.
    where: {
      seq: { ...(startSeq ? { gt: startSeq } : {}), lte: endSeq },
      AND: [
        { OR: [{ fromLocation: van }, { toLocation: van }] },
        { OR: [{ referenceType: null }, { referenceType: { not: 'RECONCILIATION' } }] }
      ]
    },
    orderBy: { seq: 'asc' }
  });

  const rows = new Map();
  const row = (e) => {
    const key = `${e.productId}:${e.batchKey}`;
    if (!rows.has(key)) {
      rows.set(key, { productId: e.productId, batchNumber: e.batchNumber, batchKey: e.batchKey, expiryDate: e.expiryDate,
        loaded: 0, sold: 0, returned: 0, damagedExpired: 0, transfersIn: 0, transfersOut: 0, unloaded: 0, adjustmentsNet: 0 });
    }
    return rows.get(key);
  };

  for (const e of entries) {
    const r = row(e);
    const inbound = e.toLocation === van;
    const sign = inbound ? 1 : -1;
    switch (e.movementType) {
      case MOVEMENT_TYPES.VAN_LOAD: r.loaded += e.quantity; break;
      case MOVEMENT_TYPES.SALE: r.sold += e.quantity; break;
      case MOVEMENT_TYPES.RETURN_GOOD: r.returned += sign * e.quantity; break;
      case MOVEMENT_TYPES.RETURN_DAMAGED:
      case MOVEMENT_TYPES.EXPIRY: r.damagedExpired += e.quantity; break;
      case MOVEMENT_TYPES.TRANSFER: if (inbound) r.transfersIn += e.quantity; else r.transfersOut += e.quantity; break;
      case MOVEMENT_TYPES.UNLOAD: r.unloaded += e.quantity; break;
      default: r.adjustmentsNet += sign * e.quantity; // ADJUSTMENT, REVERSAL, anything else
    }
  }
  return rows;
};

const createReconciliation = async (data, user, outerTx) => {
  const salesmanId = data.salesmanId || user?.userId;
  if (!salesmanId) throw new StockLedgerError('salesmanId is required', 400, 'SALESMAN_REQUIRED');
  if (!Array.isArray(data.items) || data.items.length === 0) {
    throw new StockLedgerError('At least one physical count item is required', 400, 'ITEMS_REQUIRED');
  }

  const run = async (prisma) => {
    const businessDate = new Date(data.businessDate || new Date());
    businessDate.setHours(0, 0, 0, 0);
    const periodEnd = new Date();
    const { _max } = await prisma.stockLedger.aggregate({ _max: { seq: true } });
    const periodEndSeq = _max.seq || 0;

    // Serialise per salesman so two reconciliations cannot interleave.
    await prisma.$queryRaw(Prisma.sql`SELECT id FROM users WHERE id = ${salesmanId} FOR UPDATE`);

    const open = await prisma.stockReconciliation.findFirst({ where: { salesmanId, status: 'PENDING' } });
    if (open) throw new StockLedgerError('A pending reconciliation already exists for this salesman', 409, 'RECONCILIATION_PENDING', { reconciliationId: open.id });
    const sameDay = await prisma.stockReconciliation.findFirst({ where: { salesmanId, businessDate } });
    if (sameDay) throw new StockLedgerError('A reconciliation already exists for this business date', 409, 'RECONCILIATION_EXISTS', { reconciliationId: sameDay.id });

    const previous = await prisma.stockReconciliation.findFirst({
      where: { salesmanId, status: 'APPROVED' }, orderBy: { periodEndSeq: 'desc' }, include: { items: true }
    });
    const periodStart = previous?.periodEnd || null;

    const flows = await summariseVanMovements(prisma, salesmanId, previous?.periodEndSeq || 0, periodEndSeq);
    // First reconciliation: the ledger is replayed from the beginning, so opening is zero. Later ones open at the previous physical count.
    const openingBalances = previous ? new Map(previous.items.map((i) => [`${i.productId}:${i.batchKey}`, i.physicalClosingStock])) : new Map();
    const systemRows = await prisma.vanStock.findMany({ where: { salesmanId } });
    const systemByKey = new Map(systemRows.map((r) => [`${r.productId}:${r.batchKey}`, r]));

    // The physical count must cover every line that has stock or activity.
    const counted = new Map();
    for (const item of data.items) {
      const productId = item.productId || item.product_id;
      const batch = normalizeBatch({ batchNumber: item.batchNumber || item.batch_number, batchKey: item.batchKey || item.batch_key, expiryDate: item.expiryDate || item.expiry_date });
      const physical = Number(item.physicalClosingStock ?? item.physical_closing_stock ?? item.closingCount ?? item.closing_count);
      const damaged = Number(item.damagedCount ?? item.damaged_count ?? 0);
      const expired = Number(item.expiredCount ?? item.expired_count ?? 0);
      if (![physical, damaged, expired].every((n) => Number.isInteger(n) && n >= 0)) throw new StockLedgerError('Counted quantities must be non-negative integers', 400, 'INVALID_QUANTITY');
      counted.set(`${productId}:${batch.batchKey}`, { productId, ...batch, physical, damaged, expired });
    }
    if ([...counted.values()].some((c) => c.damaged + c.expired > 0) && !data.warehouseId) {
      throw new StockLedgerError('warehouseId is required when damaged or expired units are reported', 400, 'WAREHOUSE_REQUIRED');
    }
    const required = new Set([...flows.keys(), ...[...systemByKey].filter(([, r]) => r.quantity !== 0).map(([k]) => k), ...[...openingBalances].filter(([, q]) => q !== 0).map(([k]) => k)]);
    const missing = [...required].filter((k) => !counted.has(k));
    if (missing.length && !data.allowPartial) {
      throw new StockLedgerError('Physical count is missing for lines with stock or movement', 400, 'COUNT_INCOMPLETE', { missing });
    }

    const items = [];
    for (const [key, c] of counted) {
      const f = flows.get(key) || { loaded: 0, sold: 0, returned: 0, damagedExpired: 0, transfersIn: 0, transfersOut: 0, unloaded: 0, adjustmentsNet: 0 };
      const opening = openingBalances.get(key) || 0;
      // opening + received(loaded) + returns + transfers in - sales - transfers out - unloaded - damaged/expired +/- adjustments
      const expected = opening + f.loaded + f.returned + f.transfersIn - f.sold - f.transfersOut - f.unloaded - f.damagedExpired + f.adjustmentsNet;
      const system = systemByKey.get(key)?.quantity ?? 0;
      items.push({
        productId: c.productId, batchNumber: c.batchNumber, batchKey: c.batchKey, expiryDate: c.expiryDate || systemByKey.get(key)?.expiryDate || null,
        openingStock: opening, loadedStock: f.loaded, soldStock: f.sold, returnedStock: f.returned, damagedExpiredStock: f.damagedExpired,
        transfersIn: f.transfersIn, transfersOut: f.transfersOut, unloadedStock: f.unloaded, adjustmentsNet: f.adjustmentsNet,
        expectedClosingStock: expected, systemClosingStock: system, physicalClosingStock: c.physical,
        damagedCount: c.damaged, expiredCount: c.expired,
        // everything physically found (good + damaged + expired) is compared with what the ledger says should be on the van
        variance: c.physical + c.damaged + c.expired - expected
      });
    }

    const reconciliationNo = `REC-${businessDate.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const created = await prisma.stockReconciliation.create({
      data: {
        reconciliationNo, salesmanId, vanId: data.vanId || null, warehouseId: data.warehouseId || null, businessDate, periodStart, periodEnd, periodEndSeq, status: 'PENDING',
        varianceReason: data.varianceReason || null, notes: data.notes || null, items: { create: items }
      },
      include: { items: true }
    });
    await auditService.record({
      prisma, actor: { userId: user?.userId }, entity: 'StockReconciliation', entityId: created.id, action: 'RECONCILIATION_CREATED',
      details: { reconciliationNo, salesmanId, lines: items.length, totalVariance: items.reduce((s, i) => s + i.variance, 0), ledgerDrift: items.filter((i) => i.systemClosingStock !== i.expectedClosingStock).length }
    });
    return created;
  };
  return outerTx ? run(outerTx) : db.prisma.$transaction(run, { timeout: 30000 });
};

/** True when the van holds stock or has ledger movement since the last approved count (so a count is mandatory). */
const vanHasActivity = async (prisma, salesmanId) => {
  const held = await prisma.vanStock.count({ where: { salesmanId, quantity: { not: 0 } } });
  if (held > 0) return true;
  const previous = await prisma.stockReconciliation.findFirst({ where: { salesmanId, status: 'APPROVED' }, orderBy: { periodEndSeq: 'desc' }, select: { periodEndSeq: true } });
  const van = loc.van(salesmanId);
  const moved = await prisma.stockLedger.count({ where: { seq: { gt: previous?.periodEndSeq || 0 }, OR: [{ fromLocation: van }, { toLocation: van }] } });
  return moved > 0;
};

/**
 * Remove a non-approved reconciliation (e.g. when a rejected settlement is re-counted).
 * M4.2.1: one transaction. The parent row is locked, the child items are deleted explicitly (so no orphan rows are left
 * even where the database has no ON DELETE CASCADE foreign key), the parent is deleted, and the audit entry records how
 * many items were removed. Approved reconciliations are never deleted. Audit history of earlier events is untouched.
 * Safe to call concurrently: the second caller waits for the lock, finds nothing and returns { deleted: false }.
 * `prisma` may be a transaction client (settlement flow) or the root client.
 */
const deletePendingReconciliation = async (id, user, prisma = db.prisma) => {
  const run = async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM stock_reconciliations WHERE id = ${id} FOR UPDATE`);
    const rec = await tx.stockReconciliation.findUnique({ where: { id } });
    if (!rec) return { deleted: false, items: 0 };
    if (rec.status === 'APPROVED') throw new StockLedgerError('An approved reconciliation cannot be deleted', 409, 'INVALID_STATE');
    const removed = await tx.stockReconciliationItem.deleteMany({ where: { reconciliationId: id } });
    await tx.stockReconciliation.delete({ where: { id } });
    await auditService.record({ prisma: tx, actor: { userId: user?.userId }, entity: 'StockReconciliation', entityId: id, action: 'RECONCILIATION_DISCARDED', details: { reconciliationNo: rec.reconciliationNo, status: rec.status, itemsRemoved: removed.count } });
    return { deleted: true, items: removed.count };
  };
  return typeof prisma.$transaction === 'function' ? prisma.$transaction(run, { timeout: 30000 }) : run(prisma);
};

/** Approval posts one ADJUSTMENT per line so that van stock equals the physical count. */
const approveReconciliation = async (id, data, user, outerTx) => {
  const run = async (prisma) => {
    await prisma.$queryRaw(Prisma.sql`SELECT id FROM stock_reconciliations WHERE id = ${id} FOR UPDATE`);
    const rec = await prisma.stockReconciliation.findUnique({ where: { id }, include: { items: true } });
    if (!rec) throw new StockLedgerError('Reconciliation not found', 404, 'NOT_FOUND');
    if (rec.status !== 'PENDING') throw new StockLedgerError(`Reconciliation is already ${rec.status}`, 409, 'INVALID_STATE');

    // M4.1 approval policy (supervisors may approve): mandatory reason + maker-checker. The recorder of a count can
    // never approve it, whatever their role. settlementService approves its own end-of-day count internally and has
    // its own maker-checker, so it passes skipApprovalPolicy.
    let approvalReason = null;
    if (!data?.skipApprovalPolicy) {
      approvalReason = String(data?.approvalReason || '').trim();
      if (approvalReason.length < 10) throw new StockLedgerError('An approval reason of at least 10 characters is required', 400, 'APPROVAL_REASON_REQUIRED');
      const maker = await prisma.auditLog.findFirst({ where: { entity: 'StockReconciliation', entityId: id, action: 'RECONCILIATION_CREATED' }, select: { userId: true } });
      if (maker?.userId && maker.userId === user?.userId) throw new StockLedgerError('Maker-checker: you cannot approve a count you recorded', 403, 'SELF_APPROVAL');
    }

    const totalFound = (i) => i.physicalClosingStock + i.damagedCount + i.expiredCount;
    const hasVariance = rec.items.some((i) => i.variance !== 0 || i.systemClosingStock !== totalFound(i));
    if (hasVariance && !String(data?.varianceReason || rec.varianceReason || '').trim()) {
      throw new StockLedgerError('varianceReason is required to approve a reconciliation with variance', 400, 'REASON_REQUIRED');
    }

    let adjustments = 0;
    for (const item of rec.items) {
      // Correct the system balance as it stood when the count was taken; movements since then are preserved.
      const delta = totalFound(item) - item.systemClosingStock;
      if (delta !== 0) {
        await postAdjustment({
          scope: 'VAN', salesmanId: rec.salesmanId, productId: item.productId, delta,
          reason: `Reconciliation ${rec.reconciliationNo}: ${data?.varianceReason || rec.varianceReason}`,
          batchNumber: item.batchNumber, batchKey: item.batchKey, expiryDate: item.expiryDate,
          referenceType: 'RECONCILIATION', referenceId: rec.id, createdById: user?.userId,
          idempotencyKey: `RECON:${rec.id}:${item.productId}:${item.batchKey}`
        }, prisma);
        adjustments += 1;
      }
    }

    // Damaged / expired units found on the van go to the depot's damaged / expired buckets so they can no longer be sold.
    const disposal = rec.items.filter((i) => i.damagedCount + i.expiredCount > 0);
    if (disposal.length) {
      if (!rec.warehouseId) throw new StockLedgerError('warehouseId is required to receive damaged or expired units', 400, 'WAREHOUSE_REQUIRED');
      await unloadVanStock({
        salesmanId: rec.salesmanId, warehouseId: rec.warehouseId, referenceType: 'RECONCILIATION', referenceId: rec.id, createdById: user?.userId,
        notes: `Reconciliation ${rec.reconciliationNo}: damaged/expired found at count`,
        items: disposal.map((i) => ({ productId: i.productId, batchNumber: i.batchNumber, batchKey: i.batchKey, expiryDate: i.expiryDate, damagedQty: i.damagedCount, expiredQty: i.expiredCount }))
      }, prisma);
    }

    const updated = await prisma.stockReconciliation.update({
      where: { id },
      data: {
        status: 'APPROVED', varianceReason: data?.varianceReason || rec.varianceReason,
        approvedById: user?.userId || null, approvedAt: new Date(), adjustmentPostedAt: new Date()
      },
      include: { items: true }
    });
    await auditService.record({
      prisma, actor: { userId: user?.userId }, entity: 'StockReconciliation', entityId: id, action: 'RECONCILIATION_APPROVED',
      details: { reconciliationNo: rec.reconciliationNo, adjustmentsPosted: adjustments, varianceReason: updated.varianceReason, approvalReason, approverRole: user?.role || null }
    });
    return updated;
  };
  return outerTx ? run(outerTx) : db.prisma.$transaction(run, { timeout: 30000 });
};

const rejectReconciliation = async (id, data, user) => {
  return db.prisma.$transaction(async (prisma) => {
    await prisma.$queryRaw(Prisma.sql`SELECT id FROM stock_reconciliations WHERE id = ${id} FOR UPDATE`);
    const rec = await prisma.stockReconciliation.findUnique({ where: { id } });
    if (!rec) throw new StockLedgerError('Reconciliation not found', 404, 'NOT_FOUND');
    if (rec.status !== 'PENDING') throw new StockLedgerError(`Reconciliation is already ${rec.status}`, 409, 'INVALID_STATE');
    const updated = await prisma.stockReconciliation.update({ where: { id }, data: { status: 'REJECTED', notes: data?.reason || rec.notes } });
    await auditService.record({ prisma, actor: { userId: user?.userId }, entity: 'StockReconciliation', entityId: id, action: 'RECONCILIATION_REJECTED', details: { reason: data?.reason || null } });
    return updated;
  });
};

/* ---------------------------------------------------------------- integrity check */

/**
 * Compares materialised balances with a replay of the ledger (movements that carry locations).
 * Reports drift per (location, product, batch). Legacy rows without locations are ignored, so
 * pre-M2 stock shows up as drift until an opening-balance adjustment is posted.
 */
const verifyInventoryIntegrity = async (prisma = db.prisma, { productId, limit = 500, offset = 0 } = {}) => {
  // M4: set-based. The ledger is replayed by the database (GROUP BY location/product/batch); nothing is cached.
  // Detail lists are capped (limit/offset on drift) while the counts and `ok` are exact.
  const pid = productId ? Prisma.sql`AND product_id = ${productId}` : Prisma.empty;
  const lim = Math.min(Math.max(parseInt(limit, 10) || 500, 1), 5000);
  const off = Math.max(parseInt(offset, 10) || 0, 0);
  const whAvailPid = productId ? Prisma.sql`WHERE product_id = ${productId}` : Prisma.empty;

  const driftCte = Prisma.sql`
    WITH mv AS (
      SELECT to_location AS loc, product_id, batch_key, quantity AS q FROM stock_ledger WHERE to_location IS NOT NULL ${pid}
      UNION ALL
      SELECT from_location, product_id, batch_key, -quantity FROM stock_ledger WHERE from_location IS NOT NULL ${pid}
    ), replay AS (
      SELECT loc, product_id, batch_key, SUM(q)::bigint AS q FROM mv WHERE loc LIKE 'WH:%' OR loc LIKE 'VAN:%' GROUP BY 1, 2, 3
    ), actual AS (
      SELECT CASE WHEN stock_status = 'SALEABLE' THEN 'WH:' || warehouse_id ELSE 'WH:' || warehouse_id || ':' || stock_status END AS loc, product_id, batch_key, SUM(quantity)::bigint AS q
        FROM warehouse_stocks ${whAvailPid} GROUP BY 1, 2, 3
      UNION ALL
      SELECT 'VAN:' || salesman_id, product_id, batch_key, SUM(quantity)::bigint FROM van_stocks ${whAvailPid} GROUP BY 1, 2, 3
    ), joined AS (
      SELECT COALESCE(a.loc, r.loc) AS loc, COALESCE(a.product_id, r.product_id) AS product_id, COALESCE(a.batch_key, r.batch_key) AS batch_key,
             COALESCE(a.q, 0) AS balance, COALESCE(r.q, 0) AS replay
        FROM actual a FULL OUTER JOIN replay r ON r.loc = a.loc AND r.product_id = a.product_id AND r.batch_key = a.batch_key
    )`;

  const [driftRows, driftCount, checked, masterRows, negWh, negVan] = await Promise.all([
    prisma.$queryRaw(Prisma.sql`${driftCte} SELECT loc, product_id, batch_key, balance, replay FROM joined WHERE balance <> replay ORDER BY loc, product_id, batch_key LIMIT ${lim} OFFSET ${off}`),
    prisma.$queryRaw(Prisma.sql`${driftCte} SELECT COUNT(*)::int AS n FROM joined WHERE balance <> replay`),
    prisma.$queryRaw(Prisma.sql`SELECT COUNT(*)::int AS n FROM stock_ledger WHERE (from_location IS NOT NULL OR to_location IS NOT NULL) ${pid}`),
    prisma.$queryRaw(Prisma.sql`
      SELECT p.id AS product_id, p.stock_quantity AS master, COALESCE(w.q, 0)::int AS saleable
        FROM products p LEFT JOIN (SELECT product_id, SUM(quantity) AS q FROM warehouse_stocks WHERE stock_status = 'SALEABLE' GROUP BY 1) w ON w.product_id = p.id
       WHERE p.stock_quantity < COALESCE(w.q, 0) ${productId ? Prisma.sql`AND p.id = ${productId}` : Prisma.empty}
       ORDER BY p.id LIMIT ${lim}`),
    prisma.$queryRaw(Prisma.sql`SELECT warehouse_id, product_id, batch_key, quantity FROM warehouse_stocks WHERE quantity < 0 ${pid} ORDER BY warehouse_id, product_id LIMIT ${lim}`),
    prisma.$queryRaw(Prisma.sql`SELECT salesman_id, product_id, batch_key, quantity FROM van_stocks WHERE quantity < 0 ${pid} ORDER BY salesman_id, product_id LIMIT ${lim}`)
  ]);

  const drift = driftRows.map((r) => ({ location: r.loc, productId: r.product_id, batchKey: r.batch_key, balance: Number(r.balance), ledgerReplay: Number(r.replay), difference: Number(r.balance) - Number(r.replay) }));
  const masterMismatch = masterRows.map((r) => ({ productId: r.product_id, master: r.master, warehouseSaleable: r.saleable, difference: r.master - r.saleable }));
  const negatives = {
    warehouse: negWh.map((r) => ({ warehouseId: r.warehouse_id, productId: r.product_id, batchKey: r.batch_key, quantity: r.quantity })),
    van: negVan.map((r) => ({ salesmanId: r.salesman_id, productId: r.product_id, batchKey: r.batch_key, quantity: r.quantity }))
  };
  const driftTotal = driftCount[0].n;
  return {
    ok: driftTotal === 0 && masterMismatch.length === 0 && negatives.warehouse.length === 0,
    drift, driftTotal, driftLimit: lim, driftOffset: off, masterMismatch, negatives, checkedLedgerEntries: checked[0].n
  };
};

module.exports = {
  MOVEMENT_TYPES,
  STOCK_STATUS,
  StockLedgerError,
  loc,
  parseLocation,
  normalizeBatch,
  createLedgerEntry,
  adjustWarehouseStock,
  reserveWarehouseStock,
  releaseWarehouseReservation,
  adjustProductMaster,
  upsertVanStock,
  applyLocationDelta,
  pickWarehouseStock,
  getVanForSalesman,
  loadVanStock,
  unloadVanStock,
  recordVanSale,
  transferVanStock,
  reverseLedgerEntry,
  reverseOrderSale,
  postAdjustment,
  recordManualMovement,
  createReconciliation,
  vanHasActivity,
  deletePendingReconciliation,
  approveReconciliation,
  rejectReconciliation,
  verifyInventoryIntegrity
};
