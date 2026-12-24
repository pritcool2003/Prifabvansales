const db = require('../database');
const { roundCurrency } = require('./vatService');
const { getDubaiBusinessDayRange } = require('./dubaiTimeService');
const stockLedgerService = require('./stockLedgerService');
const auditService = require('./auditService');
const { Prisma } = require('@prisma/client');

const SETTLEMENT_STATUSES = Object.freeze({
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED'
});

const COLLECTION_BUCKETS = Object.freeze({
  CASH: 'totalCashCollections',
  CARD: 'totalCardCollections',
  CHEQUE: 'totalChequeCollections',
  PDC: 'totalPdcCollections',
  DIGITAL: 'totalDigitalCollections',
  UPI: 'totalDigitalCollections',
  BANK_TRANSFER: 'totalDigitalCollections',
  VOUCHER: 'totalVoucherCollections'
});

class SettlementServiceError extends Error {
  constructor(message, statusCode = 400, code = 'SETTLEMENT_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const currentUserId = (user) => user?.userId;
const isElevated = (user) => ['ADMIN', 'ACCOUNTANT'].includes(user?.role);
const canApprove = (user) => ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'].includes(user?.role);

const toNumber = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toMoney = (value) => roundCurrency(toNumber(value));

const normalizeBusinessDate = (value) => {
  if (value instanceof Date) {
    return new Date(`${value.toISOString().slice(0, 10)}T00:00:00.000Z`);
  }
  const businessDate = value || getDubaiBusinessDayRange().businessDate;
  return new Date(`${String(businessDate).slice(0, 10)}T00:00:00.000Z`);
};

const normalizeDenominations = (denominations = []) => {
  if (!Array.isArray(denominations)) {
    throw new SettlementServiceError('denominations must be an array');
  }

  return denominations.map((item) => {
    const denomination = toMoney(item.denomination);
    const count = Number(item.count);
    if (denomination <= 0 || !Number.isInteger(count) || count < 0) {
      throw new SettlementServiceError('Cash denominations require a positive denomination and non-negative integer count');
    }
    return {
      denomination,
      count,
      amount: toMoney(denomination * count)
    };
  });
};

const calculateDenominationTotal = (denominations = []) => {
  return toMoney(normalizeDenominations(denominations).reduce((sum, item) => sum + item.amount, 0));
};

const normalizeCollectionReferences = (references = []) => {
  if (!Array.isArray(references)) {
    throw new SettlementServiceError('collectionReferences must be an array');
  }

  return references.map((item) => {
    const method = String(item.method || '').trim().toUpperCase();
    const amount = toMoney(item.amount);
    if (!method || amount < 0) {
      throw new SettlementServiceError('Collection references require method and non-negative amount');
    }

    return {
      collectionId: item.collectionId || item.collection_id || null,
      method,
      amount,
      referenceNo: item.referenceNo || item.reference_no || item.refNo || item.ref_no || null,
      collectedAt: item.collectedAt || item.collected_at ? new Date(item.collectedAt || item.collected_at) : null,
      notes: item.notes || null
    };
  });
};

const normalizeExpenseLines = (expenses = []) => {
  if (!Array.isArray(expenses)) {
    throw new SettlementServiceError('expenses must be an array');
  }

  const allowedCategories = new Set(['FUEL', 'PARKING', 'TOLLS', 'MISCELLANEOUS']);
  return expenses.map((item) => {
    const category = String(item.category || '').trim().toUpperCase();
    const amount = toMoney(item.amount);
    if (!allowedCategories.has(category) || amount < 0) {
      throw new SettlementServiceError('Expenses must use FUEL, PARKING, TOLLS, or MISCELLANEOUS with a non-negative amount');
    }

    return {
      category,
      amount,
      receiptUrl: item.receiptUrl || item.receipt_url || null,
      notes: item.notes || null
    };
  });
};

const normalizeInventoryItems = async (items = [], prisma = db.prisma) => {
  if (!Array.isArray(items)) {
    throw new SettlementServiceError('inventoryItems must be an array');
  }

  return Promise.all(items.map(async (item) => {
    const productId = item.productId || item.product_id;
    if (!productId) throw new SettlementServiceError('Inventory item productId is required');

    const batch = stockLedgerService.normalizeBatch({
      batchNumber: item.batchNumber || item.batch_number,
      batchKey: item.batchKey || item.batch_key,
      expiryDate: item.expiryDate || item.expiry_date
    });

    const openingVanStock = Number(item.openingVanStock ?? item.opening_van_stock ?? item.openingStock ?? 0);
    const loaded = Number(item.loaded ?? item.loadedStock ?? item.loaded_stock ?? 0);
    const sold = Number(item.sold ?? item.soldStock ?? item.sold_stock ?? 0);
    const returned = Number(item.returned ?? item.returnedStock ?? item.returned_stock ?? 0);
    const damagedExpired = Number(item.damagedExpired ?? item.damaged_expired ?? item.damagedExpiredStock ?? item.damaged_expired_stock ?? 0);
    const closingCount = Number(item.closingCount ?? item.closing_count ?? item.physicalClosingStock ?? item.physical_closing_stock);

    if (![openingVanStock, loaded, sold, returned, damagedExpired, closingCount].every(Number.isInteger) || closingCount < 0) {
      throw new SettlementServiceError('Inventory quantities must be integers and closing count cannot be negative');
    }

    const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true } });
    if (!product) throw new SettlementServiceError(`Product not found: ${productId}`, 404);

    const expectedClosing = openingVanStock + loaded - sold + returned - damagedExpired;
    return {
      productId,
      batchNumber: batch.batchNumber,
      batchKey: batch.batchKey,
      expiryDate: batch.expiryDate,
      openingVanStock,
      loaded,
      sold,
      returned,
      damagedExpired,
      expectedClosing,
      closingCount,
      variance: closingCount - expectedClosing
    };
  }));
};

