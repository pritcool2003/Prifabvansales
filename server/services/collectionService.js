const db = require('../database');
const { Prisma } = require('@prisma/client');
const { roundCurrency } = require('./vatService');
const { assertCollectionCanSync } = require('./syncConflictService');
const integrationService = require('./integrationService');
const auditService = require('./auditService');
const receivables = require('./receivables');

class CollectionServiceError extends Error {
  constructor(message, statusCode = 400, code = 'COLLECTION_ERROR', details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const VALID_METHODS = new Set(['CASH', 'CHEQUE', 'UPI', 'CARD', 'BANK_TRANSFER', 'VOUCHER']);
const currentUserId = (user) => user?.userId;
const asServiceError = (error) =>
  error instanceof receivables.ReceivablesError
    ? new CollectionServiceError(error.message, error.statusCode, error.code, error.details)
    : error;

const normalizeMethod = (method) => String(method || '').trim().toUpperCase().replace(/[\s-]+/g, '_');

/** Lock invoice rows (stable order => no deadlocks) so concurrent receipts serialize per invoice. */
async function lockInvoices(tx, ids) {
  const sorted = [...new Set(ids)].sort();
  if (!sorted.length) return;
  await tx.$queryRaw(Prisma.sql`SELECT id FROM invoices WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`);
}

async function assertCustomerAccessible(tx, customerId, user) {
  const customer = await tx.customer.findFirst({
    where: { id: customerId, deletedAt: null },
    select: { id: true, territoryId: true }
  });
  if (!customer) throw new CollectionServiceError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  if (user?.role === 'SALESMAN') {
    const me = await tx.user.findUnique({ where: { id: currentUserId(user) }, select: { territoryId: true } });
    if (!me?.territoryId || me.territoryId !== customer.territoryId) {
      throw new CollectionServiceError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
    }
  }
  return customer;
}

async function loadEligibleInvoices(tx, { customerId, invoiceIds, user }) {
  const invoices = await tx.invoice.findMany({
    where: {
      id: { in: invoiceIds },
      deletedAt: null,
      order: { customerId, ...(user?.role === 'SALESMAN' ? { salesmanId: currentUserId(user) } : {}) }
    },
    include: receivables.PAID_INCLUDE
  });
  return invoices;
}

/**
 * Core posting routine. MUST be called inside a transaction.
 * Creates one Collection row per allocated invoice plus (optionally) one on-account row,
 * recomputes invoice/order payment status, writes audit + outbox.
 */
async function postReceipt(tx, params, user) {
  const { customerId, method, amount, refNo, collectedAt, clientRequestId, pdcId, allocations, auto, allowOnAccount, auditAction = 'RECEIPT_POSTED' } = params;
  const total = roundCurrency(amount);

  await assertCustomerAccessible(tx, customerId, user);

  const requestedIds = (allocations || []).map((a) => a.invoiceId);
  let invoiceIds = requestedIds;
  if (auto) {
    const open = await tx.invoice.findMany({
      where: { deletedAt: null, status: { in: ['OPEN', 'PARTIALLY_PAID'] }, order: { customerId, ...(user?.role === 'SALESMAN' ? { salesmanId: currentUserId(user) } : {}) } },
      select: { id: true }
    });
    invoiceIds = [...new Set([...requestedIds, ...open.map((i) => i.id)])];
  }

  await lockInvoices(tx, invoiceIds);
  const invoices = (await loadEligibleInvoices(tx, { customerId, invoiceIds, user }))
    .filter((inv) => inv.status !== 'CANCELLED');

  const eligible = invoices.map((inv) => ({ id: inv.id, outstanding: receivables.invoiceOutstanding(inv), createdAt: inv.createdAt }));
  const settled = invoices.filter((inv) => inv.status === 'PAID');
  if (requestedIds.length) {
    for (const id of requestedIds) {
      if (!invoices.find((inv) => inv.id === id)) throw new CollectionServiceError('Invoice not found', 404, 'INVOICE_NOT_FOUND', { invoiceId: id });
    }
  }
  void settled;

  let plan;
  try {
    plan = receivables.planAllocation(total, eligible, { explicit: allocations, auto, allowOnAccount });
  } catch (error) {
    throw asServiceError(error);
  }

  const receiptBase = await db.reserveDocumentNumber('RC', 'MAIN', tx);
  const when = collectedAt ? new Date(collectedAt) : new Date();
  const lines = plan.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: a.amount }));
  if (plan.onAccount > 0) lines.push({ invoiceId: null, amount: plan.onAccount });

  const created = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const row = await tx.collection.create({
      data: {
        customerId,
        invoiceId: line.invoiceId,
        method,
        amount: line.amount,
        refNo: refNo || null,
        receiptNo: i === 0 ? receiptBase : `${receiptBase}-${i + 1}`,
        // only the first line carries the idempotency key; replays of the same request are blocked by it
        clientRequestId: i === 0 ? clientRequestId || null : null,
        pdcId: pdcId || null,
        receivedById: currentUserId(user) || null,
        collectedAt: when
      },
      include: { invoice: true, customer: true }
    });
    created.push(row);
  }

  for (const line of lines) {
    if (line.invoiceId) await receivables.refreshInvoiceStatus(tx, line.invoiceId);
  }

  await auditService.record({
    prisma: tx,
    actor: { userId: currentUserId(user) },
    entity: 'Collection',
    entityId: created[0].id,
    action: auditAction,
    details: {
      receiptNo: receiptBase,
      customerId,
      method,
      amount: total,
      refNo: refNo || null,
      pdcId: pdcId || null,
      allocations: plan.allocations,
      onAccount: plan.onAccount
    }
  });

  for (const row of created) {
    await integrationService.createOutboxEvent({
      eventType: integrationService.OUTBOX_EVENT_TYPES.COLLECTION_POSTED,
      aggregateType: 'Collection',
      aggregateId: row.id,
      payload: {
        collectionId: row.id,
        receiptNo: row.receiptNo,
        customerId: row.customerId,
        customerCode: row.customer?.customerCode,
        invoiceId: row.invoiceId,
        invoiceNo: row.invoice?.invoiceNo,
        method: row.method,
        amount: row.amount,
        refNo: row.refNo,
        collectedAt: row.collectedAt,
        onAccount: !row.invoiceId
      },
      prisma: tx
    });
  }

  return { receiptNo: receiptBase, collections: created, allocations: plan.allocations, onAccount: plan.onAccount };
}

