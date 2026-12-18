const db = require('../database');
const { Prisma } = require('@prisma/client');
const auditService = require('./auditService');
const receivables = require('./receivables');
const { roundCurrency } = require('./vatService');

class NoteError extends Error {
  constructor(message, statusCode = 400, code = 'NOTE_ERROR', details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const TABLE = { creditNote: 'credit_notes', debitNote: 'debit_notes' };
const uid = (user) => user?.userId;
const lock = (tx, model, id) => tx.$queryRaw(Prisma.sql`SELECT id FROM ${Prisma.raw(TABLE[model])} WHERE id = ${id} FOR UPDATE`);

const activeCreditAllocated = (note) => (note.allocations || []).filter((a) => !a.reversedAt).reduce((s, a) => s + receivables.toFils(a.amount), 0);
const activeDebitAllocated = (note) => (note.allocations || []).filter((a) => !a.reversedAt).reduce((s, a) => s + receivables.toFils(a.amount), 0);

async function lockInvoices(tx, ids) {
  const sorted = [...new Set(ids)].sort();
  if (sorted.length) await tx.$queryRaw(Prisma.sql`SELECT id FROM invoices WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`);
}

/** Apply `amount` of an approved credit note to an invoice (inside a transaction, locks already held by the caller). */
async function allocateCreditToInvoice(tx, note, invoiceId, amountFils, user) {
  const invoice = await tx.invoice.findUnique({ where: { id: invoiceId }, include: receivables.PAID_INCLUDE });
  if (!invoice || invoice.deletedAt || invoice.status === 'CANCELLED') throw new NoteError('Invoice not found', 404, 'INVOICE_NOT_FOUND');
  const outstanding = receivables.toFils(receivables.invoiceOutstanding(invoice));
  if (amountFils > outstanding) {
    throw new NoteError(`Allocation exceeds the invoice balance of AED ${(outstanding / 100).toFixed(2)}`, 409, 'EXCEEDS_INVOICE_BALANCE', { invoiceId, outstanding: outstanding / 100 });
  }
  await tx.creditNoteAllocation.create({ data: { creditNoteId: note.id, invoiceId, amount: amountFils / 100, appliedById: uid(user) || null } });
  await receivables.refreshInvoiceStatus(tx, invoiceId);
}

/** Status transitions for credit and debit notes. Approval of a credit note settles the original invoice automatically. */
async function updateNoteStatus(modelName, id, status, user) {
  const allowed = ['Pending Approval', 'Approved', 'Rejected', 'Cancelled'];
  if (!allowed.includes(status)) throw new NoteError('Invalid note status', 400, 'INVALID_STATUS');

  return db.prisma.$transaction(async (tx) => {
    await lock(tx, modelName, id);
    const note = await tx[modelName].findUnique({ where: { id }, include: { allocations: true } });
    if (!note) throw new NoteError('Note not found', 404, 'NOT_FOUND');
    const from = note.status;

    const ok =
      (['Draft', 'Pending Approval'].includes(from) && ['Approved', 'Rejected', 'Cancelled'].includes(status)) ||
      (from === 'Approved' && status === 'Cancelled');
    if (!ok) throw new NoteError(`Cannot change a note from ${from} to ${status}`, 409, 'INVALID_STATE', { from, to: status });

    let autoApplied = 0;
    if (from === 'Approved' && status === 'Cancelled') {
      const used = modelName === 'creditNote' ? activeCreditAllocated(note) : activeDebitAllocated(note);
      if (used > 0) throw new NoteError('Note has been applied to invoices; reverse the allocations first', 409, 'NOTE_IN_USE');
    }

    const updated = await tx[modelName].update({
      where: { id },
      data: { status, ...(status === 'Approved' ? { approvedById: uid(user) || null, approvedAt: new Date() } : {}) },
      include: {
        customer: { select: { id: true, name: true, address: true, officeAddress: true, trn: true } },
        originalInvoice: { select: { id: true, invoiceNo: true, createdAt: true } },
        approvedBy: { select: { id: true, name: true } },
        lines: true
      }
    });

    if (modelName === 'creditNote' && status === 'Approved' && note.originalInvoiceId) {
      await lockInvoices(tx, [note.originalInvoiceId]);
      const invoice = await tx.invoice.findUnique({ where: { id: note.originalInvoiceId }, include: receivables.PAID_INCLUDE });
      if (invoice && invoice.status !== 'CANCELLED') {
        const outstanding = receivables.toFils(receivables.invoiceOutstanding(invoice));
        autoApplied = Math.min(receivables.toFils(note.totalIncVat), outstanding);
        if (autoApplied > 0) await allocateCreditToInvoice(tx, note, note.originalInvoiceId, autoApplied, user);
      }
    }

    await auditService.record({
      prisma: tx, actor: { userId: uid(user) }, entity: modelName === 'creditNote' ? 'CreditNote' : 'DebitNote', entityId: id,
      action: `${modelName === 'creditNote' ? 'CREDIT' : 'DEBIT'}_NOTE_${status.toUpperCase().replace(/\s+/g, '_')}`,
      details: { number: note.number, from, total: Number(note.totalIncVat), autoAppliedToInvoice: autoApplied / 100 }
    });
    return updated;
  });
}

/** Apply (part of) an approved credit note's unapplied balance to invoices of the same customer. */
async function applyCreditNote(id, allocations, user) {
  const requested = (allocations || []).map((a) => ({ invoiceId: a.invoice_id || a.invoiceId, fils: receivables.toFils(a.amount) }));
  if (!requested.length || requested.some((r) => !r.invoiceId || !(r.fils > 0))) throw new NoteError('allocations with invoice and positive amount are required', 400, 'INVALID_ALLOCATION');

  return db.prisma.$transaction(async (tx) => {
    await lock(tx, 'creditNote', id);
    const note = await tx.creditNote.findUnique({ where: { id }, include: { allocations: true } });
    if (!note) throw new NoteError('Credit note not found', 404, 'NOT_FOUND');
    if (note.status !== 'Approved') throw new NoteError(`Credit note is ${note.status}; only approved notes can be applied`, 409, 'INVALID_STATE');
    const unapplied = receivables.toFils(note.totalIncVat) - activeCreditAllocated(note);
    const total = requested.reduce((s, r) => s + r.fils, 0);
    if (total > unapplied) throw new NoteError(`Exceeds the unapplied credit of AED ${(unapplied / 100).toFixed(2)}`, 409, 'EXCEEDS_UNAPPLIED', { unapplied: unapplied / 100 });
    if (new Set(requested.map((r) => r.invoiceId)).size !== requested.length) throw new NoteError('Duplicate invoice in allocations', 400, 'DUPLICATE_ALLOCATION');

    await lockInvoices(tx, requested.map((r) => r.invoiceId));
    for (const r of requested) {
      const inv = await tx.invoice.findUnique({ where: { id: r.invoiceId }, include: { order: { select: { customerId: true } } } });
      if (!inv || inv.order?.customerId !== note.customerId) throw new NoteError('Invoice does not belong to the credit note customer', 409, 'CUSTOMER_MISMATCH', { invoiceId: r.invoiceId });
      await allocateCreditToInvoice(tx, note, r.invoiceId, r.fils, user);
    }
    await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'CreditNote', entityId: id, action: 'CREDIT_NOTE_APPLIED', details: { number: note.number, allocations: requested.map((r) => ({ invoiceId: r.invoiceId, amount: r.fils / 100 })) } });
    return { creditNoteId: id, applied: total / 100, unappliedAfter: (unapplied - total) / 100 };
  });
}

