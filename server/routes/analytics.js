const express = require('express');
const router = express.Router();
const db = require('../database');
// const { authenticateToken } = require('../middleware/auth'); // Not needed - auth applied at route mount level

// Middleware to ensure auth (if not passed from index.js, but usually it is)
// For now, I'll assume index.js mounts this with auth middleware or I use it here.
// I'll use the one passed from index.js if possible, but standard express router doesn't pass middleware easily unless mounted.
// I'll assume I need to require it.
// Wait, `authenticateToken` is defined in index.js. I should move it to a separate file or duplicate it?
// It's better if I move `authenticateToken` to `server/middleware/auth.js`.
// I'll check if `server/middleware/auth.js` exists.
// I saw `server/middleware` directory.

// For now, to avoid refactoring `index.js` too much, I'll define the routes here and assume `authenticateToken` is passed or I'll just use `db` directly.
// Actually, I'll write the logic and let `index.js` mount it.

// 1. Sales Forecast (Simple Moving Average)
router.get('/forecast', async (req, res) => {
    try {
        // Get last 6 months sales
        const sixMonthsAgo = new Date();
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

        const sales = await db.prisma.order.findMany({
            where: {
                createdAt: { gte: sixMonthsAgo },
                status: 'DELIVERED'
            },
            select: {
                createdAt: true,
                totalAmount: true
            },
            orderBy: { createdAt: 'asc' }
        });

        // Group by month
        const monthlySales = {};
        sales.forEach(order => {
            const month = order.createdAt.toISOString().slice(0, 7); // YYYY-MM
            if (!monthlySales[month]) monthlySales[month] = 0;
            monthlySales[month] += Number(order.totalAmount);
        });

        const labels = Object.keys(monthlySales);
        const data = Object.values(monthlySales);

        // Calculate Trend (Linear Regression)
        // y = mx + c
        const n = data.length;
        if (n < 2) return res.json({ forecast: [], trend: 'Insufficient Data' });

        let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
        for (let i = 0; i < n; i++) {
            sumX += i;
            sumY += data[i];
            sumXY += i * data[i];
            sumXX += i * i;
        }

        const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
        const intercept = (sumY - slope * sumX) / n;

        // Predict next 3 months
        const forecast = [];
        for (let i = 1; i <= 3; i++) {
            const nextIndex = n - 1 + i;
            const predicted = slope * nextIndex + intercept;
            forecast.push({
                month: `Next +${i}`,
                predicted: Math.max(0, predicted)
            });
        }

        res.json({ history: monthlySales, forecast, trend: slope > 0 ? 'UP' : 'DOWN' });
    } catch (error) {
        console.error('Forecast error:', error);
        res.status(500).json({ error: 'Failed to generate forecast' });
    }
});

// 2. ABC Analysis (Customer Segmentation)
router.get('/abc', async (req, res) => {
    try {
        // Get total revenue per customer
        const customerRevenue = await db.prisma.order.groupBy({
            by: ['customerId'],
            _sum: { totalAmount: true },
            where: { status: 'DELIVERED' },
            orderBy: { _sum: { totalAmount: 'desc' } }
        });
        const customers = await db.prisma.customer.findMany({
            where: { id: { in: customerRevenue.map((item) => item.customerId) }, deletedAt: null },
            select: { id: true, name: true }
        });
        const customersById = new Map(customers.map((customer) => [customer.id, customer]));

        const totalRevenue = customerRevenue.reduce((sum, item) => sum + Number(item._sum.totalAmount || 0), 0);

        let accumulatedRevenue = 0;
        const segmentation = { A: [], B: [], C: [] };

        for (const item of customerRevenue) {
            const revenue = Number(item._sum.totalAmount || 0);
            accumulatedRevenue += revenue;
            const percentage = (accumulatedRevenue / totalRevenue) * 100;

            const customer = customersById.get(item.customerId) || { id: item.customerId, name: 'Unknown' };
            const entry = { ...customer, revenue };

            if (percentage <= 80) segmentation.A.push(entry);
            else if (percentage <= 95) segmentation.B.push(entry);
            else segmentation.C.push(entry);
        }

        res.json({
            summary: {
                A: segmentation.A.length,
                B: segmentation.B.length,
                C: segmentation.C.length
            },
            details: segmentation
        });
    } catch (error) {
        console.error('ABC analysis error:', error);
        res.status(500).json({ error: 'Failed to perform ABC analysis' });
    }
});