const summarizeCollectionRows = (collections = []) => {
  const totals = {
    totalCashCollections: 0,
    totalCardCollections: 0,
    totalChequeCollections: 0,
    totalPdcCollections: 0,
    totalDigitalCollections: 0,
    totalVoucherCollections: 0
  };

  const now = new Date();
  for (const collection of collections) {
    const method = String(collection.method || '').toUpperCase();
    const bucket = method === 'CHEQUE' && collection.collectedAt && new Date(collection.collectedAt) > now
      ? COLLECTION_BUCKETS.PDC
      : COLLECTION_BUCKETS[method];
    if (bucket) totals[bucket] = toMoney(totals[bucket] + Number(collection.amount));
  }

  return totals;
};

const getCollectionSnapshot = async ({ salesmanId, businessDate }, prisma = db.prisma) => {
  const range = getDubaiBusinessDayRange(businessDate);
  const collections = await prisma.collection.findMany({
    where: {
      deletedAt: null,
      collectedAt: { gte: range.startUtc, lt: range.endUtc },
      // receipts the salesman took: against his invoices, or on account (no invoice) recorded under his login
      OR: [{ invoice: { order: { salesmanId } } }, { receivedById: salesmanId }]
    },
    include: { invoice: true, customer: { select: { id: true, name: true } } }
  });

  return {
    collections,
    totals: summarizeCollectionRows(collections)
  };
};

const buildSettlementData = async (input, user, prisma = db.prisma) => {
  const salesmanId = user?.role === 'SALESMAN'
    ? currentUserId(user)
    : (input.salesmanId || input.salesman_id);
  if (!salesmanId) throw new SettlementServiceError('salesmanId is required');

  const businessDate = normalizeBusinessDate(input.businessDate || input.business_date);
  const [snapshot, denominations, references, expenses, inventoryItems] = await Promise.all([
    getCollectionSnapshot({ salesmanId, businessDate }, prisma),
    Promise.resolve(normalizeDenominations(input.denominations || [])),
    Promise.resolve(normalizeCollectionReferences(input.collectionReferences || input.collection_references || [])),
    Promise.resolve(normalizeExpenseLines(input.expenses || [])),
    Promise.resolve([])
  ]);
  const stockCounts = input.inventoryItems || input.inventory_items || [];

  const actualCountedCash = input.actualCountedCash !== undefined || input.actual_counted_cash !== undefined
    ? toMoney(input.actualCountedCash ?? input.actual_counted_cash)
    : toMoney(denominations.reduce((sum, item) => sum + item.amount, 0));

  // Server-authoritative: expected cash and collection totals come from the receipts table, never from the client.
  const collectionTotals = { ...snapshot.totals };
  const expectedCash = collectionTotals.totalCashCollections;
  const totalExpenses = toMoney(expenses.reduce((sum, item) => sum + item.amount, 0));

  return {
    salesmanId,
    vanId: input.vanId || input.van_id || null,
    salesSessionId: input.salesSessionId || input.sales_session_id || null,
    businessDate,
    expectedCash,
    actualCountedCash,
    cashShortageExcess: toMoney(actualCountedCash - expectedCash),
    totalCashCollections: toMoney(collectionTotals.totalCashCollections),
    totalCardCollections: toMoney(collectionTotals.totalCardCollections),
    totalChequeCollections: toMoney(collectionTotals.totalChequeCollections),
    totalPdcCollections: toMoney(collectionTotals.totalPdcCollections),
    totalDigitalCollections: toMoney(collectionTotals.totalDigitalCollections),
    totalVoucherCollections: toMoney(collectionTotals.totalVoucherCollections),
    totalExpenses,
    notes: input.notes || null,
    denominations,
    references,
    expenses,
    inventoryItems,
    stockCounts,
    warehouseId: input.warehouseId || input.warehouse_id || null
  };
};

