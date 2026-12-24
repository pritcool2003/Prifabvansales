/**
 * B2B portal API (competitor coverage, 2026-12-24).
 *   /api/portal/*        customer self-service; portal authentication only (staff tokens are not accepted here)
 *   /api/portal-admin/*  office management of portal accounts, banners and recurring orders (staff, MANAGERS)
 */
const express = require('express');
const db = require('../database');
const svc = require('../services/portalService');

function fail(res, e) {
  if (e instanceof svc.PortalError) return res.status(e.statusCode).json({ error: e.message, code: e.code, details: e.details });
  console.error('Portal error:', e);
  return res.status(500).json({ error: 'Internal server error' });
}
const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', maxAge: 8 * 3600 * 1000, path: '/api/portal' });

const portal = express.Router();
portal.post('/auth/login', async (req, res) => {
  try {
    const r = await svc.login(req.body?.email, req.body?.password);
    res.cookie('portal_token', r.token, cookieOptions());
    res.json({ token: r.token, mustChangePassword: r.mustChangePassword, name: r.name });
  } catch (e) { fail(res, e); }
});
portal.post('/auth/logout', (req, res) => { res.clearCookie('portal_token', { path: '/api/portal' }); res.json({ ok: true }); });
portal.post('/auth/change-password', svc.authenticatePortal({ allowPasswordChangePending: true }), (req, res) => svc.changePassword(req.portal, req.body || {}).then((r) => res.json(r)).catch((e) => fail(res, e)));
portal.get('/me', svc.authenticatePortal({ allowPasswordChangePending: true }), (req, res) => res.json(req.portal));
// UAE PDPL (2026-12-24): the portal privacy notice and its acceptance
const privacy = require('../services/privacyService');
portal.get('/privacy/notice', svc.authenticatePortal({ allowPasswordChangePending: true }), (req, res) => privacy.noticeStatus('PORTAL_USER', req.portal.userId, 'PORTAL').then((r) => res.json(r)).catch((e) => res.status(e.statusCode || 500).json({ error: e.message, code: e.code })));
portal.post('/privacy/accept', svc.authenticatePortal({ allowPasswordChangePending: true }), (req, res) => privacy.acceptNotice({ subjectType: 'PORTAL_USER', subjectId: req.portal.userId, audience: 'PORTAL', version: req.body?.version, language: req.body?.language, channel: 'PORTAL', ip: req.ip }).then((r) => res.json(r)).catch((e) => res.status(e.statusCode || 500).json({ error: e.message, code: e.code })));

const auth = svc.authenticatePortal();
portal.get('/home', auth, (req, res) => svc.home(req.portal).then((r) => res.json(r)).catch((e) => fail(res, e)));
portal.get('/catalog', auth, (req, res) => svc.catalog(req.portal, { search: req.query.search, categoryId: req.query.categoryId, limit: req.query.limit }).then((r) => res.json(r)).catch((e) => fail(res, e)));
portal.get('/orders', auth, (req, res) => svc.orders(req.portal).then((r) => res.json(r)).catch((e) => fail(res, e)));
portal.post('/orders', auth, (req, res) => svc.placeOrder(req.portal, req.body || {}).then((r) => res.status(r.replayed ? 200 : 201).json(r.order)).catch((e) => fail(res, e)));
portal.get('/invoices', auth, (req, res) => svc.invoices(req.portal).then((r) => res.json(r)).catch((e) => fail(res, e)));
portal.get('/templates', auth, (req, res) => svc.templates(req.portal).then((r) => res.json(r)).catch((e) => fail(res, e)));
portal.post('/templates', auth, (req, res) => svc.saveTemplate(req.portal, null, req.body || {}).then((r) => res.status(201).json(r)).catch((e) => fail(res, e)));
portal.put('/templates/:id', auth, (req, res) => svc.saveTemplate(req.portal, req.params.id, req.body || {}).then((r) => res.json(r)).catch((e) => fail(res, e)));
portal.delete('/templates/:id', auth, (req, res) => svc.deleteTemplate(req.portal, req.params.id).then((r) => res.json(r)).catch((e) => fail(res, e)));
portal.post('/recurring', auth, (req, res) => svc.saveRecurring(req.portal, req.body || {}).then((r) => res.status(201).json(r)).catch((e) => fail(res, e)));
portal.post('/recurring/:id/stop', auth, (req, res) => svc.stopRecurring(req.portal, req.params.id).then((r) => res.json(r)).catch((e) => fail(res, e)));

const admin = express.Router();
admin.get('/accounts', async (req, res) => {
  try {
    const rows = await db.prisma.portalUser.findMany({ orderBy: { createdAt: 'desc' }, take: 1000, select: { id: true, email: true, name: true, isActive: true, mustChangePassword: true, lastLoginAt: true, lockedUntil: true, createdAt: true, customer: { select: { id: true, name: true, customerCode: true } } } });
    res.json(rows);
  } catch (e) { fail(res, e); }
});
admin.post('/accounts', (req, res) => svc.createAccount(req.body || {}, req.user).then((r) => res.status(201).json(r)).catch((e) => fail(res, e)));
admin.patch('/accounts/:id', (req, res) => svc.updateAccount(req.params.id, req.body || {}, req.user).then((r) => res.json(r)).catch((e) => fail(res, e)));
admin.get('/banners', (req, res) => db.prisma.portalBanner.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] }).then((r) => res.json(r)).catch((e) => fail(res, e)));
admin.post('/banners', async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim();
    if (!title || title.length > 150) return res.status(400).json({ error: 'Title is required (max 150 characters)', code: 'INVALID_BANNER' });
    res.status(201).json(await db.prisma.portalBanner.create({ data: { title, body: String(req.body?.body || '').trim().slice(0, 1000) || null, customerGroup: String(req.body?.customerGroup || '').trim() || null, sortOrder: Number.isInteger(Number(req.body?.sortOrder)) ? Number(req.body.sortOrder) : 0 } }));
  } catch (e) { fail(res, e); }
});
admin.patch('/banners/:id', async (req, res) => {
  try {
    const r = await db.prisma.portalBanner.updateMany({ where: { id: req.params.id }, data: { ...(req.body?.isActive !== undefined ? { isActive: req.body.isActive === true } : {}) } });
    if (!r.count) return res.status(404).json({ error: 'Banner not found' });
    res.json(await db.prisma.portalBanner.findUnique({ where: { id: req.params.id } }));
  } catch (e) { fail(res, e); }
});
admin.get('/recurring', (req, res) => db.prisma.recurringOrder.findMany({ orderBy: { nextRunDate: 'asc' }, take: 1000, include: { customer: { select: { name: true } }, template: { select: { name: true, items: true } } } }).then((r) => res.json(r)).catch((e) => fail(res, e)));
admin.post('/recurring/run', (req, res) => svc.processDueRecurring().then((r) => res.json(r)).catch((e) => fail(res, e)));

module.exports = { portal, admin };