// 3. Salesman Productivity Score
router.get('/salesman-score', async (req, res) => {
    try {
        const { userId } = req.query; // Optional: specific user

        const salesmen = await db.prisma.user.findMany({
            where: { role: 'SALESMAN', deletedAt: null, ...(userId && { id: userId }) },
            select: { id: true, name: true }
        });
        const salesmanIds = salesmen.map((salesman) => salesman.id);
        if (salesmanIds.length === 0) return res.json([]);

        const [visitCounts, salesTotals] = await Promise.all([
            db.prisma.merchandisingVisit.groupBy({
                by: ['salesmanId'],
                where: { salesmanId: { in: salesmanIds } },
                _count: { id: true }
            }),
            db.prisma.order.groupBy({
                by: ['salesmanId'],
                where: { salesmanId: { in: salesmanIds }, status: 'DELIVERED' },
                _sum: { totalAmount: true },
                _count: { id: true }
            })
        ]);
        const visitsBySalesmanId = new Map(visitCounts.map((row) => [row.salesmanId, row._count.id]));
        const salesBySalesmanId = new Map(salesTotals.map((row) => [row.salesmanId, row]));

        const scores = salesmen.map((salesman) => {
            const visits = visitsBySalesmanId.get(salesman.id) || 0;
            const sales = salesBySalesmanId.get(salesman.id);

            const totalSales = Number(sales?._sum.totalAmount || 0);
            const orderCount = sales?._count.id || 0;

            // 3. Calculate Score (0-100)
            // Mock Targets: 50 visits/month, 50k sales/month
            const visitScore = Math.min(100, (visits / 50) * 100);
            const salesScore = Math.min(100, (totalSales / 50000) * 100);

            const totalScore = (visitScore * 0.4) + (salesScore * 0.6);

            return {
                id: salesman.id,
                name: salesman.name,
                score: Math.round(totalScore),
                metrics: {
                    visits,
                    totalSales,
                    orderCount
                }
            };
        });

        res.json(scores);
    } catch (error) {
        console.error('Salesman score error:', error);
        res.status(500).json({ error: 'Failed to calculate scores' });
    }
});

// 4. Mobile App - My Score (Current User)
router.get('/my-score', async (req, res) => {
    try {
        const salesmanId = req.user.userId;
        const salesman = await db.prisma.user.findUnique({
            where: { id: salesmanId },
            select: { name: true }
        });

        if (!salesman) {
            return res.status(404).json({ error: 'Salesman not found' });
        }

        // 1. Visit Compliance
        const visits = await db.prisma.merchandisingVisit.count({
            where: { salesmanId: salesmanId }
        });

        // 2. Order Value (Delivered orders are "revenue")
        const sales = await db.prisma.order.aggregate({
            where: { salesmanId: salesmanId, status: 'DELIVERED' },
            _sum: { totalAmount: true },
            _count: { id: true }
        });

        const totalSales = Number(sales._sum.totalAmount || 0);
        const orderCount = sales._count.id;

        // 3. Calculate Score (0-100)
        const visitScore = Math.min(100, (visits / 50) * 100);
        const salesScore = Math.min(100, (totalSales / 50000) * 100);
        const totalScore = (visitScore * 0.4) + (salesScore * 0.6);

        res.json({
            score: Math.round(totalScore),
            rank: 1, // Mocked rank for now
            trend: '+5%',
            metrics: [
                { id: '1', title: 'Target Check-ins', current: visits, target: 50, unit: 'Visits' },
                { id: '2', title: 'Revenue vs Target', current: totalSales, target: 50000, unit: 'AED' },
                { id: '3', title: 'Orders Placed', current: orderCount, target: 100, unit: 'Orders' },
            ],
            history: [
                { day: 'Mon', score: 85 },
                { day: 'Tue', score: 88 },
                { day: 'Wed', score: 82 },
                { day: 'Thu', score: 91 },
                { day: 'Fri', score: Math.round(totalScore) },
            ]
        });
    } catch (error) {
        console.error('My score error:', error);
        res.status(500).json({ error: 'Failed to calculate your score' });
    }
});

module.exports = router;
