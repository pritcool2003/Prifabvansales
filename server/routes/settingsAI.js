/**
 * AI provider settings (ADMIN). 2026-12-24: the provider key is read from the AI_API_KEY environment variable only (never stored
 * in the database or sent from the browser). Before any AI feature runs, the admin records the UAE PDPL facts: where the provider
 * processes data, the legal basis for processing outside the UAE, and that the contract excludes training on customer data.
 */
const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const requireRole = require('../middleware/requireRole');
const ai = require('../services/aiService');
const auditService = require('../services/auditService');

async function view() {
  const s = await ai.settings();
  const r = s.row || {};
  const features = {};
  for (const f of Object.keys(ai.FEATURES)) { const p = await ai.readiness(f); features[f] = { label: ai.FEATURES[f], enabled: (r.enabledFeatures || []).includes(f), ready: p.length === 0, problems: p.map((x) => x.message) }; }
  return {
    provider: s.provider, model: r.model || null, modelUrl: r.modelUrl || null, hasApiKey: Boolean(s.apiKey), apiKeySource: s.apiKey ? 'AI_API_KEY environment variable' : null,
    dataLocation: r.dataLocation || null, transferBasis: r.transferBasis || null, noTrainingConfirmed: Boolean(r.noTrainingConfirmed),
    confirmedAt: r.confirmedAt || null, features, providers: ai.PROVIDERS, updatedAt: r.updatedAt || null,
  };
}

router.get('/', requireRole(['ADMIN']), (req, res) => view().then((v) => res.json(v)).catch((e) => { console.error('Get AI settings error:', e); res.status(500).json({ error: 'Failed to fetch AI settings' }); }));

router.put('/', requireRole(['ADMIN']), async (req, res) => {
  try {
    const b = req.body || {};
    const bad = (m) => res.status(400).json({ error: m, code: 'INVALID_AI_SETTINGS' });
    if (b.apiKey !== undefined && b.apiKey !== null && b.apiKey !== '') return bad('The provider key is not stored in VanSales: set the AI_API_KEY environment variable on the server');
    const data = {};
    if (b.provider !== undefined) { if (!ai.PROVIDERS.includes(b.provider)) return bad(`provider must be one of ${ai.PROVIDERS.join(', ')}`); data.provider = b.provider; }
    if (b.model !== undefined) data.model = b.model ? String(b.model).trim().slice(0, 120) : null;
    if (b.modelUrl !== undefined) {
      if (b.modelUrl && !/^https:\/\/[^\s]+$/.test(String(b.modelUrl)) && !(process.env.NODE_ENV !== 'production' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(String(b.modelUrl)))) return bad('modelUrl must be an https:// address');
      data.modelUrl = b.modelUrl ? String(b.modelUrl).trim().slice(0, 300) : null;
    }
    if (b.dataLocation !== undefined) { if (b.dataLocation !== null && !['UAE', 'OUTSIDE_UAE'].includes(b.dataLocation)) return bad('dataLocation must be UAE or OUTSIDE_UAE'); data.dataLocation = b.dataLocation; }
    if (b.transferBasis !== undefined) data.transferBasis = b.transferBasis ? String(b.transferBasis).trim().slice(0, 1000) : null;
    if (b.noTrainingConfirmed !== undefined) data.noTrainingConfirmed = b.noTrainingConfirmed === true;
    if (b.enabledFeatures !== undefined) {
      if (!Array.isArray(b.enabledFeatures) || b.enabledFeatures.some((f) => !ai.FEATURES[f])) return bad(`enabledFeatures must list features from ${Object.keys(ai.FEATURES).join(', ')}`);
      data.enabledFeatures = [...new Set(b.enabledFeatures)];
    }
    const cur = await db.prisma.aISettings.findFirst();
    const next = { ...(cur || {}), ...data };
    if (next.dataLocation === 'OUTSIDE_UAE' && !next.transferBasis && (next.enabledFeatures || []).length) return bad('Record the legal basis for processing outside the UAE before switching AI features on');
    if (['dataLocation', 'transferBasis', 'noTrainingConfirmed'].some((k) => data[k] !== undefined)) { data.confirmedById = req.user.userId; data.confirmedAt = new Date(); }
    if (cur) await db.prisma.aISettings.update({ where: { id: cur.id }, data });
    else await db.prisma.aISettings.create({ data: { provider: 'NONE', ...data } });
    await auditService.record({ actor: req.user, entity: 'AISettings', entityId: 'ai', action: 'AI_SETTINGS_CHANGED', details: { ...data, confirmedAt: data.confirmedAt?.toISOString() } }).catch(() => undefined);
    res.json(await view());
  } catch (error) {
    console.error('Update AI settings error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to update AI settings' });
  }
});

module.exports = router;
