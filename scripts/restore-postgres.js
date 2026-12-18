#!/usr/bin/env node
/**
 * Restore a custom-format dump into an ISOLATED database and verify it (M4.2).
 *   node scripts/restore-postgres.js <dump-file> <target-database-url> [--source-url=<url>] [--create] [--allow-existing]
 *
 * Safety rules (the script refuses otherwise):
 *   - the target database name must contain "restore" or "scratch" or "test", unless --force-name is given;
 *   - the target must not be the same database as --source-url;
 *   - the dump's SHA-256 must match its .json manifest when the manifest exists;
 *   - an existing target is only reused with --allow-existing (it is cleaned with --clean --if-exists).
 * It never touches the source. After restoring it runs scripts/verify-restore.js logic when --source-url is given:
 * every table's row count is compared with the source and `_prisma_migrations` is compared by migration name.
 */
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const [dump, targetRaw] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (n) => process.argv.some((a) => a === `--${n}`);
const opt = (n) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').split('=').slice(1).join('=');
if (!dump || !targetRaw) { console.error('usage: restore-postgres.js <dump> <target-url> [--source-url=URL] [--create] [--allow-existing] [--force-name]'); process.exit(2); }

const parse = (u) => { const x = new URL(u); return { host: x.hostname, port: x.port || '5432', user: decodeURIComponent(x.username), password: decodeURIComponent(x.password), db: decodeURIComponent(x.pathname.replace(/^\//, '')) }; };
const target = parse(targetRaw);
const source = opt('source-url') ? parse(opt('source-url')) : null;

if (!flag('force-name') && !/restore|scratch|test/i.test(target.db)) { console.error(`REFUSED: target database "${target.db}" does not look like an isolated restore target (name must contain restore, scratch or test).`); process.exit(1); }
if (source && source.host === target.host && source.port === target.port && source.db === target.db) { console.error('REFUSED: target is the same database as the source.'); process.exit(1); }
if (!fs.existsSync(dump)) { console.error(`dump not found: ${dump}`); process.exit(1); }

const manifestPath = `${dump}.json`;
if (fs.existsSync(manifestPath)) {
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(dump)).digest('hex');
  if (sha !== m.sha256) { console.error(`REFUSED: checksum mismatch (dump ${sha} vs manifest ${m.sha256}). The backup is corrupt or was modified.`); process.exit(1); }
  console.log(`checksum ok (${sha.slice(0, 16)}...)`);
} else console.warn('warning: no manifest next to the dump, integrity not checked');

const run = (cmd, args, conn, extra = {}) => spawnSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, PGPASSWORD: conn.password }, ...extra });
const common = (c) => ['--host', c.host, '--port', c.port, '--username', c.user];
const t0 = Date.now();

if (flag('create')) {
  const r = run('createdb', [...common(target), target.db], target);
  if (r.status !== 0 && !flag('allow-existing')) { console.error('createdb failed (database may exist; use --allow-existing to reuse it)'); process.exit(1); }
}
const restore = run('pg_restore', [...common(target), '--dbname', target.db, '--no-owner', '--clean', '--if-exists', '--exit-on-error', dump], target);
if (restore.status !== 0) { console.error(`pg_restore failed (exit ${restore.status})`); process.exit(restore.status || 1); }
const seconds = (Date.now() - t0) / 1000;
console.log(`restore finished in ${seconds.toFixed(1)} s into ${target.db}`);

if (source) {
  const v = spawnSync('node', [path.join(__dirname, 'verify-restore.js'), opt('source-url'), targetRaw], { stdio: 'inherit' });
  process.exit(v.status || 0);
}
