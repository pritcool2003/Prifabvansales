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