/**
 * Create a customer receipt.
 * Legacy shape  : { customer_id, invoice_id, method, amount }  -> one invoice, amount may not exceed outstanding.
 * Extended shape: { customer_id, method, amount, allocations:[{invoice_id, amount}], auto_allocate, allow_on_account }
 *   - no invoice/allocations/auto_allocate => pure on-account receipt
 * Returns the first Collection row (legacy compatible) plus `receipt` details.
 */
async function createCollection(data, user, options = {}) {
  const customerId = data.customer_id || data.customerId;
  const method = normalizeMethod(data.method);
  const amount = roundCurrency(data.amount);
  const invoiceId = data.invoice_id || data.invoiceId;
  const refNo = data.ref_no || data.refNo;
  const collectedAt = data.collected_at || data.collectedAt;

  if (!customerId || !method || !(amount > 0)) {
    throw new CollectionServiceError('Missing required fields or invalid amount', 400, 'INVALID_COLLECTION');
  }
  if (!VALID_METHODS.has(method)) {
    throw new CollectionServiceError(`Unsupported payment method ${method}`, 400, 'INVALID_METHOD');
  }
  if (method === 'CHEQUE' && collectedAt && new Date(collectedAt).getTime() > Date.now() + 24 * 3600 * 1000) {
    throw new CollectionServiceError('Post-dated cheques must be registered via /api/pdcs', 400, 'PDC_REQUIRED');
  }
  // Competitor coverage (2026-12-24, WINIT "vouchers"): a voucher is only traceable by its number, so it is required.
  if (method === 'VOUCHER' && !String(refNo || '').trim()) {
    throw new CollectionServiceError('Enter the voucher number', 400, 'VOUCHER_REFERENCE_REQUIRED');
  }
  // NOTE: cheque no. / transfer ref is not enforced yet because the mobile app does not capture it
  // for these methods; enforce once the mobile UI collects it (see DEVELOPMENT_ROADMAP T1-5).

  let allocations = (data.allocations || []).map((a) => ({ invoiceId: a.invoice_id || a.invoiceId, amount: a.amount }));
  const auto = data.auto_allocate === true || data.autoAllocate === true;
  let allowOnAccount = data.allow_on_account === true || data.allowOnAccount === true;
  const legacySingle = Boolean(invoiceId) && allocations.length === 0 && !auto;
  if (legacySingle) {
    allocations = [{ invoiceId, amount }];
    allowOnAccount = false; // legacy contract: cannot exceed the invoice
  }
  if (!legacySingle && allocations.length === 0 && !auto) allowOnAccount = true; // pure on-account receipt

  if (legacySingle) await assertCollectionCanSync({ ...data, invoice_id: invoiceId, amount }, user);

  const result = await db.prisma.$transaction(
    (tx) => postReceipt(tx, { customerId, method, amount, refNo, collectedAt, clientRequestId: options.clientRequestId, allocations, auto, allowOnAccount }, user),
    { isolationLevel: 'ReadCommitted', timeout: 20000, maxWait: 15000 } // P2028: queued behind the RC series row, wait for a connection up to 15 s
  );

  const first = result.collections[0];
  const outstandingBalance = first.invoiceId
    ? receivables.invoiceOutstanding(await db.prisma.invoice.findUnique({ where: { id: first.invoiceId }, include: receivables.PAID_INCLUDE }))
    : undefined;
  return {
    ...first,
    outstandingBalance,
    receipt: { receiptNo: result.receiptNo, allocations: result.allocations, onAccount: result.onAccount, lines: result.collections.length }
  };
}

