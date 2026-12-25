const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const stockLedgerService = require('../services/stockLedgerService');
const requirePermission = require('../middleware/requirePermission');
const { PERMISSIONS } = require('../services/permissionMatrix');

const elevatedRoles = new Set(['ADMIN', 'ACCOUNTANT']);
// M4.1: supervisors may approve / reject counts (maker-checker + mandatory reason enforced in the service)
const reconciliationApprovers = new Set(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR']);
const currentUserId = (req) => req.user?.userId;

const scopedSalesmanId = (req) => {
  if (req.user?.role === 'SALESMAN') return currentUserId(req);
  return req.query.salesman_id || req.body.salesmanId || req.body.salesman_id;
};

// Lists ledger entries for audit and traceability. Salesmen only see their own movements.
router.get('/', requirePermission(PERMISSIONS.STOCK_VIEW), async (req, res) => {
  try {
    const where = {};
    const salesmanId = scopedSalesmanId(req);
    if (salesmanId) where.salesmanId = salesmanId;
    if (req.query.product_id) where.productId = req.query.product_id;
    if (req.query.movement_type) where.movementType = String(req.query.movement_type).toUpperCase();
    if (req.query.reference_type && req.query.reference_id) {
      where.referenceType = req.query.reference_type;
      where.referenceId = req.query.reference_id;
    }

    const entries = await db.prisma.stockLedger.findMany({
      where,
      include: {
        product: { select: { id: true, name: true, itemCode: true, sku: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(req.query.limit) || 100, 200)
    });

    res.json(entries);
  } catch (error) {
    console.error('Get stock ledger error:', error);
    res.status(500).json({ error: 'Failed to fetch stock ledger' });
  }
});

// Records foundational stock movements such as van load, return, expiry, unload, transfer, and adjustment.
router.post('/movements', requirePermission(PERMISSIONS.STOCK_ADJUST), async (req, res) => {
  try {
    if (!elevatedRoles.has(req.user?.role) && req.user?.role !== 'SALESMAN') {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    const body = {
      ...req.body,
      salesmanId: req.user?.role === 'SALESMAN' ? currentUserId(req) : (req.body.salesmanId || req.body.salesman_id),
      productId: req.body.productId || req.body.product_id,
      batchNumber: req.body.batchNumber || req.body.batch_number,
      batchKey: req.body.batchKey || req.body.batch_key,
      expiryDate: req.body.expiryDate || req.body.expiry_date,
      vanId: req.body.vanId || req.body.van_id,
      warehouseId: req.body.warehouseId || req.body.warehouse_id
    };

    const movement = await stockLedgerService.recordManualMovement(body, req.user);
    res.status(201).json(movement);
  } catch (error) {
    console.error('Create stock movement error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to create stock movement', code: error.code });
  }
});

router.post('/movements/:id/reverse', requirePermission(PERMISSIONS.STOCK_ADJUST), async (req, res) => {
  try {
    if (!elevatedRoles.has(req.user?.role)) {
      return res.status(403).json({ error: 'Only admin/accountant can reverse stock movements' });
    }

    const reversal = await stockLedgerService.reverseLedgerEntry(req.params.id, req.user);
    res.status(201).json(reversal);
  } catch (error) {
    console.error('Reverse stock movement error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to reverse stock movement', code: error.code });
  }
});

// Batch/expiry-aware van stock snapshot. This complements the legacy /api/van-stock endpoint.
router.get('/van-stock', requirePermission(PERMISSIONS.STOCK_VIEW), async (req, res) => {
  try {
    const where = {};
    const salesmanId = scopedSalesmanId(req);
    if (salesmanId) where.salesmanId = salesmanId;
    if (req.query.product_id) where.productId = req.query.product_id;
    if (req.query.batch_key) where.batchKey = req.query.batch_key;

    const stocks = await db.prisma.vanStock.findMany({
      where,
      include: {
        product: { select: { id: true, name: true, itemCode: true, sku: true } },
        salesman: { select: db.safeUserSelect },
        van: true
      },
      orderBy: [{ expiryDate: 'asc' }, { updatedAt: 'desc' }]
    });

    res.json(stocks);
  } catch (error) {
    console.error('Get batch van stock error:', error);
    res.status(500).json({ error: 'Failed to fetch van stock' });
  }
});

router.get('/reconciliations', requirePermission(PERMISSIONS.STOCK_VIEW), async (req, res) => {
  try {
    const where = {};
    const salesmanId = scopedSalesmanId(req);
    if (salesmanId) where.salesmanId = salesmanId;
    if (req.query.status) where.status = req.query.status;

    const records = await db.prisma.stockReconciliation.findMany({
      where,
      include: {
        salesman: { select: db.safeUserSelect },
        approvedBy: { select: db.safeUserSelect },
        van: true,
        items: { include: { product: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(records);
  } catch (error) {
    console.error('Get reconciliations error:', error);
    res.status(500).json({ error: 'Failed to fetch reconciliations' });
  }
});

router.post('/reconciliations', requirePermission(PERMISSIONS.STOCK_ADJUST), async (req, res) => {
  try {
    const body = {
      ...req.body,
      salesmanId: req.user?.role === 'SALESMAN' ? currentUserId(req) : (req.body.salesmanId || req.body.salesman_id),
      vanId: req.body.vanId || req.body.van_id,
      businessDate: req.body.businessDate || req.body.business_date
    };

    const reconciliation = await stockLedgerService.createReconciliation(body, req.user);
    res.status(201).json(reconciliation);
  } catch (error) {
    console.error('Create reconciliation error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to create reconciliation', code: error.code, details: error.details });
  }
});

router.patch('/reconciliations/:id/approve', requirePermission(PERMISSIONS.STOCK_RECONCILE_APPROVE), async (req, res) => {
  try {
    if (!reconciliationApprovers.has(req.user?.role)) {
      return res.status(403).json({ error: 'Only admin, accountant or supervisor can approve counts' });
    }

    // Only the fields a client may set: never forward the whole body (it must not be able to switch the policy off).
    const reconciliation = await stockLedgerService.approveReconciliation(req.params.id, { varianceReason: req.body?.varianceReason, approvalReason: req.body?.approvalReason }, req.user);
    res.json(reconciliation);
  } catch (error) {
    console.error('Approve reconciliation error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to approve reconciliation', code: error.code });
  }
});

router.patch('/reconciliations/:id/reject', requirePermission(PERMISSIONS.STOCK_RECONCILE_APPROVE), async (req, res) => {
  try {
    if (!reconciliationApprovers.has(req.user?.role)) return res.status(403).json({ error: 'Only admin, accountant or supervisor can reject counts' });
    res.json(await stockLedgerService.rejectReconciliation(req.params.id, req.body, req.user));
  } catch (error) {
    console.error('Reject reconciliation error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to reject reconciliation', code: error.code });
  }
});

module.exports = router;
