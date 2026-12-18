const express = require('express');
const router = express.Router();
const db = require('../database');

// Dynamic Van Load Balancing (ML Stub)
router.all('/predict', async (req, res) => {
    try {
        const routeId = req.body?.routeId || req.query?.routeId || 'DEFAULT_ROUTE';
        const date = req.body?.date || req.query?.date || new Date().toISOString();

        // 1. Fetch active products
        const products = await db.prisma.product.findMany({
            where: { status: 'active', deletedAt: null },
            select: { id: true, name: true, sku: true }
        });

        if (products.length === 0) {
            return res.json({ routeId, predictionDate: date, predictedLoad: [] });
        }

        // 2. Generate predictive load (Simulated Hybrid Model)
        const predictedLoad = products.map(product => {
            const name = product.name || 'Unnamed Product';
            const baseVelocity = (name.length * 2) % 15;
            const recommendedQuantity = Math.max(5, Math.floor(baseVelocity * 1.5));

            return {
                productId: product.id,
                productName: name,
                sku: product.sku || 'N/A',
                historicalDailyAvg: baseVelocity,
                recommendedLoadQuantity: recommendedQuantity,
                confidenceScore: Math.floor(80 + Math.random() * 15)
            };
        }).filter(p => p.recommendedLoadQuantity > 8);

        res.json({
            routeId,
            predictionDate: date,
            model: "Velocity-Historical-Hybrid-v1",
            predictedLoad
        });

    } catch (error) {
        console.error('Load Prediction error:', error);
        res.status(500).json({ error: 'Internal server error running load balancing model', details: error.message });
    }
});

module.exports = router;
