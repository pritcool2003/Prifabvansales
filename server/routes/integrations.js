const express = require('express');
const requireRole = require('../middleware/requireRole');
const integrationService = require('../services/integrationService');
const erpImport = require('../services/erpImportService');

const router = express.Router();

router.use(requireRole(['ADMIN', 'ACCOUNTANT', 'AUDITOR']));

const handleIntegrationError = (res, error, fallbackMessage) => {
  console.error(fallbackMessage, error);
  res.status(error.statusCode || 500).json({
    error: error.statusCode ? error.message : fallbackMessage,
    code: error.code
  });
};

router.get('/metadata', (req, res) => {
  res.json({
    eventTypes: integrationService.OUTBOX_EVENT_TYPES,
    statuses: integrationService.OUTBOX_STATUSES,
    mappingTypes: integrationService.ERP_MAPPING_TYPES
  });
});

// Lists all outbox rows for operational monitoring and simple export review.
router.get('/outbox', async (req, res) => {
  try {
    const events = await integrationService.listOutboxEvents(req.query);
    res.json(events);
  } catch (error) {
    handleIntegrationError(res, error, 'Failed to fetch integration outbox');
  }
});

// Returns export-ready rows. CSV is intentionally simple for early ERP handoff.
router.get('/outbox/export', async (req, res) => {
  try {
    const events = await integrationService.getPendingExportEvents(req.query);
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="integration-outbox.csv"');
      return res.send(integrationService.toOutboxCsv(events));
    }

    res.json({ events });
  } catch (error) {
    handleIntegrationError(res, error, 'Failed to export integration outbox');
  }
});

router.post('/outbox/:id/failure', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const event = await integrationService.recordExportFailure(req.params.id, req.body);
    res.json(event);
  } catch (error) {
    handleIntegrationError(res, error, 'Failed to record integration export failure');
  }
});

router.post('/outbox/:id/retry', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const event = await integrationService.retryDeadLetter(req.params.id);
    res.json(event);
  } catch (error) {
    handleIntegrationError(res, error, 'Failed to retry integration outbox event');
  }
});

router.post('/outbox/export/ack', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const result = await integrationService.markExported(req.body.ids);
    res.json(result);
  } catch (error) {
    handleIntegrationError(res, error, 'Failed to acknowledge integration export');
  }
});

router.get('/mappings', async (req, res) => {
  try {
    const mappings = await integrationService.listErpMappings(req.query);
    res.json(mappings);
  } catch (error) {
    handleIntegrationError(res, error, 'Failed to fetch ERP mappings');
  }
});

router.post('/mappings', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const mapping = await integrationService.upsertErpMapping(req.body);
    res.status(201).json(mapping);
  } catch (error) {
    handleIntegrationError(res, error, 'Failed to save ERP mapping');
  }
});

// ERP inbound import (2026-12-24): customers, products, customer prices. dryRun validates and reports without writing.
router.post('/import/:entity', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const body = req.body || {};
    const dryRun = body.dryRun === true || req.query.dryRun === 'true';
    const out = await erpImport.importRecords(req.params.entity, body.records, { dryRun, user: req.user, source: typeof body.source === 'string' ? body.source.slice(0, 100) : null });
    res.json(out);
  } catch (error) {
    handleIntegrationError(res, error, 'ERP import failed');
  }
});

module.exports = router;
