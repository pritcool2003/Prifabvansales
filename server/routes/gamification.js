const express = require('express');

const router = express.Router();

/** Salesmen ranked by this month's sales, with the share of the target the office set (none set = null). */
router.get('/leaderboard', async (_req, res) => {
  try {
    const rows = await require('../services/salesFigures').salesmenThisMonth();
    const leaderboard = rows.map((r, i) => ({ id: r.id, name: r.name, revenueAchieved: r.sales, targetAchievementPercent: r.targetPercent, rank: i + 1 }));
    res.json({ period: 'Current Month', leaderboard, topPerformers: leaderboard.slice(0, 3) });
  } catch (error) {
    console.error('Leaderboard error:', error);
    res.status(500).json({ error: 'Internal server error while compiling leaderboard' });
  }
});

module.exports = router;
