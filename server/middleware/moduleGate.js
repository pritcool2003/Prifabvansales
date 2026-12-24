/**
 * Licensed-module gate (2026-12-24): API paths that belong to an optional module answer 403 MODULE_NOT_ENABLED when the
 * installation's licence does not include it (services/licenceService.js). Runs before authentication, because the answer is the
 * same for everyone on this installation.
 */
const licence = require('../services/licenceService');

// [path prefix, modules] - the request is allowed when ANY listed module is on
const PREFIXES = [
  ['/api/merchandising/photos', ['MERCHANDISING', 'SURVEYS_ASSETS']], // shared photo upload (shelf photos, survey and asset photos)
  ['/api/merchandising', ['MERCHANDISING']],
  ['/api/mobile/merchandising', ['MERCHANDISING']],
  ['/api/planograms', ['MERCHANDISING']],
  ['/api/competitors', ['MERCHANDISING']],
  ['/api/ai/analyze-shelf', ['MERCHANDISING']],
  ['/api/surveys', ['SURVEYS_ASSETS']],
  ['/api/assets', ['SURVEYS_ASSETS']],
  ['/api/deliveries', ['DELIVERY']],
  ['/api/mobile/deliveries', ['DELIVERY']],
  ['/api/portal-admin', ['B2B_PORTAL']],
  ['/api/portal', ['B2B_PORTAL']],
];

function modulesFor(path) {
  const p = String(path || '').toLowerCase();
  const hit = PREFIXES.find(([prefix]) => p === prefix || p.startsWith(`${prefix}/`) || p.startsWith(`${prefix}?`));
  return hit ? hit[1] : null;
}

async function moduleGate(req, res, next) {
  const mods = modulesFor(req.path);
  if (!mods) return next();
  try {
    for (const m of mods) if (await licence.isEnabled(m)) return next();
    return res.status(403).json({ error: `This feature is not included in your licence (${mods.map((m) => licence.MODULES[m].label).join(' / ')})`, code: 'MODULE_NOT_ENABLED', module: mods[0] });
  } catch (e) {
    console.error('Module gate error:', e);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

module.exports = { moduleGate, modulesFor, PREFIXES };
