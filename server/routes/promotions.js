const express = require('express');
const router = express.Router();
const db = require('../database');

// Get all promotions
router.get('/', async (req, res) => {
    try {
        const promotions = await db.prisma.promotion.findMany({
            orderBy: { createdAt: 'desc' }
        });

        const result = promotions.map(p => ({
            id: p.id,
            name: p.name,
            type: p.type,
            value: parseFloat(p.value.toString()),
            start_date: p.startDate.toISOString().split('T')[0],
            end_date: p.endDate.toISOString().split('T')[0],
            min_order_value: p.minOrderValue ? parseFloat(p.minOrderValue.toString()) : null,
            scope: p.scope,
            description: p.description,
            is_active: p.isActive
        }));

        res.json(result);
    } catch (error) {
        console.error('Get promotions error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get single promotion
router.get('/:id', async (req, res) => {
    try {
        const promotion = await db.prisma.promotion.findUnique({
            where: { id: req.params.id }
        });

        if (!promotion) {
            return res.status(404).json({ error: 'Promotion not found' });
        }

        res.json({
            id: promotion.id,
            name: promotion.name,
            type: promotion.type,
            value: parseFloat(promotion.value.toString()),
            start_date: promotion.startDate.toISOString().split('T')[0],
            end_date: promotion.endDate.toISOString().split('T')[0],
            min_order_value: promotion.minOrderValue ? parseFloat(promotion.minOrderValue.toString()) : null,
            scope: promotion.scope,
            description: promotion.description,
            is_active: promotion.isActive
        });
    } catch (error) {
        console.error('Get promotion error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Create promotion
router.post('/', async (req, res) => {
    try {
        const { name, type, value, startDate, endDate, minOrderValue, scope, description } = req.body || {};
        const v = Number(value); const mv = minOrderValue === null || minOrderValue === undefined || minOrderValue === '' ? null : Number(minOrderValue);
        const sd = new Date(startDate); const ed = new Date(endDate);
        if (typeof name !== 'string' || !name.trim() || typeof type !== 'string' || !type || typeof scope !== 'string' || !scope || !Number.isFinite(v) || v <= 0
            || Number.isNaN(sd.getTime()) || Number.isNaN(ed.getTime()) || ed < sd || (mv !== null && (!Number.isFinite(mv) || mv < 0))) {
            return res.status(400).json({ error: 'name, type, scope, a positive value and valid startDate <= endDate are required', code: 'INVALID_PROMOTION' });
        }

        const promotion = await db.prisma.promotion.create({
            data: {
                name: name.trim(),
                type,
                value: v,
                startDate: sd,
                endDate: ed,
                minOrderValue: mv,
                scope,
                description,
                isActive: true
            }
        });

        console.log(`✅ Promotion created: ${name}`);
        res.status(201).json({ id: promotion.id });
    } catch (error) {
        console.error('Create promotion error:', error);
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
});

// Update promotion
router.put('/:id', async (req, res) => {
    try {
        const { name, type, value, startDate, endDate, minOrderValue, scope, description, isActive } = req.body;

        const promotion = await db.prisma.promotion.update({
            where: { id: req.params.id },
            data: {
                name,
                type,
                value,
                startDate: startDate ? new Date(startDate) : undefined,
                endDate: endDate ? new Date(endDate) : undefined,
                minOrderValue,
                scope,
                description,
                isActive
            }
        });
        res.json(promotion);
    } catch (error) {
        console.error('Update promotion error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Toggle promotion active status
router.put('/:id/toggle', async (req, res) => {
    try {
        const promotion = await db.prisma.promotion.findUnique({ where: { id: req.params.id } });
        if (!promotion) return res.status(404).json({ error: 'Promotion not found' });

        const updated = await db.prisma.promotion.update({
            where: { id: req.params.id },
            data: { isActive: !promotion.isActive }
        });
        res.json(updated);
    } catch (error) {
        console.error('Toggle promotion error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Delete promotion
router.delete('/:id', async (req, res) => {
    try {
        await db.prisma.promotion.delete({ where: { id: req.params.id } });
        res.json({ message: 'Promotion deleted successfully' });
    } catch (error) {
        console.error('Delete promotion error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;
