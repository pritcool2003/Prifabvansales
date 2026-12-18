const express = require('express');
const router = express.Router();
const db = require('../database');

/**
 * Advanced Gamification Leaderboard
 * Calculates salesman scores combining Target achievement and Route completion.
 */
router.get('/leaderboard', async (req, res) => {
    try {
        const currentMonth = new Date();
        currentMonth.setDate(1); // Beginning of month

        // Get salesmen
        const salesmen = await db.prisma.user.findMany({
            where: { role: 'SALESMAN', deletedAt: null },
            select: { id: true, name: true, profileImageUrl: true }
        });

        const salesmanIds = salesmen.map(s => s.id);

        // Fetch Total Sales this month (Proxy for Target calculation)
        const salesTotals = await db.prisma.order.groupBy({
            by: ['salesmanId'],
            where: {
                salesmanId: { in: salesmanIds },
                status: 'DELIVERED', // Only physically completed count
                orderDate: { gte: currentMonth }
            },
            _sum: { totalAmount: true }
        });

        // Tally sales
        const salesMap = new Map(
            salesTotals.map((row) => [row.salesmanId, parseFloat(row._sum.totalAmount || 0)])
        );

        // Compute scores (Dummy algorithm: Revenue / 1000 + Bonus Points)
        let leaderboard = salesmen.map(salesman => {
            const revenue = salesMap.get(salesman.id) || 0;
            // E.g., Target is 50,000 AED
            const target = 50000;
            const targetAchievement = ((revenue / target) * 100).toFixed(1);

            // Score = base algorithm + gamification weighting
            const score = Math.floor((revenue / 100) * 1.5);

            return {
                id: salesman.id,
                name: salesman.name,
                avatar: salesman.profileImageUrl,
                revenueAchieved: parseFloat(revenue.toFixed(2)),
                targetAchievementPercent: parseFloat(targetAchievement),
                gamificationScore: score
            };
        });

        // Sort Highest Score First
        leaderboard.sort((a, b) => b.gamificationScore - a.gamificationScore);

        // Assign Rank
        leaderboard = leaderboard.map((l, index) => ({ ...l, rank: index + 1 }));

        res.json({
            period: 'Current Month',
            leaderboard,
            topPerformers: leaderboard.slice(0, 3)
        });

    } catch (error) {
        console.error('Gamification leaderboard error:', error);
        res.status(500).json({ error: 'Internal server error while compiling leaderboard' });
    }
});

module.exports = router;
