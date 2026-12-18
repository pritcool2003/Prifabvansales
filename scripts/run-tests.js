#!/usr/bin/env node
/**
 * Isolated test runner (M4.2.1). Every server test file runs against its OWN database, cloned from a migrated template,
 * so files can run in parallel without sharing rows or global settings (e.g. the `inventory.allocation` system setting
 * that m3.test.js and m41.test.js both rewrite).
 *
 *   TEST_ADMIN_URL=postgresql://postgres:***@localhost:55432/postgres node scripts/run-tests.js [--serial] [--jobs=4] [--keep] [files...]
 *
 * Safety: only a scratch cluster is accepted (port must not be 5432 unless --allow-default-port, database names created
 * here always start with `vansales_t_`, nothing else is ever dropped). The template `vansales_test_template` is built
 * with `prisma migrate deploy` the first time and rebuilt with --rebuild-template.
 */
const { spawnSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => (args.find((a) => a.startsWith(`--${n}=`)) || '').split('=')[1] || d;
const files = args.filter((a) => !a.startsWith('--'));

const adminRaw = process.env.TEST_ADMIN_URL || process.env.DATABASE_URL;
if (!adminRaw) { console.error('Set TEST_ADMIN_URL (a scratch PostgreSQL superuser URL).'); process.exit(2); }
const u = new URL(adminRaw);
const conn = { host: u.hostname, port: u.port || '5432', user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
if (conn.port === '5432' && !flag('allow-default-port')) { console.error('REFUSED: port 5432 is the default cluster. Use a scratch cluster (or pass --allow-default-port deliberately).'); process.exit(2); }
if (!['localhost', '127.0.0.1', '::1'].includes(conn.host)) { console.error('REFUSED: the test runner only works on a local scratch cluster.'); process.exit(2); }

const pgBin = fs.existsSync('C:/Program Files/PostgreSQL/18/bin') ? 'C:/Program Files/PostgreSQL/18/bin' : '';
const bin = (n) => (pgBin ? path.join(pgBin, n) : n);
const env = { ...process.env, PGPASSWORD: conn.password };
const common = ['-h', conn.host, '-p', conn.port, '-U', conn.user];
const psql = (db, sql) => spawnSync(bin('psql'), [...common, '-d', db, '-At', '-c', sql], { env, encoding: 'utf8' });
const urlFor = (db) => `postgresql://${encodeURIComponent(conn.user)}:${encodeURIComponent(conn.password)}@${conn.host}:${conn.port}/${db}?schema=public`;

const TEMPLATE = 'vansales_test_template';
const exists = (db) => psql('postgres', `select 1 from pg_database where datname='${db}'`).stdout.trim() === '1';

if (flag('rebuild-template') && exists(TEMPLATE)) psql('postgres', `drop database ${TEMPLATE}`);
if (!exists(TEMPLATE)) {
  console.log(`building template ${TEMPLATE} (prisma migrate deploy)...`);
  const c = spawnSync(bin('createdb'), [...common, TEMPLATE], { env, encoding: 'utf8' });
  if (c.status !== 0) { console.error(c.stderr); process.exit(1); }
  const m = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], { cwd: root, env: { ...process.env, DATABASE_URL: urlFor(TEMPLATE), DIRECT_URL: urlFor(TEMPLATE) }, encoding: 'utf8', shell: process.platform === 'win32' });
  if (m.status !== 0) { console.error(m.stdout, m.stderr); process.exit(1); }
}

const all = files.length ? files : fs.readdirSync(path.join(root, 'server')).filter((f) => f.endsWith('.test.js')).map((f) => path.join('server', f));
const jobs = flag('serial') ? 1 : Math.max(1, Math.min(parseInt(opt('jobs', String(Math.min(4, Math.max(2, Math.floor(os.cpus().length / 2))))), 10), all.length));
const runId = Date.now().toString(36);
// Test files that load ./index exit at startup without JWT_SECRET; generate a per-run random secret (never a real one, see server/test-env.js).
const childJwtSecret = process.env.JWT_SECRET || require('crypto').randomBytes(32).toString('hex');
const created = [];
const results = [];
let next = 0;

const runOne = (file, idx) => new Promise((resolve) => {
  const db = `vansales_t_${runId}_${idx}`;
  const c = spawnSync(bin('createdb'), [...common, '-T', TEMPLATE, db], { env, encoding: 'utf8' });
  if (c.status !== 0) { results.push({ file, ok: false, out: `createdb failed: ${c.stderr}` }); return resolve(); }
  created.push(db);
  const t0 = Date.now();
  const child = spawn(process.execPath, ['--test', file], { cwd: root, env: { ...process.env, NODE_ENV: 'test', JWT_SECRET: childJwtSecret, DATABASE_URL: urlFor(db), DIRECT_URL: urlFor(db) } });
  let out = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => {
    // spec reporter prints 'ℹ tests N', the TAP reporter (default when stdout is not a TTY) prints '# tests N'.
    const grab = (k) => Number((out.match(new RegExp(`^(?:ℹ|#) ${k} (\\d+)`, 'm')) || [])[1] || 0);
    results.push({ file, ok: code === 0, tests: grab('tests'), pass: grab('pass'), fail: grab('fail'), seconds: ((Date.now() - t0) / 1000).toFixed(1), out });
    resolve();
  });
});

(async () => {
  const t0 = Date.now();
  const worker = async () => { while (next < all.length) { const i = next++; await runOne(all[i], i); } };
  await Promise.all(Array.from({ length: jobs }, worker));
  if (!flag('keep')) for (const db of created) { if (/^vansales_t_/.test(db)) psql('postgres', `drop database if exists ${db} with (force)`); }
  results.sort((a, b) => a.file.localeCompare(b.file));
  // Full output of every failing file is kept (the console shows only a filtered excerpt), so a failure can be diagnosed and not guessed at.
  const logDir = opt('log-dir', path.join(os.tmpdir(), 'vansales-test-logs'));
  for (const r of results) if (!r.ok) { fs.mkdirSync(logDir, { recursive: true }); r.logFile = path.join(logDir, `${path.basename(r.file)}.${runId}.log`); fs.writeFileSync(r.logFile, r.out); }
  let tests = 0; let pass = 0; let fail = 0;
  for (const r of results) { tests += r.tests || 0; pass += r.pass || 0; fail += r.fail || 0; console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.file}  tests=${r.tests} pass=${r.pass} fail=${r.fail} (${r.seconds}s)`); if (!r.ok) console.log(r.out.split('\n').filter((l) => /^✖|Error|not ok/.test(l)).slice(0, 12).join('\n')); if (!r.ok) console.log(`     full output: ${r.logFile}`); }
  console.log(`\n${results.length} files, ${jobs} parallel job(s), tests=${tests} pass=${pass} fail=${fail}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})();