/**
 * Stock side of the settlement. The client only reports what it physically counted (good, damaged, expired units per
 * product/batch). Opening, loaded, sold, returned, transfers, expected closing and variance are derived from the
 * authoritative ledger by creating a PENDING stock reconciliation linked to the settlement.
 */
const buildStockPart = async (prisma, data, user) => {
  const counts = data.stockCounts || [];
  if (counts.length === 0) {
    if (await stockLedgerService.vanHasActivity(prisma, data.salesmanId)) {
      throw new SettlementServiceError('A physical stock count is required: the van holds stock or has had movement since the last count', 400, 'STOCK_COUNT_REQUIRED');
    }
    return { reconciliationId: null, items: [] };
  }
  const rec = await stockLedgerService.createReconciliation({
    salesmanId: data.salesmanId, vanId: data.vanId, businessDate: data.businessDate, warehouseId: data.warehouseId, notes: 'End-of-day settlement count',
    items: counts.map((c) => ({
      productId: c.productId || c.product_id, batchNumber: c.batchNumber || c.batch_number, batchKey: c.batchKey || c.batch_key, expiryDate: c.expiryDate || c.expiry_date,
      physicalClosingStock: c.closingCount ?? c.closing_count ?? c.physicalClosingStock ?? c.physical_closing_stock,
      damagedCount: c.damagedCount ?? c.damaged_count ?? 0, expiredCount: c.expiredCount ?? c.expired_count ?? 0
    }))
  }, user, prisma);
  return {
    reconciliationId: rec.id,
    items: rec.items.map((i) => ({
      productId: i.productId, batchNumber: i.batchNumber, batchKey: i.batchKey, expiryDate: i.expiryDate,
      openingVanStock: i.openingStock, loaded: i.loadedStock, sold: i.soldStock, returned: i.returnedStock,
      damagedExpired: i.damagedExpiredStock, expectedClosing: i.expectedClosingStock, closingCount: i.physicalClosingStock, variance: i.variance,
      damagedCount: i.damagedCount, expiredCount: i.expiredCount, missingQty: Math.max(-i.variance, 0), excessQty: Math.max(i.variance, 0)
    }))
  };
};

const includeSettlementDetails = Object.freeze({
  salesman: { select: db.safeUserSelect },
  approvedBy: { select: db.safeUserSelect },
  van: true,
  salesSession: true,
  cashDenominations: true,
  collectionReferences: true,
  inventoryItems: { include: { product: { select: { id: true, name: true, itemCode: true, sku: true } } } },
  expenseLines: true
});

const assertEditable = (settlement) => {
  if (!settlement) throw new SettlementServiceError('Settlement not found', 404);
  if (settlement.lockedAt || settlement.status === SETTLEMENT_STATUSES.APPROVED) {
    throw new SettlementServiceError('Approved settlements are locked', 409, 'SETTLEMENT_LOCKED');
  }
};

const assertCanView = (settlement, user) => {
  if (!settlement) throw new SettlementServiceError('Settlement not found', 404);
  if (!canApprove(user) && settlement.salesmanId !== currentUserId(user)) {
    throw new SettlementServiceError('Settlement not found', 404);
  }
};

