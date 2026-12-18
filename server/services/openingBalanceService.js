const db = require('../database');
const { Prisma } = require('@prisma/client');
const ledger = require('./stockLedgerService');
const auditService = require('./auditService');
const { nextNumber } = require('./inventoryService');
const { roundCurrency } = require('./vatService');

const { loc, STOCK_STATUS, MOVEMENT_TYPES, StockLedgerError } = ledger;

class OpeningError extends StockLedgerError {}
const fail = (m, status = 400, code = 'OPENING_ERROR', details) => new OpeningError(m, status, code, details);
const uid = (user) => user?.userId;
const lock = (tx, id) => tx.$queryRaw(Prisma.sql`SELECT id FROM opening_balances WHERE id = ${id} FOR UPDATE`);

const CSV_COLUMNS = ['item_code', 'quantity', 'batch_number', 'expiry_date', 'unit_cost', 'stock_status'];

/** Import template for distributors' existing inventory (one row per product / batch / status). */
const csvTemplate = () => [
  CSV_COLUMNS.join(','),
  'SAMPLE-ITEM-001,120,BATCH-2026-11,2027-06-30,4.50,SALEABLE',
  'SAMPLE-ITEM-001,6,BATCH-2026-11,2027-06-30,4.50,DAMAGED',
  'SAMPLE-ITEM-002,48,,,12.00,SALEABLE'
].join('\n') + '\n';

const parseCsv = (text) => {
  const rows = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!rows.length) throw fail('The file is empty', 400, 'EMPTY_IMPORT');
  const header = rows[0].split(',').map((h) => h.trim().toLowerCase());
  for (const required of ['item_code', 'quantity']) if (!header.includes(required)) throw fail(`Missing column ${required}`, 400, 'BAD_TEMPLATE', { expected: CSV_COLUMNS });
  return rows.slice(1).map((line, i) => {
    const cells = line.split(',').map((c) => c.trim());
    const row = Object.fromEntries(header.map((h, idx) => [h, cells[idx] || '']));
    return { ...row, __line: i + 2 };
  });
};

async function resolveLines(tx, rows) {
  const lines = [];
  const errors = [];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (const row of rows) {
    const where = row.productId ? { id: row.productId } : { OR: [{ itemCode: row.item_code || row.itemCode }, { sku: row.item_code || row.itemCode }, { barcode: row.item_code || row.itemCode }] };
    const product = await tx.product.findFirst({ where: { deletedAt: null, ...where }, select: { id: true, cost: true } });
    const label = row.__line ? `line ${row.__line}` : (row.item_code || row.itemCode || row.productId);
    if (!product) { errors.push({ line: label, error: 'Unknown product' }); continue; }
    const quantity = Number(row.quantity);
    const status = String(row.stock_status || row.stockStatus || 'SALEABLE').toUpperCase();
    if (!Number.isInteger(quantity) || quantity < 0) { errors.push({ line: label, error: 'Quantity must be a non-negative integer' }); continue; }
    if (!Object.values(STOCK_STATUS).includes(status)) { errors.push({ line: label, error: `Unknown stock status ${status}` }); continue; }
    const expiry = row.expiry_date || row.expiryDate;
    const batch = ledger.normalizeBatch({ batchNumber: row.batch_number || row.batchNumber, expiryDate: expiry || undefined });
    if (expiry && Number.isNaN(batch.expiryDate.getTime())) { errors.push({ line: label, error: 'Invalid expiry date' }); continue; }
    if (status === STOCK_STATUS.SALEABLE && batch.expiryDate && batch.expiryDate < today) { errors.push({ line: label, error: 'Expired stock must be loaded with status EXPIRED' }); continue; }
    const costRaw = row.unit_cost ?? row.unitCost;
    const unitCost = costRaw !== undefined && costRaw !== '' ? roundCurrency(costRaw) : (product.cost != null ? Number(product.cost) : null);
    lines.push({ productId: product.id, quantity, stockStatus: status, batchNumber: batch.batchNumber, batchKey: batch.batchKey, expiryDate: batch.expiryDate, unitCost });
  }
  if (errors.length) throw fail(`${errors.length} line(s) failed validation`, 400, 'IMPORT_INVALID', { errors });
  const seen = new Set();
  for (const l of lines) {
    const k = `${l.productId}|${l.batchKey}|${l.stockStatus}`;
    if (seen.has(k)) throw fail(`Duplicate line for product/batch/status (${k})`, 400, 'DUPLICATE_LINE');
    seen.add(k);
  }
  return lines;
}

const total = (lines) => roundCurrency(lines.reduce((s, l) => s + l.quantity * Number(l.unitCost || 0), 0));

