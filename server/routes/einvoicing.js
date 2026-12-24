/**
 * UAE e-invoicing API (takeover 2026-12-18). Office roles prepare/transmit; viewers can list and download.
 *   POST /api/einvoicing/invoices/:id        prepare (+ transmit when an ASP is configured) a tax invoice
 *   POST /api/einvoicing/credit-notes/:id    same for an approved credit note
 *   POST /api/einvoicing/process-pending     batch over everything not yet prepared (for a scheduled job)
 *   POST /api/einvoicing/logs/:id/transmit   (re)send a READY or ERROR document
 *   GET  /api/einvoicing/logs[?status=]      list;  GET /api/einvoicing/logs/:id/xml  download;  GET /api/einvoicing/readiness
 */
const express = require('express');
const db = require('../database');
const requirePermission = require('../middleware/requirePermission');
const { PERMISSIONS } = require('../services/permissionMatrix');
const svc = require('../services/eInvoicePintService');

const router = express.Router();
const handle = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code, details: error.details });
    console.error('E-invoicing error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};
const view = (log) => ({ id: log.id, documentType: log.documentType, invoiceId: log.invoiceId, creditNoteId: log.creditNoteId, status: log.status, hash: log.hash, prevHash: log.prevHash,
  transmissionId: log.transmissionId, validationErrors: log.validationErrors || null, response: log.response, createdAt: log.createdAt, updatedAt: log.updatedAt });
const send = (res, r) => res.status(r.log.status === 'INVALID' ? 422 : 200).json({ ...view(r.log), replayed: r.replayed });

router.post('/invoices/:id', requirePermission(PERMISSIONS.INVOICE_MANAGE), handle(async (req, res) => send(res, await svc.process('INVOICE', req.params.id, req.user))));
router.post('/credit-notes/:id', requirePermission(PERMISSIONS.INVOICE_MANAGE), handle(async (req, res) => send(res, await svc.process('CREDIT_NOTE', req.params.id, req.user))));
router.post('/process-pending', requirePermission(PERMISSIONS.INVOICE_MANAGE), handle(async (req, res) => res.json(await svc.processPending({ limit: Math.min(Number(req.body?.limit) || 200, 1000) }, req.user))));
router.post('/logs/:id/transmit', requirePermission(PERMISSIONS.INVOICE_MANAGE), handle(async (req, res) => send(res, await svc.transmit(req.params.id, req.user))));
router.get('/readiness', requirePermission(PERMISSIONS.INVOICE_VIEW), handle(async (req, res) => res.json(await svc.readiness())));
// Archive export for the tax retention period (2026-12-24): every PINT AE file in a date range, with an index, as one ZIP.
// Tax rules: invoices, credit notes and their e-invoice data are kept at least 5 years and given to the FTA on request.
router.get('/archive', requirePermission(PERMISSIONS.INVOICE_VIEW), handle(async (req, res) => {
  const from = new Date(`${req.query.from}T00:00:00+04:00`); const to = new Date(`${req.query.to}T00:00:00+04:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to < from) {
    return res.status(400).json({ error: 'from and to must be dates YYYY-MM-DD, from <= to', code: 'INVALID_RANGE' });
  }
  const end = new Date(to.getTime() + 86400000);
  const logs = await db.prisma.eInvoiceLog.findMany({ where: { createdAt: { gte: from, lt: end }, xmlContent: { not: null } }, orderBy: { createdAt: 'asc' }, take: 20001,
    include: { invoice: { select: { invoiceNo: true, grandTotal: true } }, creditNote: { select: { number: true, totalIncVat: true } } } });
  if (logs.length > 20000) return res.status(413).json({ error: 'More than 20,000 documents: export a shorter date range', code: 'TOO_MANY' });
  const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const index = ['type,number,created_at,total_incl_vat,uuid,hash,status,file'];
  const files = logs.map((l) => {
    const number = l.invoice?.invoiceNo || l.creditNote?.number || l.id;
    const file = `${l.documentType === 'CREDIT_NOTE' ? 'credit-notes' : 'invoices'}/${String(number).replace(/[^A-Za-z0-9._-]/g, '_')}-${l.uuid}.xml`;
    index.push([l.documentType, number, l.createdAt.toISOString(), Number(l.invoice?.grandTotal ?? l.creditNote?.totalIncVat ?? 0).toFixed(2), l.uuid, l.hash, l.status, file].map(csv).join(','));
    return { name: file, data: l.xmlContent };
  });
  const body = require('../services/zipWriter').zip([{ name: 'index.csv', data: index.join('\n') + '\n' }, ...files]);
  await require('../services/auditService').record({ actor: req.user, entity: 'EInvoiceArchive', entityId: `${req.query.from}..${req.query.to}`, action: 'EINVOICE_ARCHIVE_EXPORTED', details: { documents: logs.length } }).catch(() => undefined);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="einvoice-archive-${req.query.from}-to-${req.query.to}.zip"`);
  res.send(body);
}));

router.get('/logs', requirePermission(PERMISSIONS.INVOICE_VIEW), handle(async (req, res) => {
  const where = typeof req.query.status === 'string' && req.query.status ? { status: req.query.status.toUpperCase() } : {};
  const rows = await db.prisma.eInvoiceLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: Math.min(Number(req.query.limit) || 100, 500) });
  res.json(rows.map(view));
}));
router.get('/logs/:id/xml', requirePermission(PERMISSIONS.INVOICE_VIEW), handle(async (req, res) => {
  const log = await db.prisma.eInvoiceLog.findUnique({ where: { id: req.params.id } });
  if (!log || !log.xmlContent) return res.status(404).json({ error: 'No XML for this log', code: 'NOT_FOUND' });
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${log.documentType.toLowerCase()}-${log.id}.xml"`);
  res.send(log.xmlContent);
}));

module.exports = router;