/** Apply (part of) an on-account receipt to invoices and/or approved debit notes. */
async function applyOnAccount(collectionId, data, user) {
  const raw = data.allocations || [];
  const invoiceReq = raw.filter((a) => !(a.debit_note_id || a.debitNoteId)).map((a) => ({ invoiceId: a.invoice_id || a.invoiceId, amount: a.amount }));
  const debitReq = raw.filter((a) => a.debit_note_id || a.debitNoteId).map((a) => ({ debitNoteId: a.debit_note_id || a.debitNoteId, amount: roundCurrency(a.amount) }));
  if (!raw.length) throw new CollectionServiceError('allocations are required', 400, 'INVALID_ALLOCATION');

  return db.prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM collections WHERE id = ${collectionId} FOR UPDATE`);
    const collection = await tx.collection.findFirst({
      where: { id: collectionId, deletedAt: null, invoiceId: null },
      include: { allocations: { where: { reversedAt: null } } }
    });
    if (!collection) throw new CollectionServiceError('On-account receipt not found', 404, 'COLLECTION_NOT_FOUND');
    if (collection.pdcId) {
      const pdc = await tx.pDC.findUnique({ where: { id: collection.pdcId }, select: { status: true } });
      if (pdc?.status !== 'REALIZED') throw new CollectionServiceError('PDC is not realized', 409, 'PDC_NOT_REALIZED');
    }
    await assertCustomerAccessible(tx, collection.customerId, user);

    const remainingFils = receivables.toFils(collection.amount) - collection.allocations.reduce((s, a) => s + receivables.toFils(a.amount), 0);
    const requestedFils = invoiceReq.reduce((s, a) => s + receivables.toFils(a.amount), 0) + debitReq.reduce((s, a) => s + receivables.toFils(a.amount), 0);
    if (requestedFils > remainingFils) {
      throw new CollectionServiceError(`Exceeds unapplied balance AED ${receivables.fromFils(remainingFils).toFixed(2)}`, 409, 'EXCEEDS_UNAPPLIED', { unapplied: receivables.fromFils(remainingFils) });
    }

    const appliedLines = [];
    if (invoiceReq.length) {
      await lockInvoices(tx, invoiceReq.map((a) => a.invoiceId));
      const invoices = (await loadEligibleInvoices(tx, { customerId: collection.customerId, invoiceIds: invoiceReq.map((a) => a.invoiceId), user }))
        .filter((inv) => inv.status !== 'CANCELLED');
      let plan;
      try {
        plan = receivables.planAllocation(
          receivables.fromFils(invoiceReq.reduce((s, a) => s + receivables.toFils(a.amount), 0)),
          invoices.map((inv) => ({ id: inv.id, outstanding: receivables.invoiceOutstanding(inv), createdAt: inv.createdAt })),
          { explicit: invoiceReq, allowOnAccount: false }
        );
      } catch (error) {
        throw asServiceError(error);
      }
      for (const a of plan.allocations) {
        await tx.collectionAllocation.create({ data: { collectionId, invoiceId: a.invoiceId, amount: a.amount, appliedById: currentUserId(user) || null } });
        await receivables.refreshInvoiceStatus(tx, a.invoiceId);
        appliedLines.push({ invoiceId: a.invoiceId, amount: a.amount });
      }
    }
    for (const d of debitReq) {
      if (!(d.amount > 0)) throw new CollectionServiceError('Allocation amount must be greater than zero', 400, 'INVALID_ALLOCATION');
      await tx.$queryRaw(Prisma.sql`SELECT id FROM debit_notes WHERE id = ${d.debitNoteId} FOR UPDATE`);
      const note = await tx.debitNote.findUnique({ where: { id: d.debitNoteId }, include: { allocations: { where: { reversedAt: null } } } });
      if (!note || note.customerId !== collection.customerId) throw new CollectionServiceError('Debit note not found', 404, 'DEBIT_NOTE_NOT_FOUND');
      if (note.status !== 'Approved') throw new CollectionServiceError(`Debit note is ${note.status}`, 409, 'INVALID_STATE');
      const outstanding = receivables.toFils(note.totalIncVat) - note.allocations.reduce((s, a) => s + receivables.toFils(a.amount), 0);
      if (receivables.toFils(d.amount) > outstanding) throw new CollectionServiceError(`Exceeds the debit note balance of AED ${receivables.fromFils(outstanding).toFixed(2)}`, 409, 'EXCEEDS_DEBIT_NOTE_BALANCE');
      await tx.collectionAllocation.create({ data: { collectionId, debitNoteId: d.debitNoteId, amount: d.amount, appliedById: currentUserId(user) || null } });
      appliedLines.push({ debitNoteId: d.debitNoteId, amount: d.amount });
    }
    await auditService.record({
      prisma: tx, actor: { userId: currentUserId(user) }, entity: 'Collection', entityId: collectionId,
      action: 'ON_ACCOUNT_APPLIED', details: { allocations: appliedLines, receiptNo: collection.receiptNo }
    });
    return { collectionId, applied: appliedLines, unappliedAfter: receivables.fromFils(remainingFils - requestedFils) };
  }, { timeout: 20000 });
}

/**
 * Reverse (void) collection lines, inside a caller-provided transaction.
 * Refuses lines already included in an end-of-day settlement.
 */
async function reverseCollectionsInTx(tx, collectionIds, reason, user, auditAction = 'COLLECTION_REVERSED') {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM collections WHERE id IN (${Prisma.join(collectionIds)}) ORDER BY id FOR UPDATE`);
  const rows = await tx.collection.findMany({
    where: { id: { in: collectionIds }, deletedAt: null },
    include: { settlementReferences: { select: { id: true } }, allocations: { where: { reversedAt: null } } }
  });
  if (rows.some((r) => r.settlementReferences.length)) {
    throw new CollectionServiceError('Collection is part of a settled end-of-day session and cannot be reversed here', 409, 'COLLECTION_SETTLED');
  }
  const invoiceIds = new Set();
  for (const row of rows) {
    if (row.invoiceId) invoiceIds.add(row.invoiceId);
    const touched = row.allocations.map((a) => a.invoiceId);
    touched.forEach((id) => invoiceIds.add(id));
    await lockInvoices(tx, [...invoiceIds]);
    await tx.collectionAllocation.updateMany({ where: { collectionId: row.id, reversedAt: null }, data: { reversedAt: new Date() } });
    await tx.collection.update({ where: { id: row.id }, data: { deletedAt: new Date() } });
    await auditService.record({
      prisma: tx, actor: { userId: currentUserId(user) }, entity: 'Collection', entityId: row.id, action: auditAction,
      details: { reason, receiptNo: row.receiptNo, amount: Number(row.amount), invoiceId: row.invoiceId, pdcId: row.pdcId }
    });
  }
  for (const id of invoiceIds) await receivables.refreshInvoiceStatus(tx, id);
  return rows.length;
}

async function reverseCollection(collectionId, reason, user) {
  if (!reason || !String(reason).trim()) throw new CollectionServiceError('A reason is required', 400, 'REASON_REQUIRED');
  return db.prisma.$transaction(async (tx) => {
    const row = await tx.collection.findFirst({ where: { id: collectionId, deletedAt: null } });
    if (!row) throw new CollectionServiceError('Collection not found', 404, 'COLLECTION_NOT_FOUND');
    if (row.pdcId) throw new CollectionServiceError('Receipt belongs to a PDC; bounce the PDC instead', 409, 'PDC_LINKED');
    const count = await reverseCollectionsInTx(tx, [collectionId], String(reason).trim(), user);
    return { reversed: count };
  }, { timeout: 20000 });
}

module.exports = {
  CollectionServiceError,
  createCollection,
  applyOnAccount,
  reverseCollection,
  reverseCollectionsInTx,
  postReceipt,
  lockInvoices,
  normalizeMethod
};