async function create(data, user) {
  const kind = String(data.kind || '').toUpperCase();
  if (!['WAREHOUSE', 'VAN'].includes(kind)) throw fail('kind must be WAREHOUSE or VAN', 400, 'INVALID_KIND');
  const mode = String(data.mode || 'NEW_ONLY').toUpperCase();
  if (!['NEW_ONLY', 'ALIGN'].includes(mode)) throw fail('mode must be NEW_ONLY or ALIGN', 400, 'INVALID_MODE');
  const rows = data.csv ? parseCsv(data.csv) : (data.lines || []);
  if (!rows.length) throw fail('At least one line is required', 400, 'ITEMS_REQUIRED');
  if (!String(data.reference || '').trim()) throw fail('A reference (stock-take sheet / ERP export number) is required', 400, 'REFERENCE_REQUIRED');

  return db.prisma.$transaction(async (tx) => {
    if (kind === 'WAREHOUSE') {
      const wh = data.warehouseId ? await tx.warehouse.findUnique({ where: { id: data.warehouseId }, select: { id: true } }) : null;
      if (!wh) throw fail('Warehouse not found', 404, 'WAREHOUSE_NOT_FOUND');
    } else {
      const sm = data.salesmanId ? await tx.user.findUnique({ where: { id: data.salesmanId }, select: { id: true, role: true } }) : null;
      if (!sm) throw fail('Salesman not found', 404, 'SALESMAN_NOT_FOUND');
    }
    const lines = await resolveLines(tx, rows);
    const number = await nextNumber(tx, 'OB', 'OB-');
    const doc = await tx.openingBalance.create({
      data: {
        number, kind, mode, warehouseId: kind === 'WAREHOUSE' ? data.warehouseId : null, salesmanId: kind === 'VAN' ? data.salesmanId : null,
        asOfDate: data.asOfDate ? new Date(data.asOfDate) : new Date(), reference: String(data.reference).trim(), notes: data.notes || null,
        totalValue: total(lines), createdById: uid(user), lines: { create: lines }
      },
      include: { lines: true }
    });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'OpeningBalance', entityId: doc.id, action: 'OPENING_BALANCE_CREATED', details: { number, kind, mode, reference: doc.reference, lines: lines.length, totalValue: Number(doc.totalValue) } });
    return doc;
  });
}

async function submit(id, user) {
  return db.prisma.$transaction(async (tx) => {
    await lock(tx, id);
    const doc = await tx.openingBalance.findUnique({ where: { id } });
    if (!doc) throw fail('Opening balance not found', 404, 'NOT_FOUND');
    if (!['DRAFT', 'REJECTED'].includes(doc.status)) throw fail(`Opening balance is ${doc.status}`, 409, 'INVALID_STATE');
    const updated = await tx.openingBalance.update({ where: { id }, data: { status: 'SUBMITTED', submittedAt: new Date(), rejectionReason: null }, include: { lines: true } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'OpeningBalance', entityId: id, action: 'OPENING_BALANCE_SUBMITTED', details: { number: doc.number } });
    return updated;
  });
}

async function reject(id, reason, user) {
  if (!String(reason || '').trim()) throw fail('A rejection reason is required', 400, 'REASON_REQUIRED');
  return db.prisma.$transaction(async (tx) => {
    await lock(tx, id);
    const doc = await tx.openingBalance.findUnique({ where: { id } });
    if (!doc) throw fail('Opening balance not found', 404, 'NOT_FOUND');
    if (doc.status !== 'SUBMITTED') throw fail(`Opening balance is ${doc.status}`, 409, 'INVALID_STATE');
    const updated = await tx.openingBalance.update({ where: { id }, data: { status: 'REJECTED', rejectionReason: reason }, include: { lines: true } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'OpeningBalance', entityId: id, action: 'OPENING_BALANCE_REJECTED', details: { number: doc.number, reason } });
    return updated;
  });
}

/**
 * Approval posts the document to the ledger. Each line becomes an identifiable OPENING_BALANCE movement
 * (key OPENING:<doc>:<line>), so approving twice - or re-sending the same document - cannot post twice.
 *  NEW_ONLY: refuses lines whose location/product/batch already holds stock (an opening balance is a starting point).
 *  ALIGN:    posts the difference so stock matches the document; for legacy stock that pre-dates the ledger.
 */
