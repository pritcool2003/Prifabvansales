const express = require('express');
const router = express.Router();
const db = require('../database');
const figures = require('../services/salesFigures');

// Sales by month (invoiced, excluding VAT, less credit notes) and a straight line drawn through the finished months.
router.get('/forecast', async (req, res) => {
    try {
        const months = [6, 5, 4, 3, 2, 1, 0].map((back) => figures.uaeMonth(back));
        const sales = await figures.netSales('month', { start: months[0].start, end: months[6].end });
        const first = months.findIndex((m) => sales.has(m.key));
        const shown = first < 0 ? [] : months.slice(first);
        const history = Object.fromEntries(shown.map((m) => [m.key, sales.get(m.key) || 0]));
        // the running month is not finished, so it does not steer the line
        const data = shown.slice(0, -1).map((m) => sales.get(m.key) || 0); const n = data.length;
        if (n < 2) return res.json({ history, forecast: [], trend: 'Insufficient Data' });
        const mx = (n - 1) / 2; const my = data.reduce((s, y) => s + y, 0) / n;
        const slope = data.reduce((s, y, x) => s + (x - mx) * (y - my), 0) / data.reduce((s, _y, x) => s + (x - mx) ** 2, 0);
        const forecast = [1, 2, 3].map((i) => ({ month: figures.uaeMonth(-i).key, predicted: Math.max(0, Math.round((my + slope * (n + i - mx)) * 100) / 100) }));
        res.json({ history, forecast, trend: slope > 0 ? 'UP' : slope < 0 ? 'DOWN' : 'FLAT' });
    } catch (error) {
        console.error('Forecast error:', error);
        res.status(500).json({ error: 'Failed to generate forecast' });
    }
});

// ABC: customers by sales; A = the ones that make up the first 80%, B = up to 95%, C = the rest.
router.get('/abc', async (req, res) => {
    try {
        const sales = [...(await figures.netSales('customer'))].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
        const names = new Map((await db.prisma.customer.findMany({ where: { id: { in: sales.map(([id]) => id) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
        const total = sales.reduce((s, [, v]) => s + v, 0); const details = { A: [], B: [], C: [] };
        let before = 0;
        for (const [id, revenue] of sales) {
            const share = (before / total) * 100;
            details[share < 80 ? 'A' : share < 95 ? 'B' : 'C'].push({ id, name: names.get(id) || 'Unknown', revenue });
            before += revenue;
        }
        res.json({ summary: { A: details.A.length, B: details.B.length, C: details.C.length }, details });
    } catch (error) {
        console.error('ABC analysis error:', error);
        res.status(500).json({ error: 'Failed to perform ABC analysis' });
    }
});

// Salesmen this month. (It used to be a score out of 100 against invented targets of 50 visits and AED 50,000.)
router.get('/salesman-score', async (req, res) => {
    try {
        const rows = await figures.salesmenThisMonth();
        res.json(req.query.userId ? rows.filter((r) => r.id === req.query.userId) : rows);
    } catch (error) {
        console.error('Salesman figures error:', error);
        res.status(500).json({ error: 'Failed to load salesman figures' });
    }
});

// 4. Mobile app: the signed-in salesman's own month. (It used to answer with an invented rank, trend, history and targets.)
router.get('/my-score', async (req, res) => {
    try {
        res.json(await require('../services/targetService').myMonth(req.user));
    } catch (error) {
        console.error('My score error:', error);
        res.status(500).json({ error: 'Failed to load your figures' });
    }
});

module.exports = router;