const createSettlement = async (input, user) => {
  return db.prisma.$transaction(async (prisma) => {
    const data = await buildSettlementData(input, user, prisma);
    const stock = await buildStockPart(prisma, data, user);
    const settlementNo = await db.reserveDocumentNumber('SET', 'MAIN', prisma);

    const created = await prisma.endOfDaySettlement.create({
      data: {
        settlementNo,
        salesmanId: data.salesmanId,
        vanId: data.vanId,
        salesSessionId: data.salesSessionId,
        businessDate: data.businessDate,
        stockReconciliationId: stock.reconciliationId,
        expectedCash: data.expectedCash,
        actualCountedCash: data.actualCountedCash,
        cashShortageExcess: data.cashShortageExcess,
        totalCashCollections: data.totalCashCollections,
        totalCardCollections: data.totalCardCollections,
        totalChequeCollections: data.totalChequeCollections,
        totalPdcCollections: data.totalPdcCollections,
        totalDigitalCollections: data.totalDigitalCollections,
        totalVoucherCollections: data.totalVoucherCollections,
        totalExpenses: data.totalExpenses,
        notes: data.notes,
        cashDenominations: { create: data.denominations },
        collectionReferences: { create: data.references },
        inventoryItems: { create: stock.items },
        expenseLines: { create: data.expenses }
      },
      include: includeSettlementDetails
    });
    await auditService.record({ prisma, actor: user, entity: 'Settlement', entityId: created.id, action: 'SETTLEMENT_CREATED',
      details: { settlementNo, expectedCash: data.expectedCash, actualCountedCash: data.actualCountedCash, stockLines: stock.items.length, stockVariance: stock.items.reduce((a, i) => a + i.variance, 0) } });
    return created;
  }, { maxWait: 15000 }); // P2028: queued behind the SET series row, wait for a connection up to 15 s (timeout: Prisma default 5 s)
};

const updateSettlement = async (id, input, user) => {
  return db.prisma.$transaction(async (prisma) => {
    const existing = await prisma.endOfDaySettlement.findUnique({ where: { id } });
    assertCanView(existing, user);
    assertEditable(existing);

    const data = await buildSettlementData({ ...input, salesmanId: existing.salesmanId }, { ...user, role: 'ADMIN' }, prisma);

    await prisma.settlementCashDenomination.deleteMany({ where: { settlementId: id } });
    await prisma.settlementCollectionReference.deleteMany({ where: { settlementId: id } });
    await prisma.settlementInventoryItem.deleteMany({ where: { settlementId: id } });
    await prisma.settlementExpenseLine.deleteMany({ where: { settlementId: id } });
    if (existing.stockReconciliationId) {
      await prisma.endOfDaySettlement.update({ where: { id }, data: { stockReconciliationId: null } });
      await stockLedgerService.deletePendingReconciliation(existing.stockReconciliationId, user, prisma);
    }
    const stock = await buildStockPart(prisma, { ...data, businessDate: existing.businessDate }, user);

    return prisma.endOfDaySettlement.update({
      where: { id },
      data: {
        stockReconciliationId: stock.reconciliationId,
        vanId: data.vanId || existing.vanId,
        salesSessionId: data.salesSessionId || existing.salesSessionId,
        expectedCash: data.expectedCash,
        actualCountedCash: data.actualCountedCash,
        cashShortageExcess: data.cashShortageExcess,
        totalCashCollections: data.totalCashCollections,
        totalCardCollections: data.totalCardCollections,
        totalChequeCollections: data.totalChequeCollections,
        totalPdcCollections: data.totalPdcCollections,
        totalDigitalCollections: data.totalDigitalCollections,
        totalVoucherCollections: data.totalVoucherCollections,
        totalExpenses: data.totalExpenses,
        notes: data.notes,
        cashDenominations: { create: data.denominations },
        collectionReferences: { create: data.references },
        inventoryItems: { create: stock.items },
        expenseLines: { create: data.expenses }
      },
      include: includeSettlementDetails
    });
  });
};

const submitSettlement = async (id, user) => {
  return db.prisma.$transaction(async (prisma) => {
    const existing = await prisma.endOfDaySettlement.findUnique({ where: { id } });
    assertCanView(existing, user);
    assertEditable(existing);
    if (existing.status !== SETTLEMENT_STATUSES.DRAFT && existing.status !== SETTLEMENT_STATUSES.REJECTED) {
      throw new SettlementServiceError('Only draft or rejected settlements can be submitted');
    }

    const submitted = await prisma.endOfDaySettlement.update({
      where: { id },
      data: {
        status: SETTLEMENT_STATUSES.SUBMITTED,
        submittedAt: new Date()
      },
      include: includeSettlementDetails
    });
    await auditService.record({ prisma, actor: user, entity: 'Settlement', entityId: id, action: 'SETTLEMENT_SUBMITTED', details: { settlementNo: existing.settlementNo } });
    return submitted;
  });
};

