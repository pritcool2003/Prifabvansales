const express = require('express');
const router = express.Router();
const db = require('../database');
const engine = require('../services/promotionEngine');

// Takeover: rule fields used by the server and the device (see services/promotionEngine.js), validated on create and update.
function ruleData(b, { partial }) {
    const out = {}; const bad = (m) => { const e = new Error(m); e.statusCode = 400; e.code = 'INVALID_PROMOTION'; throw e; };
    const has = (k) => b[k] !== undefined;
    const ids = (k) => { if (!has(k)) return; if (!Array.isArray(b[k]) || b[k].some((x) => typeof x !== 'string' || !x)) bad(`${k} must be a list of ids`); out[k] = [...new Set(b[k])]; };
    const n = (k, { int = false, max = 1e8 } = {}) => { if (!has(k)) return; if (b[k] === null || b[k] === '') { out[k] = null; return; } const v = Number(b[k]); if (!Number.isFinite(v) || v < 0 || v >= max || (int && !Number.isInteger(v))) bad(`${k} is not a valid ${int ? 'whole number' : 'amount'}`); out[k] = v; };
    ids('productIds'); ids('categoryIds'); ids('customerIds');
    n('priority', { int: true, max: 1e6 }); n('minQty', { int: true }); n('minAmount'); n('discountPercent', { max: 100.01 }); n('discountAmount'); n('freeQuantity', { int: true });
    if (has('freeProductId')) out.freeProductId = b.freeProductId || null;
    if (out.discountPercent !== undefined && out.discountPercent !== null && out.discountPercent > 100) bad('discountPercent must be at most 100');
    if (!partial || has('type')) {
        const t = engine.normalizeType(b.type);
        if (!t) bad('type must be PERCENTAGE, FIXED or BOGO (or the legacy percentage_discount / fixed_amount_discount)');
        if (t === 'BOGO' && !(Number(b.minQty ?? 0) >= 1)) bad('BOGO needs minQty >= 1 (units to buy per free set)');
    }
    return out;
}
async function assertRefs(rule) {
    const bad = (m) => { const e = new Error(m); e.statusCode = 400; e.code = 'INVALID_PROMOTION'; throw e; };
    const check = async (model, list, label) => { if (list && list.length && (await db.prisma[model].count({ where: { id: { in: list } } })) !== list.length) bad(`unknown ${label}`); };
    await check('product', rule.productIds, 'productIds'); await check('category', rule.categoryIds, 'categoryIds'); await check('customer', rule.customerIds, 'customerIds');
    if (rule.freeProductId) await check('product', [rule.freeProductId], 'freeProductId');
}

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
            is_active: p.isActive,
            rule: engine.serialize(p)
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
            is_active: promotion.isActive,
            rule: engine.serialize(promotion)
        });
    } catch (error) {
        console.error('Get promotion error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Create promotion
router.post('/', async (req, res) => {
    try {
        const { name, type, startDate, endDate, minOrderValue, description } = req.body || {};
        const scope = req.body?.scope || 'all_products';
        const bogo = engine.normalizeType(type) === 'BOGO';
        const rawValue = req.body?.value ?? req.body?.discountPercent ?? req.body?.discountAmount ?? (bogo ? 0 : undefined);
        const v = rawValue === undefined || rawValue === null || rawValue === '' ? NaN : Number(rawValue); const mv = minOrderValue === null || minOrderValue === undefined || minOrderValue === '' ? null : Number(minOrderValue);
        const sd = new Date(startDate); const ed = new Date(endDate);
        if (typeof name !== 'string' || !name.trim() || typeof type !== 'string' || !type || typeof scope !== 'string' || !scope || !Number.isFinite(v) || (v <= 0 && !bogo)
            || Number.isNaN(sd.getTime()) || Number.isNaN(ed.getTime()) || ed < sd || (mv !== null && (!Number.isFinite(mv) || mv < 0))) {
            return res.status(400).json({ error: 'name, type, scope, a positive value and valid startDate <= endDate are required', code: 'INVALID_PROMOTION' });
        }

        const rule = ruleData(req.body, { partial: false });
        await assertRefs(rule);
        const promotion = await db.prisma.promotion.create({
            data: {
                ...rule,
                name: name.trim(),
                type,
                value: Number.isFinite(v) ? v : 0,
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
        if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code });
        console.error('Create promotion error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Update promotion
router.put('/:id', async (req, res) => {
    try {
        const { name, type, value, startDate, endDate, minOrderValue, scope, description, isActive } = req.body || {};
        const rule = ruleData(req.body || {}, { partial: true });
        await assertRefs(rule);
        if (!(await db.prisma.promotion.findUnique({ where: { id: req.params.id }, select: { id: true } }))) return res.status(404).json({ error: 'Promotion not found' });

        const promotion = await db.prisma.promotion.update({
            where: { id: req.params.id },
            data: {
                ...rule,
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
        if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code });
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