async function approve(id, user) {
  return db.prisma.$transaction(async (tx) => {
    await lock(tx, id);
    const doc = await tx.openingBalance.findUnique({ where: { id }, include: { lines: true } });
    if (!doc) throw fail('Opening balance not found', 404, 'NOT_FOUND');
    if (doc.status === 'APPROVED') throw fail('Opening balance has already been posted', 409, 'ALREADY_POSTED');
    if (doc.status !== 'SUBMITTED') throw fail(`Opening balance is ${doc.status}; submit it first`, 409, 'INVALID_STATE');
    if (doc.createdById && doc.createdById === uid(user) && user.role !== 'ADMIN') throw fail('Maker-checker: you cannot approve your own opening balance', 403, 'SELF_APPROVAL');
    if (doc.mode === 'ALIGN' && user.role !== 'ADMIN') throw fail('Only an admin can post an ALIGN opening balance', 403, 'ADMIN_REQUIRED');

    // M4.3F: serialise approvals per TARGET (warehouse or van). The document row lock above only protects this document: two
    // different documents for the same warehouse/product both read "no stock yet" and both posted (stock 5 + 9 = 14, two ledger
    // entries) although NEW_ONLY means "a starting point". A transaction-level advisory lock makes the second approval wait for the
    // first to commit, read the real stock, and be refused with OPENING_EXISTS. Released automatically at commit/rollback.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${doc.kind === 'WAREHOUSE' ? `opening:W:${doc.warehouseId}` : `opening:V:${doc.salesmanId}`}))`;

    const vanId = doc.kind === 'VAN' ? (await ledger.getVanForSalesman(doc.salesmanId, tx))?.id || null : null;
    let posted = 0;
    for (const line of doc.lines) {
      const batch = { batchKey: line.batchKey, batchNumber: line.batchNumber, expiryDate: line.expiryDate };
      const target = doc.kind === 'WAREHOUSE' ? loc.wh(doc.warehouseId, line.stockStatus) : loc.van(doc.salesmanId);
      const current = doc.kind === 'WAREHOUSE'
        ? (await tx.warehouseStock.findFirst({ where: { warehouseId: doc.warehouseId, productId: line.productId, batchKey: line.batchKey, stockStatus: line.stockStatus } }))?.quantity || 0
        : (await tx.vanStock.findUnique({ where: { salesmanId_productId_batchKey: { salesmanId: doc.salesmanId, productId: line.productId, batchKey: line.batchKey } } }))?.quantity || 0;

      let delta = line.quantity;
      if (doc.mode === 'NEW_ONLY') {
        if (current !== 0) throw fail(`Stock already exists for product ${line.productId} (batch ${line.batchKey}); use mode ALIGN to reconcile existing stock`, 409, 'OPENING_EXISTS', { productId: line.productId, batchKey: line.batchKey, current });
      } else {
        delta = line.quantity - current;
      }
      if (delta === 0) continue;

      await ledger.applyLocationDelta(tx, target, { productId: line.productId, delta, vanId, ...batch });
      await ledger.createLedgerEntry(tx, {
        movementType: MOVEMENT_TYPES.OPENING_BALANCE, productId: line.productId, quantity: Math.abs(delta), ...batch,
        sourceType: delta > 0 ? 'OPENING' : (doc.kind === 'WAREHOUSE' ? 'WAREHOUSE' : 'VAN'), destinationType: delta > 0 ? (doc.kind === 'WAREHOUSE' ? 'WAREHOUSE' : 'VAN') : 'ADJUSTMENT',
        fromLocation: delta > 0 ? 'OPENING' : target, toLocation: delta > 0 ? target : loc.ADJUSTMENT,
        salesmanId: doc.salesmanId, vanId, referenceType: 'OPENING_BALANCE', referenceId: doc.id, createdById: uid(user),
        notes: `Opening balance ${doc.number} (${doc.reference})`, metadata: { mode: doc.mode, unitCost: line.unitCost != null ? Number(line.unitCost) : null, countedQty: line.quantity, previousQty: current },
        idempotencyKey: `OPENING:${doc.id}:${line.id}`
      });
      posted += 1;
    }
    const updated = await tx.openingBalance.update({ where: { id }, data: { status: 'APPROVED', approvedById: uid(user), approvedAt: new Date() }, include: { lines: true } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'OpeningBalance', entityId: id, action: 'OPENING_BALANCE_POSTED', details: { number: doc.number, mode: doc.mode, linesPosted: posted, totalValue: Number(doc.totalValue), reference: doc.reference } });
    return updated;
  }, { timeout: 60000 });
}

async function list(query) {
  return db.prisma.openingBalance.findMany({ where: query.status ? { status: String(query.status).toUpperCase() } : {}, include: { lines: true }, orderBy: { createdAt: 'desc' }, take: 200 });
}

module.exports = { OpeningError, CSV_COLUMNS, csvTemplate, parseCsv, create, submit, reject, approve, list };
