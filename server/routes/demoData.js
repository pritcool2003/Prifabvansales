/**
 * Demo sample data (2026-12-24), ADMIN only. Mounted in index.js at /api/demo-data:
 *   GET  /                status: loaded or not, what is listed, whether loading is allowed on this server
 *   POST /load            load the sample data set; answers the demo logins and their one-time password
 *   GET  /removal-preview what removing would delete or clear, and anything that blocks it
 *   POST /remove          { confirm: "REMOVE DEMO DATA" } remove exactly what the demo data added
 *   POST /keep            { confirm: "KEEP DEMO DATA" } keep it as ordinary data (it can no longer be removed as a batch)
 */
const express = require('express');
const svc = require('../services/demoDataService');

module.exports = function demoDataRoutes({ jwtSecret, logAction }) {
  const router = express.Router();
  const fail = (res, e) => {
    if (e instanceof svc.DemoDataError) return res.status(e.statusCode).json({ error: e.message, code: e.code, details: e.details });
    console.error('Demo data error:', e);
    return res.status(500).json({ error: 'Internal server error' });
  };
  const audit = (req, action, id, details) => Promise.resolve(logAction && logAction(req.user.userId, action, 'DEMO_DATA', id, details, req)).catch(() => {});

  router.get('/', async (req, res) => { try { res.json(await svc.status()); } catch (e) { fail(res, e); } });
  router.post('/load', async (req, res) => {
    try {
      const port = req.socket && req.socket.localPort;
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const baseUrl = port ? `http://127.0.0.1:${port}` : `${proto}://${host}`;
      const out = await svc.load({ actorId: req.user.userId, baseUrl, jwtSecret });
      await audit(req, 'DEMO_DATA_LOADED', out.batchId, `Demo sample data loaded (${out.tag})`);
      res.status(201).json(out);
    } catch (e) { fail(res, e); }
  });
  router.get('/removal-preview', async (req, res) => { try { res.json(await svc.preview()); } catch (e) { fail(res, e); } });
  router.post('/remove', async (req, res) => {
    try {
      const out = await svc.remove({ confirm: req.body && req.body.confirm });
      await audit(req, 'DEMO_DATA_REMOVED', out.batchId, `Demo sample data removed (${out.removed} rows)`);
      res.json(out);
    } catch (e) { fail(res, e); }
  });
  router.post('/keep', async (req, res) => {
    try {
      const out = await svc.keep({ confirm: req.body && req.body.confirm });
      await audit(req, 'DEMO_DATA_KEPT', out.batchId, 'Demo sample data kept as ordinary data');
      res.json(out);
    } catch (e) { fail(res, e); }
  });
  return router;
};