const approveSettlement = async (id, user, input = {}) => {
  if (!canApprove(user)) {
    throw new SettlementServiceError('Only a supervisor, accountant or admin can approve settlements', 403);
  }

  return db.prisma.$transaction(async (prisma) => {
    // Serialise approvals: a settlement can only be completed once.
    await prisma.$queryRaw(Prisma.sql`SELECT id FROM end_of_day_settlements WHERE id = ${id} FOR UPDATE`);
    const existing = await prisma.endOfDaySettlement.findUnique({ where: { id } });
    assertEditable(existing);
    if (existing.status !== SETTLEMENT_STATUSES.SUBMITTED) {
      throw new SettlementServiceError('Only submitted settlements can be approved');
    }
    if (existing.salesmanId === currentUserId(user) && user.role !== 'ADMIN') {
      throw new SettlementServiceError('You cannot approve your own settlement', 403, 'SELF_APPROVAL');
    }

    let stockResult = null;
    if (existing.stockReconciliationId) {
      stockResult = await stockLedgerService.approveReconciliation(existing.stockReconciliationId, { skipApprovalPolicy: true, varianceReason: input.varianceReason || input.variance_reason }, user, prisma);
    }

    const now = new Date();
    const approved = await prisma.endOfDaySettlement.update({
      where: { id },
      data: {
        status: SETTLEMENT_STATUSES.APPROVED,
        approvedById: currentUserId(user),
        approvedAt: now,
        lockedAt: now
      },
      include: includeSettlementDetails
    });
    await auditService.record({
      prisma, actor: user, entity: 'Settlement', entityId: id, action: 'SETTLEMENT_APPROVED',
      details: { settlementNo: existing.settlementNo, cashShortageExcess: Number(existing.cashShortageExcess), stockReconciliationId: existing.stockReconciliationId, stockAdjustmentsPosted: Boolean(stockResult), varianceReason: input.varianceReason || null }
    });
    return approved;
  }, { timeout: 30000 });
};

const rejectSettlement = async (id, input = {}, user) => {
  if (!canApprove(user)) {
    throw new SettlementServiceError('Only a supervisor, accountant or admin can reject settlements', 403);
  }

  return db.prisma.$transaction(async (prisma) => {
    const existing = await prisma.endOfDaySettlement.findUnique({ where: { id } });
    assertEditable(existing);
    if (existing.status !== SETTLEMENT_STATUSES.SUBMITTED) {
      throw new SettlementServiceError('Only submitted settlements can be rejected');
    }

    const reason = input.reason || input.notes || 'Rejected by finance';
    const notes = [existing.notes, `Rejection: ${reason}`].filter(Boolean).join('\n');
    const rejected = await prisma.endOfDaySettlement.update({
      where: { id },
      data: {
        status: SETTLEMENT_STATUSES.REJECTED,
        notes
      },
      include: includeSettlementDetails
    });
    await auditService.record({ prisma, actor: user, entity: 'Settlement', entityId: id, action: 'SETTLEMENT_REJECTED', details: { settlementNo: existing.settlementNo, reason } });
    return rejected;
  });
};

const listSettlements = async (query, user) => {
  const where = {};
  if (user?.role === 'SALESMAN') where.salesmanId = currentUserId(user);
  else if (query.salesman_id || query.salesmanId) where.salesmanId = query.salesman_id || query.salesmanId;
  if (query.status) where.status = String(query.status).toUpperCase();
  if (query.business_date || query.businessDate) where.businessDate = normalizeBusinessDate(query.business_date || query.businessDate);

  return db.prisma.endOfDaySettlement.findMany({
    where,
    include: includeSettlementDetails,
    orderBy: { createdAt: 'desc' },
    take: Math.min(Number(query.limit) || 100, 200)
  });
};

const getSettlement = async (id, user) => {
  const settlement = await db.prisma.endOfDaySettlement.findUnique({
    where: { id },
    include: includeSettlementDetails
  });
  assertCanView(settlement, user);
  return settlement;
};

module.exports = {
  SETTLEMENT_STATUSES,
  SettlementServiceError,
  calculateDenominationTotal,
  normalizeDenominations,
  normalizeExpenseLines,
  summarizeCollectionRows,
  buildSettlementData,
  createSettlement,
  updateSettlement,
  submitSettlement,
  approveSettlement,
  rejectSettlement,
  listSettlements,
  getSettlement
};
