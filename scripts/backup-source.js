#!/usr/bin/env node
/**
 * Source backup that can never contain secrets (M4.2.2).
 *   node scripts/backup-source.js [outDir]        default outDir: ../backups/source-<UTC stamp> (outside the project)
 * Excludes: .env and variants (the .env.example template is kept), keystores / certificates / private keys,
 * keystore.properties, private_uploads, node_modules, build output. Afterwards the archive is verified twice and the
 * script FAILS (and deletes the archive) if either check finds anything:
 *   1. no entry whose name looks like a secret file;
 *   2. no entry whose content contains the value of any *PASSWORD* / *SECRET* / *TOKEN* / *KEY* variable of the local .env
 *      (values are read in memory only and are never printed).
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const gnu = /GNU/.test(spawnSync('tar', ['--version'], { encoding: 'utf8' }).stdout || ''); // GNU tar reads "D:\..." as a remote host without --force-local
const tar = (a, o = {}) => spawnSync('tar', gnu ? ['--force-local', ...a] : a, o);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(process.argv[2] || path.join(root, '..', 'backups', `source-${stamp}`));
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, 'project-source.tar');

const EXCLUDES = ['node_modules', '.next', '.git', 'android/app/build', 'android/build', '.gradle', 'private_uploads', 'backups', 'scratch/minio_store',
  '.env', '.env.local', '.env.*.local', '.env.production', '.env.development', '.env.staging', '*.jks', '*.keystore', '*.p12', '*.pfx', '*.pem', '*.key', 'keystore.properties', '*.dpapi'];
const args = ['-cf', out, ...EXCLUDES.flatMap((e) => ['--exclude', e]), '-C', root, '.'];
let r = tar(args, { encoding: 'utf8' });
if (r.status !== 0) { console.error('tar failed:', r.stderr); process.exit(1); }

const fail = (m) => { fs.rmSync(out, { force: true }); console.error(`BACKUP REJECTED AND DELETED: ${m}`); process.exit(1); };
const list = tar(['-tf', out], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout.split('\n').filter(Boolean);
const bad = list.filter((n) => /(^|\/)\.env($|\.(?!example$))|\.(jks|keystore|p12|pfx|pem|key|dpapi)$|keystore\.properties$/i.test(n));
if (bad.length) fail(`secret-looking entries: ${bad.slice(0, 5).join(', ')}`);

const secrets = [];
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    const v = m[2].replace(/^"|"$/g, '');
    if (/PASSWORD|SECRET|TOKEN|KEY/.test(m[1]) && v.length >= 8) secrets.push(v);
    const u = v.match(/:\/\/[^:\/]+:([^@]+)@/);
    if (u && u[1].length >= 8) secrets.push(decodeURIComponent(u[1]));
  }
}
if (secrets.length) {
  const cat = tar(['-xOf', out], { maxBuffer: 1024 * 1024 * 1024 });
  const text = cat.stdout.toString('latin1');
  for (const s of new Set(secrets)) if (text.includes(s) || text.includes(encodeURIComponent(s))) fail('archive content contains a value from the local .env (not printed)');
}
const sha = require('crypto').createHash('sha256').update(fs.readFileSync(out)).digest('hex');
fs.writeFileSync(`${out}.sha256`, `${sha}  project-source.tar\n`);
console.log(`Source backup: ${out}\n  entries ${list.length}, sha256 ${sha}\n  secret-name check: passed; secret-content check (${new Set(secrets).size} local values): passed`);
