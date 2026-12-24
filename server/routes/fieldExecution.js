/**
 * Surveys and assets API (competitor coverage, 2026-12-24). Mounted in index.js:
 *   /api/surveys  read: STAFF (salesmen get active, applicable surveys only)   write: MANAGERS; responses: FIELD
 *   /api/assets   read: STAFF (salesmen see assets at their customers)         write: MANAGERS + WAREHOUSE; verification / service request: FIELD
 */
const express = require('express');
const db = require('../database');
const svc = require('../services/fieldExecutionService');
const { getMobileCustomerScope } = require('../services/customerScope');

const MANAGERS = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'];
const ASSET_ADMINS = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE'];
const FIELD = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'SALESMAN'];
const OVERSIGHT = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR'];

const allow = (roles) => (req, res, next) => (roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'Insufficient permissions' }));
const send = (res, status) => (value) => res.status(status).json(value);
function fail(res, error) {
  if (error instanceof svc.FieldExecutionError) return res.status(error.statusCode).json({ error: error.message, code: error.code, details: error.details });
  console.error('Field execution error:', error);
  return res.status(500).json({ error: 'Internal server error' });
}

/* -------- surveys -------- */
const surveys = express.Router();

surveys.get('/', async (req, res) => {
  try {
    if (req.user.role === 'SALESMAN') {
      const scope = await getMobileCustomerScope(req.user);
      const groups = (await db.prisma.customer.findMany({ where: scope.where, select: { customerGroup: true } })).map((c) => c.customerGroup);
      return res.json(await svc.activeSurveys(groups));
    }
    const rows = await db.prisma.survey.findMany({ orderBy: { createdAt: 'desc' }, include: { questions: { orderBy: { position: 'asc' } }, _count: { select: { responses: true } } } });
    return res.json(rows);
  } catch (e) { return fail(res, e); }
});
surveys.post('/', allow(MANAGERS), (req, res) => svc.createSurvey(req.body || {}, req.user).then(send(res, 201)).catch((e) => fail(res, e)));
surveys.put('/:id', allow(MANAGERS), (req, res) => svc.updateSurvey(req.params.id, req.body || {}, req.user).then(send(res, 200)).catch((e) => fail(res, e)));
surveys.get('/:id/results', allow(OVERSIGHT), (req, res) => svc.surveyResults(req.params.id, { from: req.query.from, to: req.query.to }).then(send(res, 200)).catch((e) => fail(res, e)));
surveys.post('/:id/responses', allow(FIELD), (req, res) => svc.createSurveyResponse({ ...(req.body || {}), surveyId: req.params.id }, req.user)
  .then((r) => res.status(r.replayed ? 200 : 201).json(r)).catch((e) => fail(res, e)));

/* -------- assets -------- */
const assets = express.Router();

assets.get('/', async (req, res) => {
  try {
    const where = {};
    if (req.query.status) where.status = String(req.query.status).toUpperCase();
    if (req.query.customerId) where.customerId = String(req.query.customerId);
    if (req.user.role === 'SALESMAN') {
      const scope = await getMobileCustomerScope(req.user);
      const ids = (await db.prisma.customer.findMany({ where: scope.where, select: { id: true } })).map((c) => c.id);
      where.AND = [{ customerId: { in: ids } }];
    }
    const rows = await db.prisma.asset.findMany({
      where, orderBy: { assetCode: 'asc' }, take: 2000,
      include: { customer: { select: { id: true, name: true, customerCode: true } }, verifications: { orderBy: { verifiedAt: 'desc' }, take: 1 }, _count: { select: { serviceRequests: { where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } } } } }
    });
    return res.json(rows);
  } catch (e) { return fail(res, e); }
});
assets.post('/', allow(ASSET_ADMINS), (req, res) => svc.createAsset(req.body || {}, req.user).then(send(res, 201)).catch((e) => fail(res, e)));
assets.get('/service-requests', async (req, res) => {
  try {
    const where = req.query.status ? { status: String(req.query.status).toUpperCase() } : {};
    if (req.user.role === 'SALESMAN') where.raisedById = req.user.userId;
    const rows = await db.prisma.assetServiceRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 1000, include: { asset: { select: { assetCode: true, name: true, type: true } }, customer: { select: { name: true, customerCode: true } }, raisedBy: { select: { name: true } } } });
    return res.json(rows);
  } catch (e) { return fail(res, e); }
});
assets.patch('/service-requests/:id', allow(ASSET_ADMINS), (req, res) => svc.updateServiceRequest(req.params.id, req.body || {}, req.user).then(send(res, 200)).catch((e) => fail(res, e)));
assets.get('/:id', async (req, res) => {
  try {
    const asset = await db.prisma.asset.findUnique({
      where: { id: req.params.id },
      include: { customer: { select: { id: true, name: true } }, movements: { orderBy: { movedAt: 'desc' }, take: 100 }, verifications: { orderBy: { verifiedAt: 'desc' }, take: 100 }, serviceRequests: { orderBy: { createdAt: 'desc' }, take: 100 } }
    });
    if (!asset) return res.status(404).json({ error: 'Asset not found', code: 'ASSET_NOT_FOUND' });
    if (req.user.role === 'SALESMAN') {
      if (!asset.customerId) return res.status(404).json({ error: 'Asset not found', code: 'ASSET_NOT_FOUND' });
      await svc.assertCustomerInScope(req.user, asset.customerId);
    }
    return res.json(asset);
  } catch (e) { return fail(res, e); }
});
assets.post('/:id/move', allow(ASSET_ADMINS), (req, res) => svc.moveAsset(req.params.id, req.body || {}, req.user).then(send(res, 200)).catch((e) => fail(res, e)));
assets.post('/:id/verifications', allow(FIELD), (req, res) => svc.createAssetVerification({ ...(req.body || {}), assetId: req.params.id }, req.user)
  .then((r) => res.status(r.replayed ? 200 : 201).json(r)).catch((e) => fail(res, e)));
assets.post('/:id/service-requests', allow([...FIELD, 'WAREHOUSE']), (req, res) => svc.createServiceRequest({ ...(req.body || {}), assetId: req.params.id }, req.user)
  .then((r) => res.status(r.replayed ? 200 : 201).json(r)).catch((e) => fail(res, e)));

module.exports = { surveys, assets };
