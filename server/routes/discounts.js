const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');

// Get all discounts
router.get('/', async (req, res) => {
    try {
        const discounts = await db.prisma.discount.findMany({
            orderBy: { createdAt: 'desc' }
        });

        const result = discounts.map(d => ({
            id: d.id,
            name: d.name,
            type: d.type,
            value: parseFloat(d.value.toString()),
            applicable_level: d.applicableLevel,
            min_value: d.minValue ? parseFloat(d.minValue.toString()) : null,
            is_active: d.isActive,
            description: d.description
        }));

        res.json(result);
    } catch (error) {
        console.error('Get discounts error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get single discount
router.get('/:id', async (req, res) => {
    try {
        const discount = await db.prisma.discount.findUnique({
            where: { id: req.params.id }
        });

        if (!discount) {
            return res.status(404).json({ error: 'Discount not found' });
        }

        res.json({
            id: discount.id,
            name: discount.name,
            type: discount.type,
            value: parseFloat(discount.value.toString()),
            applicable_level: discount.applicableLevel,
            min_value: discount.minValue ? parseFloat(discount.minValue.toString()) : null,
            is_active: discount.isActive,
            description: discount.description
        });
    } catch (error) {
        console.error('Get discount error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Create discount
router.post('/', async (req, res) => {
    try {
        const { name, type, value, applicableLevel, minValue, description } = req.body || {};
        const v = Number(value); const mv = minValue === null || minValue === undefined || minValue === '' ? null : Number(minValue);
        if (typeof name !== 'string' || !name.trim() || typeof type !== 'string' || !type || typeof applicableLevel !== 'string' || !applicableLevel
            || !Number.isFinite(v) || v <= 0 || (type === 'percentage' && v > 100) || (mv !== null && (!Number.isFinite(mv) || mv < 0))) {
            return res.status(400).json({ error: 'name, type, applicableLevel and a positive value are required (percentage at most 100; minValue not negative)', code: 'INVALID_DISCOUNT' });
        }

        const discount = await db.prisma.discount.create({
            data: {
                name: name.trim(),
                type,
                value: v,
                applicableLevel,
                minValue: mv,
                description: description || null,
                isActive: true
            }
        });

        console.log(`✅ Discount created: ${name}`);
        res.status(201).json({ id: discount.id });
    } catch (error) {
        console.error('Create discount error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Update discount
router.put('/:id', async (req, res) => {
    try {
        const { name, type, value, applicableLevel, minValue, description, isActive } = req.body;

        const discount = await db.prisma.discount.update({
            where: { id: req.params.id },
            data: {
                name,
                type,
                value,
                applicableLevel,
                minValue,
                description,
                isActive
            }
        });
        res.json(discount);
    } catch (error) {
        console.error('Update discount error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Toggle discount active status
router.put('/:id/toggle', async (req, res) => {
    try {
        const discount = await db.prisma.discount.findUnique({ where: { id: req.params.id } });
        if (!discount) return res.status(404).json({ error: 'Discount not found' });

        const updated = await db.prisma.discount.update({
            where: { id: req.params.id },
            data: { isActive: !discount.isActive }
        });
        res.json(updated);
    } catch (error) {
        console.error('Toggle discount error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Delete discount
router.delete('/:id', async (req, res) => {
    try {
        await db.prisma.discount.delete({ where: { id: req.params.id } });
        res.json({ message: 'Discount deleted successfully' });
    } catch (error) {
        console.error('Delete discount error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;
