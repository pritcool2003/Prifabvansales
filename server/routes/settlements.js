const express = require('express');
const router = express.Router();
const requireRole = require('../middleware/requireRole');
const settlementService = require('../services/settlementService');

router.use(requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'SALESMAN']));

const handleSettlementError = (res, error, fallbackMessage) => {
  console.error(fallbackMessage, error);
  if (error.code === 'P2002') {
    return res.status(409).json({
      error: 'A settlement already exists for this salesman and business date',
      code: error.code
    });
  }

  res.status(error.statusCode || 500).json({
    error: error.statusCode ? error.message : fallbackMessage,
    code: error.code
  });
};

// Lists settlement records for finance reconciliation. Salesmen are scoped to their own records.
router.get('/', async (req, res) => {
  try {
    const settlements = await settlementService.listSettlements(req.query, req.user);
    res.json(settlements);
  } catch (error) {
    handleSettlementError(res, error, 'Failed to fetch settlements');
  }
});

router.get('/:id', async (req, res) => {
  try {
    const settlement = await settlementService.getSettlement(req.params.id, req.user);
    res.json(settlement);
  } catch (error) {
    handleSettlementError(res, error, 'Failed to fetch settlement');
  }
});

// Creates a draft end-of-day settlement from salesman counts and current system totals.
router.post('/', async (req, res) => {
  try {
    const settlement = await settlementService.createSettlement(req.body, req.user);
    console.log(`Settlement draft created: ${settlement.settlementNo}`);
    res.status(201).json(settlement);
  } catch (error) {
    handleSettlementError(res, error, 'Failed to create settlement');
  }
});

// Updates a draft or rejected settlement. Approved settlements are locked in the service layer.
router.put('/:id', async (req, res) => {
  try {
    const settlement = await settlementService.updateSettlement(req.params.id, req.body, req.user);
    console.log(`Settlement updated: ${settlement.settlementNo}`);
    res.json(settlement);
  } catch (error) {
    handleSettlementError(res, error, 'Failed to update settlement');
  }
});

router.post('/:id/submit', async (req, res) => {
  try {
    const settlement = await settlementService.submitSettlement(req.params.id, req.user);
    console.log(`Settlement submitted: ${settlement.settlementNo}`);
    res.json(settlement);
  } catch (error) {
    handleSettlementError(res, error, 'Failed to submit settlement');
  }
});

router.post('/:id/approve', requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR']), async (req, res) => {
  try {
    const settlement = await settlementService.approveSettlement(req.params.id, req.user, req.body || {});
    console.log(`Settlement approved and locked: ${settlement.settlementNo}`);
    res.json(settlement);
  } catch (error) {
    handleSettlementError(res, error, 'Failed to approve settlement');
  }
});

router.post('/:id/reject', requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR']), async (req, res) => {
  try {
    const settlement = await settlementService.rejectSettlement(req.params.id, req.body, req.user);
    console.log(`Settlement rejected: ${settlement.settlementNo}`);
    res.json(settlement);
  } catch (error) {
    handleSettlementError(res, error, 'Failed to reject settlement');
  }
});

module.exports = router;
