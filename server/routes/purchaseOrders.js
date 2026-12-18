const express = require('express');
const router = express.Router();
const db = require('../database');
const requireRole = require('../middleware/requireRole');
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
        const supplier = await db.prisma.supplier.create({ data: req.body });
        res.json(supplier);
    } catch (error) {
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
            data: req.body
        });
        res.json(supplier);
    } catch (error) {
        res.status(500).json({ error: 'Failed to update supplier' });
    }
});

// Create Purchase Order
router.post('/', requireRole(BUYERS), async (req, res) => {
    try {
        const { supplierId, expectedDate, notes, items } = req.body;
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
        res.status(500).json({ error: 'Failed to create purchase order' });
    }
});

module.exports = router;
