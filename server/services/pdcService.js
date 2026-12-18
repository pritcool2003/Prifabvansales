const db = require('../database');
const { Prisma } = require('@prisma/client');
const { roundCurrency } = require('./vatService');
const auditService = require('./auditService');
const integrationService = require('./integrationService');
const receivables = require('./receivables');
const collectionService = require('./collectionService');
const noteLifecycle = require('./noteLifecycleService');

/**
 * Post-dated cheque lifecycle
 *
 *   PENDING (in hand) --deposit--> DEPOSITED --realize--> REALIZED
 *        |                             |                      |
 *        +--cancel--> CANCELLED        +--bounce--> BOUNCED   +--bounce (reversal)--> BOUNCED
 *   PENDING --bounce--> BOUNCED (returned unpaid before deposit)
 *
 * Money only reaches invoices on REALIZED (as Collection rows linked via pdc_id).
 * Until then the cheque is a memo item and does not reduce the customer's outstanding.
 */

class PdcServiceError extends Error {
  constructor(message, statusCode = 400, code = 'PDC_ERROR', details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const TRANSITIONS = Object.freeze({
  deposit: { from: ['PENDING'], to: 'DEPOSITED' },
  realize: { from: ['DEPOSITED'], to: 'REALIZED' },
  bounce: { from: ['PENDING', 'DEPOSITED', 'REALIZED'], to: 'BOUNCED' },
  cancel: { from: ['PENDING'], to: 'CANCELLED' }
});

const uid = (user) => user?.userId;
const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d; };

async function lockPdc(tx, id) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM pdcs WHERE id = ${id} FOR UPDATE`);
  const pdc = await tx.pDC.findUnique({ where: { id } });
  if (!pdc) throw new PdcServiceError('PDC not found', 404, 'PDC_NOT_FOUND');
  return pdc;
}

function assertTransition(pdc, action) {
  const rule = TRANSITIONS[action];
  if (!rule.from.includes(pdc.status)) {
    throw new PdcServiceError(`Cannot ${action} a PDC in status ${pdc.status}`, 409, 'INVALID_PDC_TRANSITION', { status: pdc.status, allowed: rule.from });
  }
  return rule.to;
}

async function emit(tx, pdc, status, extra = {}) {
  await integrationService.createOutboxEvent({
    eventType: integrationService.OUTBOX_EVENT_TYPES.PDC_STATUS_CHANGED,
    aggregateType: 'PDC',
    aggregateId: pdc.id,
    idempotencyKey: `PDC_STATUS_CHANGED:${pdc.id}:${status}`,
    payload: { pdcId: pdc.id, receiptNo: pdc.receiptNo, customerId: pdc.customerId, chequeNo: pdc.chequeNo, amount: pdc.amount, status, ...extra },
    prisma: tx
  });
}

async function receive(data, user, options = {}) {
  const customerId = data.customer_id || data.customerId;
  const chequeNo = String(data.cheque_no || data.chequeNo || '').trim();
  const bankName = String(data.bank_name || data.bankName || '').trim();
  const amount = roundCurrency(data.amount);
  const dueDate = data.due_date || data.dueDate ? new Date(data.due_date || data.dueDate) : null;
  if (!customerId || !chequeNo || !bankName || !(amount > 0) || !dueDate || Number.isNaN(dueDate.getTime())) {
    throw new PdcServiceError('customer_id, cheque_no, bank_name, amount and due_date are required', 400, 'INVALID_PDC');
  }
  const plan = (data.allocations || []).map((a) => ({ invoiceId: a.invoice_id || a.invoiceId, amount: roundCurrency(a.amount) }));
  const planFils = plan.reduce((s, a) => s + receivables.toFils(a.amount), 0);
  if (plan.some((a) => !a.invoiceId || !(a.amount > 0))) throw new PdcServiceError('Invalid allocation plan', 400, 'INVALID_ALLOCATION');
  if (planFils > receivables.toFils(amount)) throw new PdcServiceError('Allocation plan exceeds cheque amount', 400, 'ALLOCATION_EXCEEDS_RECEIPT');

  return db.prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findFirst({ where: { id: customerId, deletedAt: null }, select: { id: true, territoryId: true } });
    if (!customer) throw new PdcServiceError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
    if (user?.role === 'SALESMAN') {
      const me = await tx.user.findUnique({ where: { id: uid(user) }, select: { territoryId: true } });
      if (!me?.territoryId || me.territoryId !== customer.territoryId) throw new PdcServiceError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
    }
    if (plan.length) {
      const found = await tx.invoice.count({ where: { id: { in: plan.map((p) => p.invoiceId) }, deletedAt: null, order: { customerId } } });
      if (found !== new Set(plan.map((p) => p.invoiceId)).size) throw new PdcServiceError('Allocation plan references an invoice that is not this customer\'s', 404, 'INVOICE_NOT_FOUND');
    }
    const duplicate = await tx.pDC.findFirst({
      where: { customerId, chequeNo, bankName, status: { notIn: ['CANCELLED', 'BOUNCED'] } }, select: { id: true }
    });
    if (duplicate) throw new PdcServiceError('This cheque is already registered', 409, 'DUPLICATE_CHEQUE', { pdcId: duplicate.id });

    const receiptNo = await db.reserveDocumentNumber('RC', 'MAIN', tx);
    const pdc = await tx.pDC.create({
      data: {
        customerId, chequeNo, bankName, amount, dueDate,
        receiptNo, clientRequestId: options.clientRequestId || null,
        imageUrl: data.image_url || data.imageUrl || null,
        allocationPlan: plan.length ? plan : undefined,
        receivedById: uid(user) || null,
        status: 'PENDING'
      }
    });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'PDC', entityId: pdc.id, action: 'PDC_RECEIVED',
      details: { receiptNo, chequeNo, bankName, amount, dueDate, plan } });
    await emit(tx, pdc, 'PENDING');
    return pdc;
  }, { timeout: 20000, maxWait: 15000 }); // P2028: queued behind the RC series row, wait for a connection up to 15 s
}

async function deposit(id, data, user) {
  return db.prisma.$transaction(async (tx) => {
    const pdc = await lockPdc(tx, id);
    const to = assertTransition(pdc, 'deposit');
    if (new Date(pdc.dueDate) > endOfToday()) {
      throw new PdcServiceError('Cheque cannot be deposited before its due date', 409, 'PDC_NOT_DUE', { dueDate: pdc.dueDate });
    }
    const updated = await tx.pDC.update({
      where: { id },
      data: { status: to, depositedAt: data?.deposited_at ? new Date(data.deposited_at) : new Date(), depositRef: data?.deposit_ref || null }
    });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'PDC', entityId: id, action: 'PDC_DEPOSITED', details: { depositRef: updated.depositRef } });
    await emit(tx, updated, to);
    return updated;
  }, { timeout: 20000 });
}

async function realize(id, user) {
  return db.prisma.$transaction(async (tx) => {
    const pdc = await lockPdc(tx, id);
    const to = assertTransition(pdc, 'realize');

    // Apply the planned allocations, clipped to what is still outstanding; the rest goes on account.
    const plan = Array.isArray(pdc.allocationPlan) ? pdc.allocationPlan : [];
    await collectionService.lockInvoices(tx, plan.map((p) => p.invoiceId));
    const invoices = plan.length
      ? await tx.invoice.findMany({ where: { id: { in: plan.map((p) => p.invoiceId) }, deletedAt: null }, include: receivables.PAID_INCLUDE })
      : [];
    const clipped = [];
    for (const p of plan) {
      const inv = invoices.find((i) => i.id === p.invoiceId);
      if (!inv || inv.status === 'CANCELLED') continue;
      const take = Math.min(receivables.toFils(p.amount), receivables.toFils(receivables.invoiceOutstanding(inv)));
      if (take > 0) clipped.push({ invoiceId: p.invoiceId, amount: receivables.fromFils(take) });
    }

    const posted = await collectionService.postReceipt(tx, {
      customerId: pdc.customerId,
      method: 'CHEQUE',
      amount: Number(pdc.amount),
      refNo: pdc.chequeNo,
      collectedAt: new Date(),
      pdcId: pdc.id,
      allocations: clipped,
      auto: false,
      allowOnAccount: true,
      auditAction: 'PDC_RECEIPT_POSTED'
    }, user);

    const updated = await tx.pDC.update({ where: { id }, data: { status: to, realizedAt: new Date() } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'PDC', entityId: id, action: 'PDC_REALIZED',
      details: { receiptNo: posted.receiptNo, allocations: posted.allocations, onAccount: posted.onAccount } });
    await emit(tx, updated, to, { allocations: posted.allocations, onAccount: posted.onAccount });
    return { pdc: updated, receipt: { receiptNo: posted.receiptNo, allocations: posted.allocations, onAccount: posted.onAccount } };
  }, { timeout: 30000, maxWait: 15000 }); // P2028: queued behind the RC series row (postReceipt), wait for a connection up to 15 s
}

async function bounce(id, data, user) {
  const reason = String(data?.reason || '').trim();
  if (!reason) throw new PdcServiceError('A bounce reason is required', 400, 'REASON_REQUIRED');
  const charges = data?.charges !== undefined && data?.charges !== null && data?.charges !== '' ? roundCurrency(data.charges) : null;
  if (charges !== null && charges < 0) throw new PdcServiceError('Charges cannot be negative', 400, 'INVALID_CHARGES');

  return db.prisma.$transaction(async (tx) => {
    const pdc = await lockPdc(tx, id);
    const to = assertTransition(pdc, 'bounce');
    let reversedLines = 0;
    if (pdc.status === 'REALIZED') {
      const lines = await tx.collection.findMany({ where: { pdcId: id, deletedAt: null }, select: { id: true } });
      if (lines.length) reversedLines = await collectionService.reverseCollectionsInTx(tx, lines.map((l) => l.id), `PDC bounced: ${reason}`, user, 'PDC_RECEIPT_REVERSED');
    }
    const debitNote = charges && charges > 0 ? await noteLifecycle.createBounceChargeNote(tx, { pdc, charges, user }) : null;
    const updated = await tx.pDC.update({ where: { id }, data: { status: to, bouncedAt: new Date(), bounceReason: reason, bounceCharges: charges, bounceDebitNoteId: debitNote?.id || null } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'PDC', entityId: id, action: 'PDC_BOUNCED',
      details: { fromStatus: pdc.status, reason, charges, reversedLines, debitNote: debitNote?.number || null } });
    await emit(tx, updated, to, { reason, charges, reversedLines });
    return { pdc: updated, reversedLines };
  }, { timeout: 30000 });
}

async function cancel(id, data, user) {
  return db.prisma.$transaction(async (tx) => {
    const pdc = await lockPdc(tx, id);
    const to = assertTransition(pdc, 'cancel');
    const updated = await tx.pDC.update({ where: { id }, data: { status: to, cancelledAt: new Date() } });
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'PDC', entityId: id, action: 'PDC_CANCELLED', details: { reason: data?.reason || null } });
    await emit(tx, updated, to);
    return updated;
  }, { timeout: 20000 });
}

async function list(query, user) {
  const where = {};
  if (query.status) where.status = String(query.status).toUpperCase();
  if (query.customer_id) where.customerId = query.customer_id;
  if (query.due_before) where.dueDate = { lte: new Date(query.due_before) };
  if (user?.role === 'SALESMAN') where.receivedById = uid(user);
  return db.prisma.pDC.findMany({
    where, include: { customer: { select: { id: true, name: true, customerCode: true } } }, orderBy: { dueDate: 'asc' }, take: Math.min(Number(query.limit) || 200, 500)
  });
}

async function get(id, user) {
  const pdc = await db.prisma.pDC.findFirst({
    where: { id, ...(user?.role === 'SALESMAN' ? { receivedById: uid(user) } : {}) },
    include: { customer: { select: { id: true, name: true, customerCode: true } }, collections: { where: { deletedAt: null } } }
  });
  if (!pdc) throw new PdcServiceError('PDC not found', 404, 'PDC_NOT_FOUND');
  return pdc;
}

module.exports = { PdcServiceError, receive, deposit, realize, bounce, cancel, list, get, TRANSITIONS };