/**
 * Debit note raised for a bounced cheque's bank charges. Treated as a disbursement recovery: no VAT, approved at
 * creation by the person who recorded the bounce, then collectable like any receivable (apply on-account receipts to it).
 */
async function createBounceChargeNote(tx, { pdc, charges, user }) {
  const amount = roundCurrency(charges);
  if (!(amount > 0)) return null;
  const { nextNumber } = require('./inventoryService');
  const number = await nextNumber(tx, 'DN', 'DN-');
  const note = await tx.debitNote.create({
    data: {
      number, customerId: pdc.customerId, reason: `Cheque ${pdc.chequeNo} (${pdc.bankName}) returned unpaid - bank charges`,
      totalExVat: amount, totalVat: 0, totalIncVat: amount, status: 'Approved', approvedById: uid(user) || null, approvedAt: new Date(),
      lines: { create: [{ description: `Bounced cheque ${pdc.chequeNo} bank charges`, qty: 1, unitPrice: amount, vatClass: 'EXEMPT', vatAmount: 0, lineTotalExVat: amount, lineTotalIncVat: amount }] }
    }
  });
  await auditService.record({ prisma: tx, actor: { userId: uid(user) }, entity: 'DebitNote', entityId: note.id, action: 'DEBIT_NOTE_CREATED_FOR_BOUNCE', details: { number, pdcId: pdc.id, amount } });
  return note;
}

module.exports = { NoteError, updateNoteStatus, applyCreditNote, createBounceChargeNote };
