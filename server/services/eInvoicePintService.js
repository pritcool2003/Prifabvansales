/**
 * UAE e-invoicing workflow (takeover 2026-12-18): prepare (scope check, data validation, PINT AE XML, hash chain) and transmit
 * through the configured ASP. One active log per document: a document already TRANSMITTED (or READY when no ASP is configured)
 * is never generated twice; INVALID / REJECTED / ERROR documents can be prepared again after the data is corrected.
 *
 * Statuses: NOT_REQUIRED (B2C) | INVALID (data errors listed) | READY (XML stored, no ASP configured) | TRANSMITTED | REJECTED | ERROR (retryable)
 */
const crypto = require('crypto');
const db = require('../database');
const pint = require('./peppolAe');
const asp = require('./aspClient');
const auditService = require('./auditService');

const fail = (message, statusCode, code, details) => Object.assign(new Error(message), { statusCode, code, details });
const FINAL = new Set(['TRANSMITTED']);

async function loadDocument(kind, id) {
  const company = (await db.prisma.settingsCompany.findUnique({ where: { id: 1 } })) || {};
  if (kind === 'INVOICE') {
    const invoice = await db.prisma.invoice.findFirst({ where: { id, deletedAt: null }, include: { order: { include: { customer: true } }, invoiceItems: { include: { product: true }, orderBy: { createdAt: 'asc' } } } });
    if (!invoice) throw fail('Invoice not found', 404, 'NOT_FOUND');
    if (invoice.status === 'CANCELLED') throw fail('A cancelled invoice is not e-invoiced', 409, 'INVALID_STATE');
    return { doc: pint.documentFrom({ kind, invoice, company }), ref: { invoiceId: invoice.id } };
  }
  const creditNote = await db.prisma.creditNote.findUnique({ where: { id }, include: { customer: true, lines: { include: { product: true } }, originalInvoice: true } });
  if (!creditNote) throw fail('Credit note not found', 404, 'NOT_FOUND');
  if (creditNote.status !== 'Approved') throw fail('Only approved credit notes are e-invoiced', 409, 'INVALID_STATE');
  return { doc: pint.documentFrom({ kind, creditNote, company }), ref: { creditNoteId: creditNote.id, invoiceId: creditNote.originalInvoiceId || null } };
}

const logWhere = (kind, ref) => (kind === 'INVOICE' ? { documentType: 'INVOICE', invoiceId: ref.invoiceId } : { documentType: 'CREDIT_NOTE', creditNoteId: ref.creditNoteId });

/** Prepare (and, when an ASP is configured, transmit) one document. */
async function process(kind, id, user) {
  if (!['INVOICE', 'CREDIT_NOTE'].includes(kind)) throw fail('Unknown document type', 400, 'INVALID_TYPE');
  const { doc, ref } = await loadDocument(kind, id);
  const existing = await db.prisma.eInvoiceLog.findFirst({ where: { ...logWhere(kind, ref), status: { in: ['TRANSMITTED', 'READY'] } }, orderBy: { createdAt: 'desc' } });
  if (existing && (FINAL.has(existing.status) || asp.config().mode === 'none')) return { log: existing, replayed: true };
  if (existing && existing.status === 'READY') return transmit(existing.id, user);

  const scope = pint.inScope(doc);
  const errors = scope.required ? pint.validate(doc) : [];
  const uuid = doc.uuid || crypto.randomUUID();
  const xml = scope.required && !errors.length ? pint.buildXml(doc, { uuid }) : null;
  const prev = await db.prisma.eInvoiceLog.findFirst({ where: { xmlContent: { not: null } }, orderBy: { createdAt: 'desc' }, select: { hash: true } });
  const hash = xml ? crypto.createHash('sha256').update(xml).digest('hex') : '0'.repeat(64);
  const status = !scope.required ? 'NOT_REQUIRED' : errors.length ? 'INVALID' : 'READY';
  const log = await db.prisma.$transaction(async (tx) => {
    const row = await tx.eInvoiceLog.create({
      data: { ...ref, documentType: kind, uuid: crypto.randomUUID(), hash, prevHash: prev ? prev.hash : '0'.repeat(64), status, xmlContent: xml,
        validationErrors: errors.length ? errors : undefined, response: !scope.required ? JSON.stringify({ reason: scope.reason }) : null }
    });
    if (kind === 'INVOICE' && xml) await tx.invoice.update({ where: { id: ref.invoiceId }, data: { uuid: (await tx.invoice.findUnique({ where: { id: ref.invoiceId }, select: { uuid: true } })).uuid || uuid, hash, submissionStatus: 'READY' } });
    await auditService.record({ prisma: tx, actor: { userId: user?.userId }, entity: kind === 'INVOICE' ? 'Invoice' : 'CreditNote', entityId: ref.invoiceId && kind === 'INVOICE' ? ref.invoiceId : ref.creditNoteId,
      action: 'EINVOICE_PREPARED', details: { status, number: doc.number, errors: errors.length ? errors : undefined } });
    return row;
  });
  if (status === 'READY' && asp.config().mode !== 'none') return transmit(log.id, user);
  return { log, replayed: false };
}

