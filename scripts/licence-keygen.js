#!/usr/bin/env node
/**
 * Vendor only, once: create the Ed25519 key pair that signs VanSales licences.
 *   node scripts/licence-keygen.js <folder OUTSIDE this repository>
 * Writes <folder>/vansales-licence-private.pem (keep it secret and backed up: whoever holds it can issue licences) and prints
 * the public key. Paste the public key into server/licensing/vendorPublicKey.js and commit that file.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('Usage: node scripts/licence-keygen.js <folder outside the repository>'); process.exit(2); }
const out = path.resolve(dir);
const repo = path.resolve(__dirname, '..');
if (out === repo || out.startsWith(repo + path.sep)) { console.error('Refusing: the private key must not be written inside the repository.'); process.exit(2); }
const file = path.join(out, 'vansales-licence-private.pem');
if (fs.existsSync(file)) { console.error(`Refusing: ${file} already exists. Never overwrite the signing key; licences signed with it would stop working.`); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
const pub = publicKey.export({ type: 'spki', format: 'pem' });
console.log(`Private key written to ${file} (mode 600). Keep it secret.`);
console.log('\nPut this in server/licensing/vendorPublicKey.js:\n');
console.log(`module.exports = \`${pub.trim()}\`;`);
