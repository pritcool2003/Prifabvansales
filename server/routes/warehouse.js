const express = require('express');
const router = express.Router();
const db = require('../database');
const requireRole = require('../middleware/requireRole');
const inventory = require('../services/inventoryService');
const auditService = require('../services/auditService');

const OFFICE = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE', 'AUDITOR'];
const STOREKEEPERS = ['ADMIN', 'ACCOUNTANT', 'WAREHOUSE'];

const fail = (res, error, label) => {
  if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code, details: error.details });
  console.error(`${label} error:`, error);
  return res.status(500).json({ error: `Failed: ${label}` });
};

// Get All Warehouses
router.get('/', requireRole(OFFICE), async (req, res) => {
  try {
    res.json(await db.prisma.warehouse.findMany());
  } catch (error) { fail(res, error, 'fetch warehouses'); }
});

// Create Warehouse
router.post('/', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { name, location } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    const warehouse = await db.prisma.$transaction(async (tx) => {
      const created = await tx.warehouse.create({ data: { name: String(name).trim(), location } });
      await auditService.record({ prisma: tx, actor: req, entity: 'Warehouse', entityId: created.id, action: 'WAREHOUSE_CREATED', details: { name: created.name } });
      return created;
    });
    res.status(201).json(warehouse);
  } catch (error) { fail(res, error, 'create warehouse'); }
});

// Get Warehouse Stock (batch / expiry / status aware)
router.get('/:id/stock', requireRole(OFFICE), async (req, res) => {
  try {
    const stocks = await db.prisma.warehouseStock.findMany({
      where: { warehouseId: req.params.id, ...(req.query.status ? { stockStatus: String(req.query.status).toUpperCase() } : {}) },
      include: { product: true },
      orderBy: [{ expiryDate: 'asc' }]
    });
    res.json(stocks);
  } catch (error) { fail(res, error, 'fetch stock'); }
});

// Create Stock Transfer (PENDING). Items: { productId, quantity, batchKey? }
router.post('/transfer', requireRole(STOREKEEPERS), async (req, res) => {
  try {
    res.status(201).json(await inventory.createWarehouseTransfer(req.body, req.user));
  } catch (error) { fail(res, error, 'create transfer'); }
});

// Legacy status endpoint, now mapped onto the controlled lifecycle:
// APPROVED -> approve, SHIPPED/IN_TRANSIT -> dispatch, RECEIVED -> receive, REJECTED/CANCELLED -> close.
router.put('/transfer/:id/status', requireRole(STOREKEEPERS.concat('SUPERVISOR')), async (req, res) => {
  try {
    const status = String(req.body.status || '').toUpperCase();
    const { id } = req.params;
    switch (status) {
      case 'APPROVED':
        return res.json(await inventory.approveWarehouseTransfer(id, req.user));
      case 'SHIPPED':
      case 'IN_TRANSIT':
        return res.json(await inventory.dispatchWarehouseTransfer(id, req.user));
      case 'RECEIVED':
      case 'PARTIALLY_RECEIVED':
        return res.json(await inventory.receiveWarehouseTransfer(id, req.body, req.user));
      case 'REJECTED':
      case 'CANCELLED':
        return res.json(await inventory.rejectOrCancelWarehouseTransfer(id, status, req.body.reason, req.user));
      default:
        return res.status(400).json({ error: 'Unsupported transfer status', code: 'INVALID_STATUS' });
    }
  } catch (error) { fail(res, error, 'update transfer'); }
});

module.exports = router;