/** Send a READY / ERROR log to the ASP. */
async function transmit(logId, user) {
  const log = await db.prisma.eInvoiceLog.findUnique({ where: { id: logId } });
  if (!log) throw fail('E-invoice log not found', 404, 'NOT_FOUND');
  if (log.status === 'TRANSMITTED') return { log, replayed: true };
  if (!['READY', 'ERROR'].includes(log.status) || !log.xmlContent) throw fail(`A ${log.status} document cannot be transmitted`, 409, 'INVALID_STATE');
  // Claim: only one transmission at a time per log.
  const claimed = await db.prisma.eInvoiceLog.updateMany({ where: { id: log.id, status: log.status, updatedAt: log.updatedAt }, data: { status: 'SENDING' } });
  if (claimed.count !== 1) throw fail('This document is already being transmitted', 409, 'IN_PROGRESS');
  const number = (log.xmlContent.match(/<cbc:ID>([^<]*)<\/cbc:ID>/) || [])[1] || '';
  let status; let transmissionId = null; let response;
  try {
    const r = await asp.submit({ xml: log.xmlContent, documentType: log.documentType, documentNumber: number });
    status = r.transmitted ? 'TRANSMITTED' : 'READY'; transmissionId = r.transmissionId || null; response = r.response;
  } catch (e) {
    status = e.retryable ? 'ERROR' : 'REJECTED'; response = { message: e.message, status: e.status, body: e.body };
  }
  const updated = await db.prisma.eInvoiceLog.update({ where: { id: log.id }, data: { status, transmissionId, response: response === undefined ? log.response : JSON.stringify(response) } });
  if (log.documentType === 'INVOICE' && log.invoiceId) {
    await db.prisma.invoice.update({ where: { id: log.invoiceId }, data: { submissionStatus: status === 'TRANSMITTED' ? 'SUBMITTED' : status, ...(transmissionId ? { submissionId: transmissionId } : {}) } });
  }
  await auditService.recordSafe({ actor: { userId: user?.userId }, entity: 'EInvoiceLog', entityId: log.id, action: `EINVOICE_${status}`, details: { transmissionId, number } });
  return { log: updated, replayed: false };
}

/** Process every in-scope invoice and approved credit note that has no READY/TRANSMITTED log yet (batch, e.g. hourly). */
async function processPending({ limit = 200 } = {}, user) {
  const invoices = await db.prisma.invoice.findMany({ where: { deletedAt: null, status: { not: 'CANCELLED' }, eInvoiceLogs: { none: { status: { in: ['TRANSMITTED', 'READY', 'NOT_REQUIRED', 'SENDING'] } } } }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: limit });
  const notes = await db.prisma.creditNote.findMany({ where: { status: 'Approved', einvoiceLogs: { none: { status: { in: ['TRANSMITTED', 'READY', 'NOT_REQUIRED', 'SENDING'] } } } }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: limit });
  const summary = {};
  for (const [kind, rows] of [['INVOICE', invoices], ['CREDIT_NOTE', notes]]) {
    for (const r of rows) {
      try { const { log } = await process(kind, r.id, user); summary[log.status] = (summary[log.status] || 0) + 1; } catch (e) { summary.FAILED = (summary.FAILED || 0) + 1; }
    }
  }
  return summary;
}

/** Company/ASP readiness for the settings screen. */
async function readiness() {
  const company = (await db.prisma.settingsCompany.findUnique({ where: { id: 1 } })) || {};
  const problems = [];
  if (!company.companyName) problems.push('Company name is not set');
  if (!pint.TRN_RE.test(String(company.companyTrn || ''))) problems.push('Company TRN must be 15 digits starting with 1');
  if (!company.companyAddress) problems.push('Company address is not set');
  if (!pint.emirateCode(company.companyEmirate)) problems.push('Company emirate is not set to a UAE emirate');
  let aspMode = 'none'; try { aspMode = asp.config().mode; } catch (e) { problems.push(e.message); }
  if (aspMode === 'none') problems.push('No Accredited Service Provider configured (EINVOICE_ASP_MODE): documents are prepared but not transmitted');
  const counts = await db.prisma.eInvoiceLog.groupBy({ by: ['status'], _count: { _all: true } });
  return { ready: problems.length === 0, aspMode, problems, counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) };
}

module.exports = { process, transmit, processPending, readiness };
