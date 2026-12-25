const express = require('express');

const router = express.Router();

// This address used to answer with quantities worked out from the length of the product name. Real needs: GET /api/load-planning/calculate.
router.all('/predict', (_req, res) => res.status(410).json({ error: 'Not available. Use /api/load-planning/calculate.', code: 'REMOVED' }));

module.exports = router;
