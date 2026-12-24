#!/usr/bin/env node
/**
 * Vendor only: issue a licence key for one customer installation.
 *   node scripts/issue-licence.js --private-key <file> --company "Al Noor Trading LLC" [--trn 100123456700003] \
 *        --modules PRESALES,DELIVERY,MERCHANDISING,SURVEYS_ASSETS,B2B_PORTAL --expires 2027-12-31 [--id LIC-2026-001]
 * Van sales (core) is always included. --trn binds the key to the company TRN set in the customer's Settings -> Company.
 * Prints the key; the customer's admin installs it on the Licence page (or sets VANSALES_LICENCE).
 */
const fs = require('fs');
const licence = require('../server/licensing/licenceFormat');

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const fail = (m) => { console.error(m); process.exit(2); };
if (!args['private-key'] || !args.company || !args.expires) fail('Required: --private-key <file> --company <name> --expires YYYY-MM-DD (optional: --modules A,B --trn <TRN> --id <licence id>)');
const modules = String(args.modules || '').split(',').map((m) => m.trim().toUpperCase()).filter(Boolean);
const unknown = modules.filter((m) => !licence.MODULES[m]);
if (unknown.length) fail(`Unknown modules: ${unknown.join(', ')}. Known: ${licence.MODULE_KEYS.join(', ')}`);
if (!/^\d{4}-\d{2}-\d{2}$/.test(args.expires)) fail('--expires must be YYYY-MM-DD');
const payload = {
  v: 1, licenceId: args.id || `LIC-${Date.now().toString(36).toUpperCase()}`, company: args.company,
  ...(args.trn ? { companyTrn: args.trn } : {}), modules: [...new Set(modules)], issuedAt: new Date().toISOString(),
  expiresAt: `${args.expires}T23:59:59+04:00`,
};
const key = licence.signLicence(payload, fs.readFileSync(args['private-key'], 'utf8'));
console.log(JSON.stringify(payload, null, 2));
console.log(`\n${key}`);
