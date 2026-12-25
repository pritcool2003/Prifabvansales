const express = require('express');
const db = require('../database');
const requirePermission = require('../middleware/requirePermission');
const requireRole = require('../middleware/requireRole');
const { PERMISSIONS } = require('../services/permissionMatrix');
const inventory = require('../services/inventoryService');
const ledger = require('../services/stockLedgerService');
const fulfillment = require('../services/fulfillmentService');
const orderService = require('../services/orderService');
const settingsService = require('../services/settingsService');
const openingBalances = require('../services/openingBalanceService');
const auditService = require('../services/auditService');

const router = express.Router();
const stockConflicts = require('../services/stockConflictService');
const backorders = require('../services/backorderService');

const OFFICE = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE'];
const APPROVERS = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'];
const STOREKEEPERS = ['ADMIN', 'ACCOUNTANT', 'WAREHOUSE'];

const handle = (label, fn) => async (req, res) => {
  try {
    const clientRequestId = req.get('x-client-request-id') || req.get('x-idempotency-key');
    if (clientRequestId && req.body && typeof req.body === 'object' && !req.body.clientRequestId) req.body.clientRequestId = clientRequestId;
    const result = await fn(req, res);
    if (!res.headersSent) res.status(req.method === 'POST' ? 201 : 200).json(result);
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code, details: error.details });
    console.error(`${label} error:`, error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

/* ---- read side ---- */
/* ---- offline stock conflicts (supervisor resolution) ---- */
router.get('/stock-conflicts', requireRole([...APPROVERS, 'AUDITOR']), handle('List stock conflicts', (req) => stockConflicts.list({ status: req.query.status, limit: req.query.limit })));
router.post('/stock-conflicts/:id/override', requireRole(APPROVERS), handle('Approve stock override', (req) => stockConflicts.approveOverride(req.params.id, req.body?.reason, req.user)));
router.post('/stock-conflicts/:id/reject', requireRole(APPROVERS), handle('Reject stock conflict', (req) => stockConflicts.reject(req.params.id, req.body?.reason, req.user)));

/* ---- back-orders (partial fulfilment shortfall) ---- */
router.get('/backorders', requireRole([...OFFICE, 'AUDITOR']), handle('List back-orders', (req) => backorders.list({ status: req.query.status })));
router.post('/backorders/:orderId/create-order', requireRole(APPROVERS), handle('Create back-order follow-up', (req) => backorders.createFollowUpOrder(req.params.orderId, req.user)));
router.post('/backorders/:orderId/cancel', requireRole(APPROVERS), handle('Cancel back-order', (req) => backorders.cancel(req.params.orderId, req.body?.reason, req.user)));

router.get('/integrity', requirePermission(PERMISSIONS.REPORT_STOCK_VARIANCE), handle('Integrity', (req) => ledger.verifyInventoryIntegrity(db.prisma, { productId: req.query.product_id, limit: req.query.limit, offset: req.query.offset })));

router.get('/warehouse-stock', requirePermission(PERMISSIONS.STOCK_VIEW), requireRole([...OFFICE, 'AUDITOR']), handle('Warehouse stock', async (req, res) => {
  // Paged (M4.8: the unpaged list was 11 MB / 3.2 s at 30k rows). X-Total-Count carries the full count.
  const where = { ...(req.query.warehouse_id ? { warehouseId: req.query.warehouse_id } : {}), ...(req.query.product_id ? { productId: req.query.product_id } : {}), ...(req.query.status ? { stockStatus: String(req.query.status).toUpperCase() } : {}) };
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 1000);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const [rows, total] = await Promise.all([
    db.prisma.warehouseStock.findMany({
      where,
      include: { product: { select: { id: true, name: true, itemCode: true } }, warehouse: { select: { id: true, name: true } } },
      orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit
    }),
    db.prisma.warehouseStock.count({ where })
  ]);
  res.set('X-Total-Count', String(total));
  return rows;
}));

router.get('/grn', requirePermission(PERMISSIONS.STOCK_VIEW), requireRole([...OFFICE, 'AUDITOR']), handle('List GRN', () =>
  db.prisma.grn.findMany({ include: { items: { include: { product: { select: { name: true, itemCode: true } } } }, warehouse: { select: { name: true } }, supplier: { select: { name: true } } }, orderBy: { receivedAt: 'desc' }, take: 200 })));

/* ---- GRN & adjustments ---- */
router.post('/grn', requirePermission(PERMISSIONS.STOCK_ADJUST), handle('Post GRN', (req) => inventory.postGrn(req.body, req.user)));
router.post('/adjustments/warehouse', requirePermission(PERMISSIONS.STOCK_ADJUST), handle('Warehouse adjustment', (req) => inventory.adjustWarehouse(req.body, req.user)));
router.post('/adjustments/van', requirePermission(PERMISSIONS.STOCK_ADJUST), handle('Van adjustment', (req) => inventory.adjustVan(req.body, req.user)));

