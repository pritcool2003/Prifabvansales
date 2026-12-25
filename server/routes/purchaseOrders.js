const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const requireRole = require('../middleware/requireRole');
const { pickFields } = require('../middleware/pickFields');
const SUPPLIER_FIELDS = ['name', 'email', 'phone', 'address', 'contactPerson', 'trn'];
const BUYERS = ['ADMIN', 'ACCOUNTANT', 'WAREHOUSE'];

// Get Suppliers
router.get('/suppliers', requireRole([...BUYERS, 'SUPERVISOR', 'AUDITOR']), async (req, res) => {
    try {
        const suppliers = await db.prisma.supplier.findMany();
        res.json(suppliers);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch suppliers' });
    }
});

// Create Supplier
router.post('/suppliers', requireRole(BUYERS), async (req, res) => {
    try {
        const data = pickFields(req.body, SUPPLIER_FIELDS);
        if (!String(data.name || '').trim()) return res.status(400).json({ error: 'Supplier name is required' });
        const supplier = await db.prisma.supplier.create({ data });
        res.json(supplier);
    } catch (error) {
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Failed to create supplier' });
    }
});

// Get Supplier by ID
router.get('/suppliers/:id', requireRole([...BUYERS, 'SUPERVISOR', 'AUDITOR']), async (req, res) => {
    try {
        const supplier = await db.prisma.supplier.findUnique({
            where: { id: req.params.id }
        });
        if (!supplier) {
            return res.status(404).json({ error: 'Supplier not found' });
        }
        res.json(supplier);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch supplier' });
    }
});

// Update Supplier
router.put('/suppliers/:id', requireRole(BUYERS), async (req, res) => {
    try {
        const supplier = await db.prisma.supplier.update({
            where: { id: req.params.id },
            data: pickFields(req.body, SUPPLIER_FIELDS)
        });
        res.json(supplier);
    } catch (error) {
        if (error.code === 'P2025') return res.status(404).json({ error: 'Supplier not found' });
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Failed to update supplier' });
    }
});

// Create Purchase Order
// Takeover: list purchase orders (the web page used to show hard-coded demo orders because no list endpoint existed).
router.get('/', requireRole([...BUYERS, 'SUPERVISOR', 'AUDITOR']), async (req, res) => {
  try {
    const where = {};
    if (typeof req.query.status === 'string' && req.query.status) where.status = req.query.status.toUpperCase();
    const take = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const skip = (Math.max(parseInt(req.query.page, 10) || 1, 1) - 1) * take;
    const [rows, total] = await Promise.all([
      db.prisma.purchaseOrder.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip, include: { supplier: { select: { id: true, name: true } }, _count: { select: { items: true, grns: true } } } }),
      db.prisma.purchaseOrder.count({ where })
    ]);
    res.setHeader('X-Total-Count', String(total));
    res.json(rows.map((po) => ({
      id: po.id, po_number: po.poNumber, supplier_id: po.supplierId, supplier_name: po.supplier?.name || null,
      order_date: po.createdAt.toISOString().split('T')[0], expected_delivery_date: po.expectedDate ? po.expectedDate.toISOString().split('T')[0] : null,
      total_amount: Number(po.totalAmount), status: po.status, items_count: po._count.items, grn_count: po._count.grns, notes: po.notes
    })));
  } catch (error) {
    console.error('List purchase orders error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/', requireRole(BUYERS), async (req, res) => {
    try {
        const { supplierId, expectedDate, notes, items } = req.body;
        if (!supplierId) return res.status(400).json({ error: 'Choose the supplier' });
        if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'Add at least one product' });
        for (const [i, item] of items.entries()) {
            item.quantity = Number(item.quantity); item.unitCost = Number(item.unitCost);
            if (!item.productId || !Number.isInteger(item.quantity) || item.quantity <= 0 || !(item.unitCost >= 0)) return res.status(400).json({ error: `Line ${i + 1}: check the product, quantity and cost` });
        }
        if (expectedDate && Number.isNaN(new Date(expectedDate).getTime())) return res.status(400).json({ error: 'The expected date is not valid' });
        const poNumber = await db.reserveDocumentNumber('PO');

        // Calculate total
        const totalAmount = items.reduce((sum, item) => sum + (item.quantity * item.unitCost), 0);

        const po = await db.prisma.purchaseOrder.create({
            data: {
                poNumber,
                supplierId,
                expectedDate: expectedDate ? new Date(expectedDate) : null,
                notes,
                totalAmount,
                status: 'PENDING',
                items: {
                    create: items.map(item => ({
                        productId: item.productId,
                        quantity: item.quantity,
                        unitCost: item.unitCost,
                        totalCost: item.quantity * item.unitCost
                    }))
                }
            },
            include: { items: true }
        });

        res.json(po);
    } catch (error) {
        console.error(error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Failed to create purchase order' });
    }
});

module.exports = router;
