/**
 * Route compliance, skip reasons, automatic field warnings and return limits (essential gaps, 2026-12-24). Mounted in index.js:
 *   /api/route-compliance        GET planned vs actual for one salesman and date: OVERSIGHT; a salesman sees only his own
 *   /api/visit-skips             GET reasons / list: STAFF / OVERSIGHT; POST skip with reason: SALESMAN (also via offline sync)
 *   /api/field-warnings          GET/PUT settings: OVERSIGHT / MANAGERS; POST /run one pass now: ADMIN
 *   /api/return-authorization    GET limits: STAFF; PUT limits: ADMIN, ACCOUNTANT
 */
const express = require('express');
const db = require('../database');
const svc = require('../services/fieldWarningsService');
const settingsService = require('../services/settingsService');

const MANAGERS = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'];
const OVERSIGHT = [...MANAGERS, 'AUDITOR'];
const allow = (roles) => (req, res, next) => (roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'Insufficient permissions' }));
function fail(res, e) {
  if (e instanceof svc.FieldWarningsError || e.statusCode) return res.status(e.statusCode || 400).json({ error: e.message, code: e.code });
  console.error('Field warnings error:', e);
  return res.status(500).json({ error: 'Internal server error' });
}

const compliance = express.Router();
compliance.get('/', async (req, res) => {
  try {
    const own = req.user.role === 'SALESMAN';
    if (!own && !OVERSIGHT.includes(req.user.role)) return res.status(403).json({ error: 'Insufficient permissions' });
    const salesmanId = own ? req.user.userId : String(req.query.salesmanId || '');
    if (!salesmanId) return res.status(400).json({ error: 'salesmanId is required', code: 'SALESMAN_REQUIRED' });
    res.json(await svc.routeCompliance(salesmanId, String(req.query.date || svc.uaeDate())));
  } catch (e) { fail(res, e); }
});

const skips = express.Router();
skips.get('/reasons', (req, res) => res.json(Object.entries(svc.SKIP_REASONS).map(([code, label]) => ({ code, label }))));
skips.get('/', allow(OVERSIGHT), async (req, res) => {
  try {
    const where = {};
    if (req.query.date) where.visitDate = String(req.query.date);
    if (req.query.salesmanId) where.salesmanId = String(req.query.salesmanId);
    res.json(await db.prisma.visitSkip.findMany({ where, orderBy: { createdAt: 'desc' }, take: 1000, include: { salesman: { select: { name: true } }, customer: { select: { name: true, customerCode: true } } } }));
  } catch (e) { fail(res, e); }
});
skips.post('/', allow(['SALESMAN']), (req, res) => svc.recordSkip(req.body || {}, req.user).then((r) => res.status(r.replayed ? 200 : 201).json(r)).catch((e) => fail(res, e)));

const warnings = express.Router();
warnings.get('/settings', allow(OVERSIGHT), (req, res) => settingsService.get('alerts.fieldWarnings').then((v) => res.json(v)).catch((e) => fail(res, e)));
warnings.put('/settings', allow(MANAGERS), (req, res) => settingsService.set('alerts.fieldWarnings', req.body || {}, req.user).then((v) => res.json(v)).catch((e) => fail(res, e)));
warnings.post('/run', allow(['ADMIN']), (req, res) => svc.runFieldWarnings().then((r) => res.json(r)).catch((e) => fail(res, e)));

const returnAuth = express.Router();
returnAuth.get('/', (req, res) => settingsService.get('returns.authorization').then((v) => res.json(v)).catch((e) => fail(res, e)));
returnAuth.put('/', allow(['ADMIN', 'ACCOUNTANT']), (req, res) => settingsService.set('returns.authorization', req.body || {}, req.user).then((v) => res.json(v)).catch((e) => fail(res, e)));

module.exports = { compliance, skips, warnings, returnAuth };
