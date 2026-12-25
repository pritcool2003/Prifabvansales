const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const { executeIdempotent } = require('../services/idempotencyService');
const db = require('../database');
const requireRole = require('../middleware/requireRole');
const inventory = require('../services/inventoryService');

router.use(requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE', 'SALESMAN', 'AUDITOR']));
const mine = (req) => (req.user.role === 'SALESMAN' ? { OR: [{ fromSalesmanId: req.user.userId }, { toSalesmanId: req.user.userId }] } : {});

// Get all stock transfers
router.get('/', async (req, res) => {
    try {
        const transfers = await db.prisma.vanTransfer.findMany({
            where: mine(req),
            orderBy: { createdAt: 'desc' },
            include: {
                fromSalesman: { select: { id: true, name: true } },
                toSalesman: { select: { id: true, name: true } },
                approvedBy: { select: { id: true, name: true } },
                items: {
                    include: {
                        product: { select: { id: true, name: true, itemCode: true } }
                    }
                }
            }
        });

        // Transform data for frontend
        const result = transfers.map(t => ({
            id: t.id,
            transfer_number: t.transferNumber,
            from_salesman_id: t.fromSalesmanId,
            from_salesman_name: t.fromSalesman?.name || 'Unknown',
            to_salesman_id: t.toSalesmanId,
            to_salesman_name: t.toSalesman?.name || 'Unknown',
            status: t.status,
            reason: t.reason,
            approved_by_id: t.approvedById,
            approved_by_name: t.approvedBy?.name,
            date_initiated: t.createdAt.toISOString(),
            date_completed: t.dateCompleted?.toISOString(),
            items: t.items.map(item => ({
                id: item.id,
                product_id: item.productId,
                product_name: item.product?.name || 'Unknown',
                product_sku: item.product?.itemCode || '',
                quantity: item.quantity
            }))
        }));

        res.json(result);
    } catch (error) {
        console.error('Get stock transfers error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get single stock transfer
router.get('/:id', async (req, res) => {
    try {
        const transfer = await db.prisma.vanTransfer.findFirst({
            where: { id: req.params.id, ...mine(req) },
            include: {
                fromSalesman: { select: { id: true, name: true } },
                toSalesman: { select: { id: true, name: true } },
                approvedBy: { select: { id: true, name: true } },
                items: {
                    include: {
                        product: { select: { id: true, name: true, itemCode: true } }
                    }
                }
            }
        });

        if (!transfer) {
            return res.status(404).json({ error: 'Transfer not found' });
        }

        res.json({
            id: transfer.id,
            transfer_number: transfer.transferNumber,
            from_salesman_id: transfer.fromSalesmanId,
            from_salesman_name: transfer.fromSalesman?.name || 'Unknown',
            to_salesman_id: transfer.toSalesmanId,
            to_salesman_name: transfer.toSalesman?.name || 'Unknown',
            status: transfer.status,
            reason: transfer.reason,
            approved_by_id: transfer.approvedById,
            approved_by_name: transfer.approvedBy?.name,
            date_initiated: transfer.createdAt.toISOString(),
            date_completed: transfer.dateCompleted?.toISOString(),
            items: transfer.items.map(item => ({
                id: item.id,
                product_id: item.productId,
                product_name: item.product?.name || 'Unknown',
                product_sku: item.product?.itemCode || '',
                quantity: item.quantity
            }))
        });
    } catch (error) {
        console.error('Get stock transfer error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Create stock transfer (salesmen can only raise transfers out of their own van)
router.post('/', async (req, res) => {
    try {
        // Takeover: retry-safe with a clientRequestId / Idempotency-Key (one transfer per key and body).
        const result = await executeIdempotent({ req, entityType: 'vanTransfers', action: 'create', handler: () => inventory.createVanTransfer(req.body, req.user) });
        res.status(result.statusCode).json(result.body);
    } catch (error) {
        console.error('Create stock transfer error:', error);
        if (dbErrors(res, error)) return;
        res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', code: error.code });
    }
});

const decide = (decision) => async (req, res) => {
    try {
        res.json(await inventory.decideVanTransfer(req.params.id, decision, req.user));
    } catch (error) {
        console.error(`${decision} stock transfer error:`, error);
        if (dbErrors(res, error)) return;
        res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', code: error.code });
    }
};

// Approve / reject (supervisor level; cannot approve a transfer out of your own van)
router.put('/:id/approve', requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR']), decide('APPROVED'));
router.put('/:id/reject', requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR']), decide('REJECTED'));

// Complete transfer: only APPROVED transfers, exactly once (row-locked)
router.put('/:id/complete', requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE']), async (req, res) => {
    try {
        res.json(await inventory.completeVanTransfer(req.params.id, req.user));
    } catch (error) {
        console.error('Complete stock transfer error:', error);
        if (dbErrors(res, error)) return;
        res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', code: error.code });
    }
});

// Update transfer (only if pending)
router.put('/:id', requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR']), async (req, res) => {
    try {
        const { id } = req.params;
        const { fromSalesmanId, toSalesmanId, reason, items } = req.body;

        // First check if transfer is pending
        const existing = await db.prisma.vanTransfer.findUnique({
            where: { id }
        });

        if (!existing) {
            return res.status(404).json({ error: 'Transfer not found' });
        }

        if (existing.status !== 'PENDING') {
            return res.status(400).json({ error: 'Can only edit pending transfers' });
        }

        // Delete existing items and create new ones
        await db.prisma.vanTransferItem.deleteMany({
            where: { vanTransferId: id }
        });

        const transfer = await db.prisma.vanTransfer.update({
            where: { id },
            data: {
                fromSalesmanId,
                toSalesmanId,
                reason,
                items: {
                    create: items.map(item => ({
                        productId: item.productId,
                        quantity: item.quantity
                    }))
                }
            },
            include: {
                fromSalesman: { select: { id: true, name: true } },
                toSalesman: { select: { id: true, name: true } },
                items: {
                    include: {
                        product: { select: { id: true, name: true, itemCode: true } }
                    }
                }
            }
        });

        console.log(`✅ Stock transfer updated: ${transfer.transferNumber}`);
        res.json(transfer);
    } catch (error) {
        console.error('Update stock transfer error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Delete transfer (only if pending)
router.delete('/:id', requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR']), async (req, res) => {
    try {
        const { id } = req.params;

        const existing = await db.prisma.vanTransfer.findUnique({
            where: { id }
        });

        if (!existing) {
            return res.status(404).json({ error: 'Transfer not found' });
        }

        if (existing.status !== 'PENDING') {
            return res.status(400).json({ error: 'Can only delete pending transfers' });
        }

        await db.prisma.vanTransfer.delete({
            where: { id }
        });

        console.log(`✅ Stock transfer deleted: ${existing.transferNumber}`);
        res.json({ message: 'Transfer deleted successfully' });
    } catch (error) {
        console.error('Delete stock transfer error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;
