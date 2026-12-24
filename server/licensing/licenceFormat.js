/** Licence key format and module catalogue, with no database access (used by the server and by scripts/issue-licence.js). */
const crypto = require('crypto');

const MODULES = Object.freeze({
  VAN_SALES: { label: 'Van sales (core)', core: true, description: 'Routes, van stock, invoicing, collections, returns, end of day, reports' },
  PRESALES: { label: 'Pre-sales', description: 'Pre-sales orders delivered later from the warehouse' },
  DELIVERY: { label: 'Delivery', description: 'Delivery runs, proof of delivery, delivery signatures' },
  MERCHANDISING: { label: 'Merchandising', description: 'Store visits, shelf audits, planograms, competitor tracking, AI shelf analysis' },
  SURVEYS_ASSETS: { label: 'Surveys and assets', description: 'Surveys and audits, coolers and display assets, service requests' },
  B2B_PORTAL: { label: 'B2B customer portal', description: 'Customer self-service ordering, templates, recurring orders' },
  AI_ASSIST: { label: 'AI assistant', description: 'Shelf photo recognition, orders from text, photos and PDFs, cheque reading (needs an AI provider)' },
});
const MODULE_KEYS = Object.keys(MODULES);
const CORE = MODULE_KEYS.filter((k) => MODULES[k].core);
const GRACE_DAYS = 14;
const PREFIX = 'VSL1';

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Vendor side: sign a licence payload (scripts/issue-licence.js). */
function signLicence(payload, privateKey) {
  const body = `${PREFIX}.${b64u(JSON.stringify(payload))}`;
  const sig = crypto.sign(null, Buffer.from(body), typeof privateKey === 'string' ? crypto.createPrivateKey(privateKey) : privateKey);
  return `${body}.${b64u(sig)}`;
}

/** Checks one key. Returns { ok, payload, error }; never throws. */
function verifyKey(key, publicKey, { companyTrn } = {}) {
  const parts = String(key || '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, error: 'Not a VanSales licence key' };
  let payload;
  try { payload = JSON.parse(fromB64u(parts[1]).toString('utf8')); } catch { return { ok: false, error: 'The licence key is damaged' }; }
  let good = false;
  try { good = crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, fromB64u(parts[2])); } catch { good = false; }
  if (!good) return { ok: false, error: 'The licence signature is not valid for this product' };
  if (payload.v !== 1 || !Array.isArray(payload.modules) || !payload.expiresAt || !payload.company) return { ok: false, error: 'The licence is missing required fields' };
  const unknown = payload.modules.filter((m) => !MODULES[m]);
  if (unknown.length) return { ok: false, error: `The licence names unknown modules: ${unknown.join(', ')}` };
  if (Number.isNaN(new Date(payload.expiresAt).getTime())) return { ok: false, error: 'The licence expiry date is not valid' };
  if (payload.companyTrn && companyTrn !== undefined && String(payload.companyTrn) !== String(companyTrn || '')) {
    return { ok: false, error: `The licence is for TRN ${payload.companyTrn}, but this installation's company TRN is ${companyTrn || 'not set'}` };
  }
  return { ok: true, payload };
}

module.exports = { MODULES, MODULE_KEYS, CORE, GRACE_DAYS, PREFIX, signLicence, verifyKey };