/* ---- load requests ---- */
router.get('/load-requests', requireRole([...OFFICE, 'SALESMAN']), handle('List load requests', (req) =>
  db.prisma.loadRequest.findMany({
    where: { ...(req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {}), ...(req.query.status ? { status: String(req.query.status).toUpperCase() } : {}) },
    include: { items: { include: { product: { select: { name: true, itemCode: true } } } }, salesman: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 200
  })));
router.post('/load-requests', requireRole([...OFFICE, 'SALESMAN']), handle('Create load request', (req) => inventory.createLoadRequest(req.body, req.user)));
router.post('/load-requests/:id/approve', requireRole(APPROVERS), handle('Approve load request', (req) => inventory.approveLoadRequest(req.params.id, req.body || {}, req.user), { status: 200 }));
router.post('/load-requests/:id/issue', requireRole(STOREKEEPERS), handle('Issue load request', (req) => inventory.issueLoadRequest(req.params.id, req.body || {}, req.user)));
router.post('/load-requests/:id/reject', requireRole(APPROVERS), handle('Reject load request', (req) => inventory.closeLoadRequest(req.params.id, 'REJECTED', req.body?.reason, req.user)));
router.post('/load-requests/:id/cancel', requireRole([...OFFICE, 'SALESMAN']), handle('Cancel load request', async (req) => {
  if (req.user.role === 'SALESMAN') {
    const lr = await db.prisma.loadRequest.findFirst({ where: { id: req.params.id, salesmanId: req.user.userId }, select: { id: true } });
    if (!lr) { const e = new Error('Load request not found'); e.statusCode = 404; throw e; }
  }
  return inventory.closeLoadRequest(req.params.id, 'CANCELLED', req.body?.reason, req.user);
}));

/* ---- warehouse transfers ---- */
router.get('/warehouse-transfers', requirePermission(PERMISSIONS.STOCK_VIEW), requireRole([...OFFICE, 'AUDITOR']), handle('List warehouse transfers', () => inventory.listWarehouseTransfers()));
router.get('/warehouse-transfers/:id', requirePermission(PERMISSIONS.STOCK_VIEW), requireRole([...OFFICE, 'AUDITOR']), handle('Get warehouse transfer', (req) => inventory.getWarehouseTransfer(req.params.id))); // M4.4.4
router.post('/warehouse-transfers', requirePermission(PERMISSIONS.STOCK_ADJUST), handle('Create warehouse transfer', (req) => inventory.createWarehouseTransfer(req.body, req.user)));
router.post('/warehouse-transfers/:id/approve', requireRole(APPROVERS), handle('Approve transfer', (req) => inventory.approveWarehouseTransfer(req.params.id, req.user)));
router.post('/warehouse-transfers/:id/reject', requireRole(APPROVERS), handle('Reject transfer', (req) => inventory.rejectOrCancelWarehouseTransfer(req.params.id, 'REJECTED', req.body?.reason, req.user)));
router.post('/warehouse-transfers/:id/cancel', requirePermission(PERMISSIONS.STOCK_ADJUST), handle('Cancel transfer', (req) => inventory.rejectOrCancelWarehouseTransfer(req.params.id, 'CANCELLED', req.body?.reason, req.user)));
router.post('/warehouse-transfers/:id/dispatch', requirePermission(PERMISSIONS.STOCK_ADJUST), handle('Dispatch transfer', (req) => inventory.dispatchWarehouseTransfer(req.params.id, req.user)));
router.post('/warehouse-transfers/:id/receive', requirePermission(PERMISSIONS.STOCK_ADJUST), handle('Receive transfer', (req) => inventory.receiveWarehouseTransfer(req.params.id, req.body || {}, req.user)));
router.post('/warehouse-transfers/:id/resolve', requireRole(['ADMIN', 'ACCOUNTANT']), handle('Resolve transfer', (req) => inventory.resolveWarehouseTransfer(req.params.id, req.body || {}, req.user)));

/* ---- van unload ---- */
router.post('/unload', requireRole([...STOREKEEPERS, 'SALESMAN', 'SUPERVISOR']), handle('Unload van', (req) => inventory.unloadVan(req.body, req.user)));

/* ---- returns: financial approval, then physical inspection ---- */
router.post('/returns/:id/approve', requirePermission(PERMISSIONS.RETURN_APPROVE), handle('Approve return', (req) => inventory.approveSalesReturn(req.params.id, 'APPROVED', req.user)));
router.post('/returns/:id/reject', requirePermission(PERMISSIONS.RETURN_APPROVE), handle('Reject return', (req) => inventory.approveSalesReturn(req.params.id, 'REJECTED', req.user)));
router.post('/returns/:id/inspect', requirePermission(PERMISSIONS.STOCK_ADJUST), handle('Inspect return', (req) => inventory.inspectSalesReturn(req.params.id, req.body || {}, req.user)));


/* ---- warehouse allocation configuration ---- */
router.get('/settings/allocation', requireRole([...OFFICE, 'AUDITOR']), handle('Get allocation settings', () => settingsService.get('inventory.allocation')));
router.put('/settings/allocation', requireRole(['ADMIN']), handle('Set allocation settings', (req, res) => settingsService.set('inventory.allocation', req.body || {}, req.user).then((v) => { res.json(v); })));

router.get('/territories', requireRole([...OFFICE, 'AUDITOR']), handle('List territories', () =>
  db.prisma.territory.findMany({ include: { defaultWarehouse: { select: { id: true, name: true } } }, orderBy: { name: 'asc' } })));
router.put('/territories/:id/warehouse', requireRole(['ADMIN', 'ACCOUNTANT']), handle('Set territory warehouse', async (req, res) => {
  const warehouseId = req.body?.warehouseId || null;
  if (warehouseId && !(await db.prisma.warehouse.findUnique({ where: { id: warehouseId }, select: { id: true } }))) { const e = new Error('Warehouse not found'); e.statusCode = 404; throw e; }
  const updated = await db.prisma.$transaction(async (tx) => {
    if (!(await tx.territory.findUnique({ where: { id: req.params.id }, select: { id: true } }))) { const e = new Error('Territory not found'); e.statusCode = 404; throw e; }
    const t = await tx.territory.update({ where: { id: req.params.id }, data: { defaultWarehouseId: warehouseId } });
    await auditService.record({ prisma: tx, actor: req, entity: 'Territory', entityId: t.id, action: 'TERRITORY_WAREHOUSE_SET', details: { warehouseId } });
    return t;
  });
  res.json(updated);
}));

/* ---- office / pre-sales order fulfilment: approve -> allocate -> pick -> deliver ---- */
router.post('/orders/:id/approve', requireRole(APPROVERS), handle('Approve order', async (req, res) => {
  const o = req.body || {};
  const order = await orderService.confirmOrder(req.params.id, req.user, { warehouseId: o.warehouseId, reason: o.reason, allowSplit: o.allowSplit, allowPartial: o.allowPartial, allocateLater: o.allocateLater });
  res.json({ order, fulfillment: await fulfillment.getFulfillment(req.params.id) });
}));
router.post('/orders/:id/allocate', requireRole(OFFICE), handle('Allocate order', (req, res) => fulfillment.allocate(req.params.id, req.body || {}, req.user).then((r) => { res.status(201).json(r); })));
router.post('/orders/:id/pick', requireRole(STOREKEEPERS), handle('Pick order', (req) => fulfillment.pick(req.params.id, req.body || {}, req.user)));
router.post('/orders/:id/deliver', requireRole([...STOREKEEPERS, 'SUPERVISOR']), handle('Deliver order', (req) => fulfillment.deliver(req.params.id, req.body || {}, req.user)));
router.post('/orders/:id/release', requireRole(OFFICE), handle('Release allocation', (req) => fulfillment.cancelFulfillment(req.params.id, req.body?.reason, req.user)));
router.get('/orders/:id/fulfillment', requireRole([...OFFICE, 'AUDITOR']), handle('Get fulfilment', (req) => fulfillment.getFulfillment(req.params.id)));
router.get('/fulfillments', requireRole([...OFFICE, 'AUDITOR']), handle('List fulfilments', (req) =>
  db.prisma.orderFulfillment.findMany({
    where: req.query.status ? { status: String(req.query.status).toUpperCase() } : { status: { in: ['ALLOCATED', 'PICKED'] } },
    include: { order: { select: { orderNumber: true, customer: { select: { name: true } }, orderType: true } }, lines: true }, orderBy: { allocatedAt: 'desc' }, take: 200
  })));

router.get('/orders-queue', requireRole([...OFFICE, 'AUDITOR']), handle('Orders queue', () =>
  db.prisma.order.findMany({
    where: { deletedAt: null, orderType: { not: 'VAN_SALE' }, status: { in: ['PENDING', 'CONFIRMED', 'DISPATCHED'] } },
    include: { customer: { select: { name: true } }, orderItems: { include: { product: { select: { name: true } } } }, fulfillment: { include: { lines: { include: { product: { select: { name: true } }, warehouse: { select: { name: true } } } } } } },
    orderBy: { createdAt: 'desc' }, take: 200
  })));

/* ---- opening balances ---- */
router.get('/opening-balances/template', requireRole([...OFFICE, 'AUDITOR']), (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="opening_balance_template.csv"');
  res.send(openingBalances.csvTemplate());
});
router.get('/opening-balances', requireRole([...OFFICE, 'AUDITOR']), handle('List opening balances', (req) => openingBalances.list(req.query)));
router.post('/opening-balances', requireRole(STOREKEEPERS), handle('Create opening balance', (req) => openingBalances.create(req.body || {}, req.user)));
router.post('/opening-balances/:id/submit', requireRole(STOREKEEPERS), handle('Submit opening balance', (req) => openingBalances.submit(req.params.id, req.user)));
router.post('/opening-balances/:id/approve', requireRole(['ADMIN', 'ACCOUNTANT']), handle('Approve opening balance', (req) => openingBalances.approve(req.params.id, req.user)));
router.post('/opening-balances/:id/reject', requireRole(['ADMIN', 'ACCOUNTANT']), handle('Reject opening balance', (req) => openingBalances.reject(req.params.id, req.body?.reason, req.user)));

module.exports = router;
