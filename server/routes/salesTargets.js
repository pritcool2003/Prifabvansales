const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const targetService = require('../services/targetService');
const { v4: uuidv4 } = require('uuid');

// Get all sales targets, with real achievement (competitor coverage 2026-12-24; the actuals used to be placeholder zeros).
router.get('/', async (req, res) => {
    try {
        const targets = await db.prisma.salesTarget.findMany({
            include: targetService.targetInclude,
            orderBy: [
                { targetPeriodYear: 'desc' },
                { targetPeriodMonth: 'desc' }
            ],
            take: 500
        });

        const formattedTargets = [];
        for (const target of targets) {
            const a = await targetService.achievementFor(target);
            formattedTargets.push({
                id: target.id,
                salesman_id: target.salesmanId,
                salesman_name: target.salesman.name,
                target_period_month: target.targetPeriodMonth,
                target_period_year: target.targetPeriodYear,
                sales_target_amount: parseFloat(target.salesTargetAmount),
                collection_target_amount: parseFloat(target.collectionTargetAmount),
                sales_commission_rate_percentage: target.salesCommissionRatePercentage ? parseFloat(target.salesCommissionRatePercentage) : null,
                collection_commission_rate_percentage: target.collectionCommissionRatePercentage ? parseFloat(target.collectionCommissionRatePercentage) : null,
                notes: target.notes,
                actual_sales: a.actualSales,
                actual_collections: a.actualCollections,
                sales_achievement_percentage: a.salesAchievementPercentage ?? 0,
                collection_achievement_percentage: a.collectionAchievementPercentage ?? 0,
                lines: a.lines
            });
        }

        res.json(formattedTargets);
    } catch (error) {
        console.error('Get sales targets error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Customer-wise and item-wise target lines (replace the whole set) and detailed achievement
router.put('/:id/lines', async (req, res) => {
    try {
        const target = await targetService.replaceLines(req.params.id, req.body?.lines, req.user);
        res.json({ target: targetService.serialize(target), achievement: await targetService.achievementFor(target) });
    } catch (error) {
        if (error instanceof targetService.TargetError) return res.status(error.statusCode).json({ error: error.message, code: error.code });
        console.error('Replace target lines error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.get('/:id/achievement', async (req, res) => {
    try {
        const target = await db.prisma.salesTarget.findUnique({ where: { id: req.params.id }, include: targetService.targetInclude });
        if (!target) return res.status(404).json({ error: 'Target not found', code: 'TARGET_NOT_FOUND' });
        res.json({ target: targetService.serialize(target), achievement: await targetService.achievementFor(target) });
    } catch (error) {
        console.error('Target achievement error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Create a new sales target
router.post('/', async (req, res) => {
    try {
        const {
            salesman_id,
            target_period_month,
            target_period_year,
            sales_target_amount,
            collection_target_amount,
            sales_commission_rate_percentage,
            collection_commission_rate_percentage,
            notes
        } = req.body;

        // Validation
        if (!salesman_id || !target_period_month || !target_period_year || !sales_target_amount || !collection_target_amount) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        // Check for existing target
        const existingTarget = await db.prisma.salesTarget.findUnique({
            where: {
                salesmanId_targetPeriodMonth_targetPeriodYear: {
                    salesmanId: salesman_id,
                    targetPeriodMonth: parseInt(target_period_month),
                    targetPeriodYear: parseInt(target_period_year)
                }
            }
        });

        if (existingTarget) {
            return res.status(400).json({ error: 'Target already exists for this salesman and period' });
        }

        const target = await db.prisma.salesTarget.create({
            data: {
                id: uuidv4(),
                salesmanId: salesman_id,
                targetPeriodMonth: parseInt(target_period_month),
                targetPeriodYear: parseInt(target_period_year),
                salesTargetAmount: parseFloat(sales_target_amount),
                collectionTargetAmount: parseFloat(collection_target_amount),
                salesCommissionRatePercentage: sales_commission_rate_percentage ? parseFloat(sales_commission_rate_percentage) : null,
                collectionCommissionRatePercentage: collection_commission_rate_percentage ? parseFloat(collection_commission_rate_percentage) : null,
                notes
            }
        });

        res.status(201).json(target);
    } catch (error) {
        console.error('Create sales target error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;
