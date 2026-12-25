const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const requireRole = require('../middleware/requireRole');
const { getDubaiBusinessDayRange } = require('../services/dubaiTimeService');

// Get all shifts (Admin only)
router.get('/', requireRole(['ADMIN']), async (req, res) => {
  try {
    const shifts = await db.getShifts();
    res.json(shifts);
  } catch (error) {
    console.error('Error fetching shifts:', error);
    res.status(500).json({ error: 'Failed to fetch shifts' });
  }
});

// Get active shift for current salesman
router.get('/active', async (req, res) => {
  try {
    const shift = await db.getActiveShift(req.user.userId);
    if (!shift) {
      return res.status(404).json({ message: 'No active shift found' });
    }
    res.json({ ...shift, dubaiBusinessDay: getDubaiBusinessDayRange(shift.startTime) });
  } catch (error) {
    console.error('Error fetching active shift:', error);
    res.status(500).json({ error: 'Failed to fetch active shift' });
  }
});

router.get('/business-day', async (req, res) => {
  try {
    const range = getDubaiBusinessDayRange(req.query.date ? new Date(req.query.date) : new Date());
    const shifts = await db.prisma.shift.findMany({
      where: {
        salesmanId: req.user.userId,
        startTime: { gte: range.startUtc, lt: range.endUtc }
      },
      orderBy: { startTime: 'desc' }
    });
    res.json({ ...range, shifts });
  } catch (error) {
    console.error('Error fetching Dubai business day shifts:', error);
    res.status(500).json({ error: 'Failed to fetch business day shifts' });
  }
});

// Start a new shift
router.post('/start', async (req, res) => {
  try {
    const { vanId, startOdometer, notes } = req.body;
    
    // Ensure no active shift exists
    const active = await db.getActiveShift(req.user.userId);
    if (active) {
      return res.status(400).json({ error: 'You already have an active shift. Please close it first.' });
    }

    const businessDay = getDubaiBusinessDayRange();
    const existingForDay = await db.prisma.shift.findFirst({
      where: {
        salesmanId: req.user.userId,
        startTime: { gte: businessDay.startUtc, lt: businessDay.endUtc },
        status: 'CLOSED'
      }
    });
    if (existingForDay) {
      return res.status(400).json({ error: 'Dubai business day is already closed for this salesman.' });
    }

    const shift = await db.startShift({
      salesmanId: req.user.userId,
      vanId,
      startOdometer,
      notes
    });

    res.status(201).json({ ...shift, dubaiBusinessDay: businessDay });
  } catch (error) {
    console.error('Error starting shift:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to start shift' });
  }
});

// End the current active shift
router.post('/end', async (req, res) => {
  try {
    const { endOdometer, cashCollected, notes } = req.body;
    
    const active = await db.getActiveShift(req.user.userId);
    if (!active) {
      return res.status(400).json({ error: 'No active shift found to end.' });
    }

    if (endOdometer < active.startOdometer) {
      return res.status(400).json({ error: 'Closing odometer cannot be less than opening odometer.' });
    }

    const businessDay = getDubaiBusinessDayRange(active.startTime);
    const shift = await db.endShift(active.id, {
      endOdometer,
      cashCollected,
      notes
    });

    res.json({ message: 'Shift closed successfully', shift, dubaiBusinessDay: businessDay });
  } catch (error) {
    console.error('Error ending shift:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to end shift' });
  }
});

module.exports = router;
