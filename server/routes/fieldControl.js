/**
 * Field control API (competitor coverage, 2026-12-24). Mounted in index.js:
 *   /api/exception-approvals  issue/revoke: MANAGERS; list: MANAGERS + AUDITOR (salesman: his own)
 *   /api/field-alerts         list: OVERSIGHT; acknowledge: MANAGERS; report: FIELD (device-detected fake GPS / distance)
 *   /api/messages             inbox / send / read for every staff role (rules in fieldControlService.sendMessage)
 */
const express = require('express');
const db = require('../database');
const svc = require('../services/fieldControlService');

const MANAGERS = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'];
const OVERSIGHT = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR'];
const FIELD = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'SALESMAN'];
const allow = (roles) => (req, res, next) => (roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'Insufficient permissions' }));
function fail(res, e) {
  if (e instanceof svc.FieldControlError) return res.status(e.statusCode).json({ error: e.message, code: e.code, details: e.details });
  console.error('Field control error:', e);
  return res.status(500).json({ error: 'Internal server error' });
}

const approvals = express.Router();
approvals.get('/', async (req, res) => {
  try {
    if (![...OVERSIGHT, 'SALESMAN'].includes(req.user.role)) return res.status(403).json({ error: 'Insufficient permissions' });
    const where = req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {};
    if (req.query.status) where.status = String(req.query.status).toUpperCase();
    const rows = await db.prisma.exceptionApproval.findMany({
      where, orderBy: { createdAt: 'desc' }, take: 500,
      include: { customer: { select: { name: true, customerCode: true } }, salesman: { select: { name: true } }, issuedBy: { select: { name: true } } },
    });
    // the code itself is shown to the office (to read out to the salesman) and to the salesman it was issued to
    res.json(rows);
  } catch (e) { fail(res, e); }
});
approvals.post('/', allow(MANAGERS), (req, res) => svc.issueApproval(req.body || {}, req.user).then((r) => res.status(201).json(r)).catch((e) => fail(res, e)));
approvals.post('/:id/revoke', allow(MANAGERS), (req, res) => svc.revokeApproval(req.params.id, req.user).then((r) => res.json(r)).catch((e) => fail(res, e)));

const alerts = express.Router();
alerts.get('/', allow(OVERSIGHT), async (req, res) => {
  try {
    const where = {};
    if (req.query.type) where.type = String(req.query.type).toUpperCase();
    if (req.query.open === 'true') where.acknowledgedAt = null;
    if (req.query.userId) where.userId = String(req.query.userId);
    const rows = await db.prisma.fieldAlert.findMany({ where, orderBy: { occurredAt: 'desc' }, take: 1000, include: { user: { select: { name: true } }, customer: { select: { name: true, customerCode: true } }, acknowledgedBy: { select: { name: true } } } });
    res.json(rows);
  } catch (e) { fail(res, e); }
});
alerts.post('/', allow(FIELD), (req, res) => svc.reportAlert(req.body || {}, req.user).then((r) => res.status(201).json(r)).catch((e) => fail(res, e)));
alerts.post('/:id/acknowledge', allow(MANAGERS), async (req, res) => {
  try {
    const r = await db.prisma.fieldAlert.updateMany({ where: { id: req.params.id, acknowledgedAt: null }, data: { acknowledgedAt: new Date(), acknowledgedById: req.user.userId } });
    if (!r.count) return res.status(409).json({ error: 'Alert not found or already acknowledged', code: 'NOT_OPEN' });
    res.json(await db.prisma.fieldAlert.findUnique({ where: { id: req.params.id } }));
  } catch (e) { fail(res, e); }
});

const messages = express.Router();
messages.get('/', (req, res) => svc.inbox(req.user, { limit: req.query.limit }).then((r) => res.json(r)).catch((e) => fail(res, e)));
messages.get('/unread-count', (req, res) => svc.unreadCount(req.user).then((count) => res.json({ count })).catch((e) => fail(res, e)));
messages.get('/contacts', async (req, res) => {
  try {
    // salesmen may write to supervisors and the office; managers may write to anyone
    const where = { deletedAt: null, NOT: { id: req.user.userId }, ...(MANAGERS.includes(req.user.role) ? {} : { role: { in: MANAGERS } }) };
    res.json(await db.prisma.user.findMany({ where, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' }, take: 1000 }));
  } catch (e) { fail(res, e); }
});
messages.post('/', (req, res) => svc.sendMessage(req.body || {}, req.user).then((r) => res.status(r.replayed ? 200 : 201).json(r)).catch((e) => fail(res, e)));
messages.post('/read', (req, res) => svc.markRead(req.body?.ids, req.user).then((r) => res.json(r)).catch((e) => fail(res, e)));

module.exports = { approvals, alerts, messages };
