const express = require('express');
const db = require('../database');
const requirePermission = require('../middleware/requirePermission');
const { PERMISSIONS } = require('../services/permissionMatrix');
const { executeIdempotent } = require('../services/idempotencyService');
const pdcService = require('../services/pdcService');
const collectionService = require('../services/collectionService');
const receivables = require('../services/receivables');
const noteLifecycle = require('../services/noteLifecycleService');
const requireRole = require('../middleware/requireRole');

const sendError = (res, error, label) => {
  if (error.statusCode) {
    return res.status(error.statusCode).json({ error: error.message, code: error.code, details: error.details });
  }
  console.error(`${label} error:`, error);
  return res.status(500).json({ error: 'Internal server error' });
};

/* ---------------- /api/pdcs ---------------- */
const pdcRouter = express.Router();

pdcRouter.get('/', requirePermission(PERMISSIONS.COLLECTION_VIEW), async (req, res) => {
  try { res.json(await pdcService.list(req.query, req.user)); } catch (e) { sendError(res, e, 'List PDCs'); }
});

pdcRouter.get('/:id', requirePermission(PERMISSIONS.COLLECTION_VIEW), async (req, res) => {
  try { res.json(await pdcService.get(req.params.id, req.user)); } catch (e) { sendError(res, e, 'Get PDC'); }
});

pdcRouter.post('/', requirePermission(PERMISSIONS.COLLECTION_CREATE), async (req, res) => {
  try {
    const result = await executeIdempotent({
      req, entityType: 'pdcs', action: 'create',
      handler: ({ clientRequestId }) => pdcService.receive(req.body, req.user, { clientRequestId })
    });
    res.status(result.statusCode).json(result.body);
  } catch (e) { sendError(res, e, 'Receive PDC'); }
});

// Lifecycle actions are back-office only (COLLECTION_UPDATE = ADMIN, ACCOUNTANT)
const action = (name, handler) =>
  pdcRouter.post(`/:id/${name}`, requirePermission(PERMISSIONS.COLLECTION_UPDATE), async (req, res) => {
    try { res.json(await handler(req)); } catch (e) { sendError(res, e, `PDC ${name}`); }
  });
action('deposit', (req) => pdcService.deposit(req.params.id, req.body, req.user));
action('realize', (req) => pdcService.realize(req.params.id, req.user));
action('bounce', (req) => pdcService.bounce(req.params.id, req.body, req.user));
action('cancel', (req) => pdcService.cancel(req.params.id, req.body, req.user));

/* ---------------- /api/receivables ---------------- */
const receivablesRouter = express.Router();

receivablesRouter.post('/collections/:id/apply', requirePermission(PERMISSIONS.COLLECTION_UPDATE), async (req, res) => {
  try { res.json(await collectionService.applyOnAccount(req.params.id, req.body, req.user)); } catch (e) { sendError(res, e, 'Apply on-account'); }
});

receivablesRouter.post('/collections/:id/reverse', requirePermission(PERMISSIONS.COLLECTION_UPDATE), async (req, res) => {
  try { res.json(await collectionService.reverseCollection(req.params.id, req.body?.reason, req.user)); } catch (e) { sendError(res, e, 'Reverse collection'); }
});

receivablesRouter.get('/customers/:id/balance', requirePermission(PERMISSIONS.COLLECTION_VIEW), async (req, res) => {
  try {
    if (req.user.role === 'SALESMAN') {
      const [me, customer] = await Promise.all([
        db.prisma.user.findUnique({ where: { id: req.user.userId }, select: { territoryId: true } }),
        db.prisma.customer.findFirst({ where: { id: req.params.id, deletedAt: null }, select: { territoryId: true } })
      ]);
      if (!customer || !me?.territoryId || me.territoryId !== customer.territoryId) {
        return res.status(404).json({ error: 'Customer not found' });
      }
    }
    res.json(await receivables.getCustomerBalance(req.params.id));
  } catch (e) { sendError(res, e, 'Customer balance'); }
});

// Statement: open invoices + aging buckets + unapplied receipts / credit notes + open debit notes (all computed server-side)
receivablesRouter.get('/customers/:id/statement', requireRole(['ADMIN', 'ACCOUNTANT', 'AUDITOR', 'MANAGER']), async (req, res) => {
  try { res.json(await receivables.getCustomerStatement(req.params.id)); } catch (e) { sendError(res, e, 'Customer statement'); }
});

// Credit notes: apply the unapplied balance of an approved note to invoices of the same customer
receivablesRouter.post('/credit-notes/:id/apply', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try { res.json(await noteLifecycle.applyCreditNote(req.params.id, req.body?.allocations, req.user)); } catch (e) { sendError(res, e, 'Apply credit note'); }
});

// Financial consistency report (invoice status vs settlement, over-applied receipts / notes)
receivablesRouter.get('/reconciliation', requireRole(['ADMIN', 'ACCOUNTANT', 'AUDITOR']), async (req, res) => {
  try { res.json(await receivables.reconcileCustomers(req.query.customer_id || undefined, undefined, { limit: req.query.limit })); } catch (e) { sendError(res, e, 'Receivables reconciliation'); }
});

module.exports = { pdcRouter, receivablesRouter };
