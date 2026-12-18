const express = require('express');
const router = express.Router();
const db = require('../database');
const { v4: uuidv4 } = require('uuid');

// Get all sales targets
router.get('/', async (req, res) => {
    try {
        const targets = await db.prisma.salesTarget.findMany({
            include: {
                salesman: {
                    select: {
                        id: true,
                        name: true,
                        email: true
                    }
                }
            },
            orderBy: [
                { targetPeriodYear: 'desc' },
                { targetPeriodMonth: 'desc' }
            ]
        });

        const formattedTargets = targets.map(target => ({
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
            // Placeholder for actuals - ideally these would be calculated from orders/collections
            actual_sales: 0,
            actual_collections: 0,
            sales_achievement_percentage: 0,
            collection_achievement_percentage: 0
        }));

        res.json(formattedTargets);
    } catch (error) {
        console.error('Get sales targets error:', error);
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
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;
