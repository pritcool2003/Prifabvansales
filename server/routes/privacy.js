/**
 * UAE data rules API (2026-12-24, services/privacyService.js). Mounted in index.js at /api/privacy:
 *   notice / accept           every signed-in staff user (their own acceptance)
 *   overview, notices, retention, data-location, requests, export, breaches, inventory: ADMIN
 *   consents                  MANAGERS record and read consent for customers and contacts
 */
const express = require('express');
const svc = require('../services/privacyService');
const settingsService = require('../services/settingsService');

const MANAGERS = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'];
const allow = (roles) => (req, res, next) => (roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'Insufficient permissions' }));
function fail(res, e) {
  if (e instanceof svc.PrivacyError || e.statusCode) return res.status(e.statusCode || 400).json({ error: e.message, code: e.code });
  console.error('Privacy error:', e);
  return res.status(500).json({ error: 'Internal server error' });
}
const run = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).then((r) => { if (!res.headersSent) res.json(r); }).catch((e) => fail(res, e));

const router = express.Router();
router.get('/notice', run((req) => svc.noticeStatus('USER', req.user.userId, svc.audienceFor(req.user.role))));
router.post('/accept', run((req) => svc.acceptNotice({ subjectType: 'USER', subjectId: req.user.userId, audience: svc.audienceFor(req.user.role), version: req.body?.version, language: req.body?.language, channel: req.body?.channel === 'MOBILE' ? 'MOBILE' : 'WEB', ip: req.ip })));

router.get('/overview', allow(['ADMIN']), run(() => svc.complianceOverview()));
router.get('/notices', allow(['ADMIN']), run(() => settingsService.get('privacy.notices')));
router.put('/notices', allow(['ADMIN']), run((req) => svc.updateNotices(req.body || {}, req.user)));
router.get('/retention', allow(['ADMIN']), run(() => settingsService.get('privacy.retention')));
router.put('/retention', allow(['ADMIN']), run((req) => settingsService.set('privacy.retention', req.body || {}, req.user)));
router.post('/retention/run', allow(['ADMIN']), run((req) => svc.runRetention({ dryRun: req.body?.dryRun !== false })));
router.get('/data-location', allow(['ADMIN']), run(() => settingsService.get('privacy.dataLocation')));
router.put('/data-location', allow(['ADMIN']), run((req) => settingsService.set('privacy.dataLocation', req.body || {}, req.user)));

router.get('/requests', allow(['ADMIN']), run(() => require('../database').prisma.dataRequest.findMany({ orderBy: { receivedAt: 'desc' }, take: 500 })));
router.post('/requests', allow(['ADMIN']), run(async (req, res) => { const r = await svc.createRequest(req.body || {}, req.user); res.status(201).json(r); }));
router.post('/requests/:id/complete', allow(['ADMIN']), run((req) => svc.completeRequest(req.params.id, req.body || {}, req.user)));

router.get('/consents', allow(MANAGERS), run((req) => svc.consentHistory(String(req.query.subjectType || ''), String(req.query.subjectId || ''))));
router.post('/consents', allow(MANAGERS), run(async (req, res) => { const r = await svc.recordConsent(req.body || {}, req.user); res.status(201).json(r); }));

router.get('/inventory', allow(['ADMIN']), run(() => svc.personalDataInventory()));
router.get('/breaches', allow(['ADMIN']), run(() => require('../database').prisma.breachIncident.findMany({ orderBy: { detectedAt: 'desc' }, take: 200 })));
router.post('/breaches', allow(['ADMIN']), run(async (req, res) => { const r = await svc.createBreach(req.body || {}, req.user); res.status(201).json(r); }));
router.put('/breaches/:id', allow(['ADMIN']), run((req) => svc.updateBreach(req.params.id, req.body || {}, req.user)));

module.exports = router;
