/**
 * Licensed modules (2026-12-24). Each customer company runs its own installation; the vendor issues a signed licence key that lists
 * the modules the company bought. The server checks the key against the vendor's public key (server/licensing/vendorPublicKey.js),
 * so the customer cannot add modules or extend the expiry. Switching a module off hides it and refuses its API calls; no data is
 * deleted, and it comes back when a licence with the module is installed.
 *
 * Key format: VSL1.<base64url JSON payload>.<base64url Ed25519 signature over "VSL1.<payload>">
 * Payload:    { v: 1, licenceId, company, companyTrn?, modules: [...], issuedAt, expiresAt }
 *
 * Status (and what is switched on):
 *   NOT_CONFIGURED  no vendor public key in this build              -> every module
 *   VALID           signature, company and dates check out          -> licensed modules
 *   GRACE           expired less than GRACE_DAYS ago                 -> licensed modules, with a warning
 *   EXPIRED / INVALID / MISSING                                      -> the core module only (van sales)
 */
const crypto = require('crypto');
const db = require('../database');
const auditService = require('./auditService');

const fmt = require('../licensing/licenceFormat');
const { MODULES, MODULE_KEYS, CORE, GRACE_DAYS, signLicence, verifyKey } = fmt;
const SETTING_KEY = 'licence';

class LicenceError extends Error {
  constructor(message, statusCode = 400, code = 'LICENCE_INVALID') { super(message); this.statusCode = statusCode; this.code = code; }
}

/** The vendor public key. Outside production, LICENCE_PUBLIC_KEY_PEM may override it (tests, staging); in production only the build's key counts. */
function vendorPublicKey() {
  const pem = process.env.NODE_ENV !== 'production' && process.env.LICENCE_PUBLIC_KEY_PEM ? process.env.LICENCE_PUBLIC_KEY_PEM : require('../licensing/vendorPublicKey');
  if (!pem) return null;
  try { return crypto.createPublicKey(String(pem).replace(/\\n/g, '\n')); } catch { return null; }
}

let cache = null; // { at, state }
const CACHE_MS = 60000;
function invalidate() { cache = null; }

async function storedKey(prisma = db.prisma) {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_KEY } });
  return row?.value?.key || process.env.VANSALES_LICENCE || null;
}

async function computeState(now = new Date()) {
  const publicKey = vendorPublicKey();
  const all = (enabled) => Object.fromEntries(MODULE_KEYS.map((k) => [k, enabled.includes(k)]));
  if (!publicKey) return { status: 'NOT_CONFIGURED', message: 'Licensing is not set up in this build: every module is on.', modules: all(MODULE_KEYS), licence: null };
  const key = await storedKey();
  if (!key) return { status: 'MISSING', message: 'No licence key is installed: only the core module is on.', modules: all(CORE), licence: null };
  const company = await db.prisma.settingsCompany.findUnique({ where: { id: 1 }, select: { companyTrn: true } }).catch(() => null);
  const r = verifyKey(key, publicKey, { companyTrn: company?.companyTrn || null });
  if (!r.ok) return { status: 'INVALID', message: `${r.error}: only the core module is on.`, modules: all(CORE), licence: null };
  const p = r.payload;
  const licence = { licenceId: p.licenceId || null, company: p.company, companyTrn: p.companyTrn || null, modules: p.modules, issuedAt: p.issuedAt || null, expiresAt: p.expiresAt };
  const exp = new Date(p.expiresAt).getTime();
  const licensed = [...new Set([...CORE, ...p.modules])];
  if (now.getTime() <= exp) {
    const days = Math.ceil((exp - now.getTime()) / 86400000);
    return { status: 'VALID', message: days <= 30 ? `The licence expires in ${days} day(s).` : null, modules: all(licensed), licence };
  }
  const graceEnd = exp + GRACE_DAYS * 86400000;
  if (now.getTime() <= graceEnd) {
    return { status: 'GRACE', message: `The licence expired; licensed modules stay on until ${new Date(graceEnd).toISOString().slice(0, 10)}.`, modules: all(licensed), licence };
  }
  return { status: 'EXPIRED', message: 'The licence has expired: only the core module is on.', modules: all(CORE), licence };
}

async function state() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.state;
  const s = await computeState();
  cache = { at: Date.now(), state: s };
  return s;
}
async function isEnabled(module) { return Boolean((await state()).modules[module]); }

/** Refuses with 403 MODULE_NOT_ENABLED unless the module is on. */
async function assertEnabled(module) {
  if (!(await isEnabled(module))) {
    const e = new LicenceError(`The ${MODULES[module]?.label || module} module is not included in this installation's licence`, 403, 'MODULE_NOT_ENABLED');
    e.module = module;
    throw e;
  }
}

async function install(key, user) {
  const publicKey = vendorPublicKey();
  if (!publicKey) throw new LicenceError('Licensing is not set up in this build, so a key cannot be checked', 409, 'LICENSING_NOT_CONFIGURED');
  const company = await db.prisma.settingsCompany.findUnique({ where: { id: 1 }, select: { companyTrn: true } }).catch(() => null);
  const r = verifyKey(key, publicKey, { companyTrn: company?.companyTrn || null });
  if (!r.ok) throw new LicenceError(r.error, 400, 'LICENCE_INVALID');
  const clean = String(key).trim();
  await db.prisma.$transaction(async (tx) => {
    await tx.systemSetting.upsert({ where: { key: SETTING_KEY }, update: { value: { key: clean }, updatedBy: user?.userId || null }, create: { key: SETTING_KEY, value: { key: clean }, updatedBy: user?.userId || null } });
    await auditService.record({ prisma: tx, actor: user, entity: 'Licence', entityId: r.payload.licenceId || 'licence', action: 'LICENCE_INSTALLED', details: { company: r.payload.company, modules: r.payload.modules, expiresAt: r.payload.expiresAt } });
  });
  invalidate();
  return state();
}

/** Public summary for the apps: which modules are on, and the licence status. */
async function summary() {
  const s = await state();
  return { status: s.status, message: s.message, modules: s.modules, catalogue: MODULE_KEYS.map((k) => ({ key: k, ...MODULES[k] })), licence: s.licence };
}

module.exports = { MODULES, MODULE_KEYS, CORE, GRACE_DAYS, LicenceError, signLicence, verifyKey, vendorPublicKey, computeState, state, isEnabled, assertEnabled, install, summary, invalidate };
