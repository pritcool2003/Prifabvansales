/**
 * AI features API (2026-12-24). Mounted at /api/ai (staff). Each call goes through services/aiService (licence, provider,
 * UAE PDPL checks, logging); results are drafts for a person to confirm.
 *   GET  /status                         which features can run, and what blocks the others
 *   POST /order-from-text                { text } -> draft order lines (typed, or dictated with the phone keyboard's microphone)
 *   POST /order-from-document            photo or PDF (field "file") -> draft order lines
 *   POST /read-cheque                    cheque photo (field "file") -> draft cheque fields
 *   POST /shelf-analyses/:id/confirm     merchandiser confirms or corrects AI shelf counts
 *   POST /calls/:id/decision             { accepted } user's decision on a suggestion
 *   GET  /calls                          AI call log (ADMIN, AUDITOR)
 * (POST /api/ai/analyze-shelf stays in index.js, where the shelf photo is stored as visit evidence.)
 */
const express = require('express');
const multer = require('multer');
const db = require('../database');
const ai = require('../services/aiService');
const features = require('../services/aiFeaturesService');

const FIELD_AND_OFFICE = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'SALESMAN'];
const allow = (roles) => (req, res, next) => (roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'Insufficient permissions' }));
function fail(res, e) {
  if (e instanceof ai.AiError || e.statusCode) return res.status(e.statusCode || 400).json({ error: e.message, code: e.code, problems: e.problems });
  console.error('AI route error:', e);
  return res.status(500).json({ error: 'Internal server error' });
}
// files for AI are read in memory and not stored (data minimisation); only the magic bytes are checked
const MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const memory = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 }, fileFilter: (_r, f, cb) => cb(null, MIMES.includes(f.mimetype)) });
const signatureOk = (b, m) => Boolean(b) && ((m === 'image/jpeg' && b[0] === 0xff && b[1] === 0xd8) || (m === 'image/png' && b.subarray(1, 4).toString() === 'PNG')
  || (m === 'image/webp' && b.subarray(8, 12).toString() === 'WEBP') || (m === 'application/pdf' && b.subarray(0, 5).toString() === '%PDF-'));
const oneFile = (req, res, next) => memory.single('file')(req, res, (err) => {
  if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File is larger than 10 MB' : 'Upload failed', code: 'UPLOAD_FAILED' });
  if (!req.file || !signatureOk(req.file.buffer, req.file.mimetype)) return res.status(400).json({ error: 'Attach a JPEG, PNG, WebP or PDF file', code: 'FILE_REQUIRED' });
  return next();
});

const router = express.Router();
router.get('/status', async (req, res) => {
  try {
    const s = await ai.settings();
    const out = {};
    for (const f of Object.keys(ai.FEATURES)) { const p = await ai.readiness(f); out[f] = { label: ai.FEATURES[f], ready: p.length === 0, problems: p.map((x) => x.message) }; }
    res.json({ provider: s.provider, dataLocation: s.row?.dataLocation || null, features: out });
  } catch (e) { fail(res, e); }
});
router.post('/order-from-text', allow(FIELD_AND_OFFICE), (req, res) => features.orderFromText(req.body || {}, req.user).then((r) => res.json(r)).catch((e) => fail(res, e)));
router.post('/order-from-document', allow(FIELD_AND_OFFICE), oneFile, (req, res) => features.orderFromDocument(req.file, req.user).then((r) => res.json(r)).catch((e) => fail(res, e)));
router.post('/read-cheque', allow(FIELD_AND_OFFICE), oneFile, (req, res) => features.readCheque(req.file, req.user).then((r) => res.json(r)).catch((e) => fail(res, e)));
router.post('/shelf-analyses/:id/confirm', allow(FIELD_AND_OFFICE), (req, res) => features.confirmShelf(req.params.id, req.body || {}, req.user).then((r) => res.json(r)).catch((e) => fail(res, e)));
router.post('/calls/:id/decision', (req, res) => ai.decide(req.params.id, req.body?.accepted === true, req.user).then((r) => res.json(r)).catch((e) => fail(res, e)));
router.get('/calls', allow(['ADMIN', 'AUDITOR']), async (req, res) => {
  try {
    const where = req.query.feature ? { feature: String(req.query.feature) } : {};
    res.json(await db.prisma.aiCallLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, select: { id: true, feature: true, userId: true, provider: true, model: true, dataLocation: true, status: true, inputSummary: true, error: true, latencyMs: true, accepted: true, decidedAt: true, createdAt: true } }));
  } catch (e) { fail(res, e); }
});

module.exports = router;
