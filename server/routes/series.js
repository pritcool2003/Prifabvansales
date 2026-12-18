const express = require('express');
const db = require('../database');
const router = express.Router();
const requireRole = require('../middleware/requireRole');

router.get('/', async (req, res) => {
  try {
    const rows = await db.prisma.documentSeries.findMany();
    res.json({ data: rows });
  } catch (error) {
    console.error('Get series error:', error);
    res.status(500).json({ error: 'Failed to fetch series' });
  }
});

router.post('/', requireRole(['ADMIN']), async (req, res) => {
  try {
    const { type, branch = 'MAIN', prefix, next_no = 1, padding = 5, active = 1 } = req.body || {};
    await db.prisma.documentSeries.create({
      data: { type, branch, prefix, nextNo: next_no, padding, active: !!active }
    });
    res.json({ data: true });
  } catch (error) {
    console.error('Create series error:', error);
    res.status(500).json({ error: 'Failed to create series' });
  }
});

router.patch('/:id', requireRole(['ADMIN']), async (req, res) => {
  try {
    const { next_no, active } = req.body || {};
    const updateData = {};
    if (next_no !== undefined) updateData.nextNo = next_no;
    if (active !== undefined) updateData.active = !!active;

    await db.prisma.documentSeries.update({
      where: { id: parseInt(req.params.id) },
      data: updateData
    });
    res.json({ data: true });
  } catch (error) {
    console.error('Update series error:', error);
    res.status(500).json({ error: 'Failed to update series' });
  }
});

module.exports = router;
