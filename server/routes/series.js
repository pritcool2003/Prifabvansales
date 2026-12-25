const express = require('express');
const dbErrors = require('../middleware/dbErrors');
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
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to create series' });
  }
});

router.patch('/:id', requireRole(['ADMIN']), async (req, res) => {
  try {
    const { next_no, active, prefix } = req.body || {};
    const updateData = {};
    const id = parseInt(req.params.id, 10);
    const current = Number.isInteger(id) ? await db.prisma.documentSeries.findUnique({ where: { id } }) : null;
    if (!current) return res.status(404).json({ error: 'Number series not found' });
    if (prefix !== undefined) {
      if (!/^[A-Za-z0-9/-]{1,15}$/.test(String(prefix))) return res.status(400).json({ error: 'The start of the number may have up to 15 letters, digits, - or /' });
      if (await db.prisma.documentSeries.findFirst({ where: { id: { not: id }, prefix } })) return res.status(409).json({ error: 'Another document type already uses this start' });
      updateData.prefix = prefix;
    }
    if (next_no !== undefined) {
      // Going back would issue a number twice; with a new prefix the count may restart.
      if (!Number.isInteger(next_no) || next_no < 1 || next_no > 999999999) return res.status(400).json({ error: 'The next number must be a whole number of 1 or more' });
      if (next_no < current.nextNo && (prefix === undefined || prefix === current.prefix)) return res.status(409).json({ error: `The next number cannot go below ${current.nextNo}: earlier numbers are already used` });
      updateData.nextNo = next_no;
    }
    if (active !== undefined) updateData.active = !!active;

    await db.prisma.documentSeries.update({
      where: { id },
      data: updateData
    });
    await require('../services/auditService').record({ prisma: db.prisma, actor: req, entity: 'DocumentSeries', entityId: String(id), action: 'NUMBER_SERIES_CHANGED', details: { type: current.type, before: { prefix: current.prefix, nextNo: current.nextNo }, after: updateData } });
    res.json({ data: true });
  } catch (error) {
    console.error('Update series error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to update series' });
  }
});

module.exports = router;
