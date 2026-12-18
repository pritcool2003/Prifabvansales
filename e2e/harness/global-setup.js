// Starts an isolated stack for the browser specs: scratch database (cloned from the migrated test template), API on E2E_API_PORT,
// Next.js on E2E_WEB_PORT with its own build folder. Never touches `vansales` or the development servers.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { chromium } = require('@playwright/test');
const E = require('./env');
const tsconfigGuard = require('./tsconfig-guard');

const ROOT = path.join(__dirname, '..', '..');
const PIDS_FILE = path.join(require('os').tmpdir(), 'vansales-e2e-pids.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(url, ms, label, isDead) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (isDead && isDead()) throw new Error(`${label} exited early`);
    try { const r = await fetch(url, { signal: AbortSignal.timeout(4000) }); if (r.status < 500) return; } catch { /* not up yet */ }
    await sleep(1000);
  }
  throw new Error(`${label} did not become ready at ${url}`);
}

module.exports = async () => {
  const conn = E.adminConnection();
  const ts = tsconfigGuard.snapshot(); // remembers tsconfig.json byte for byte; Next.js edits it while the test web server runs
  console.log(`[e2e harness] tsconfig.json snapshot ${ts.sha}`);
  const env0 = { ...process.env, PGPASSWORD: conn.password };
  const common = ['-h', conn.host, '-p', conn.port, '-U', conn.user];
  const exists = spawnSync(E.pgBin('psql'), [...common, '-d', 'postgres', '-At', '-c', `select 1 from pg_database where datname='${E.TEMPLATE}'`], { env: env0, encoding: 'utf8' });
  if (exists.stdout.trim() !== '1') throw new Error(`Template database ${E.TEMPLATE} missing: run "node scripts/run-tests.js" once to build it.`);
  const dbName = `vansales_e2e_${Date.now().toString(36)}`;
  const c = spawnSync(E.pgBin('createdb'), [...common, '-T', E.TEMPLATE, dbName], { env: env0, encoding: 'utf8' });
  if (c.status !== 0) throw new Error(`createdb failed: ${c.stderr}`);
  const dbUrl = E.urlFor(conn, dbName);
  const pids = { db: dbName, procs: [] };
  fs.writeFileSync(PIDS_FILE, JSON.stringify(pids));

  // 1. seed (own process, DATABASE_URL = the scratch e2e database)
  const seed = spawnSync(process.execPath, [path.join(__dirname, 'seed.js')], { cwd: ROOT, env: { ...process.env, DATABASE_URL: dbUrl, DIRECT_URL: dbUrl }, encoding: 'utf8' });
  if (seed.status !== 0) throw new Error(`seed failed:\n${seed.stdout}\n${seed.stderr}`);

  // 2. API
  const jwt = crypto.randomBytes(32).toString('hex');
  const apiEnv = { ...process.env, NODE_ENV: 'development', PORT: String(E.API_PORT), JWT_SECRET: jwt, DATABASE_URL: dbUrl, DIRECT_URL: dbUrl, CORS_ORIGINS: E.WEB_URL };
  for (const k of Object.keys(apiEnv)) if (k.startsWith('TS_NODE_')) delete apiEnv[k];
  const api = spawn(process.execPath, ['index.js'], { cwd: path.join(ROOT, 'server'), env: apiEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let apiOut = ''; let apiDead = false;
  api.stdout.on('data', (d) => { apiOut += d; }); api.stderr.on('data', (d) => { apiOut += d; }); api.on('exit', () => { apiDead = true; });
  pids.procs.push(api.pid); fs.writeFileSync(PIDS_FILE, JSON.stringify(pids));
  try { await waitFor(`${E.API_URL}/ready`, 90000, 'API', () => apiDead); } catch (e) { throw new Error(`${e.message}\n${apiOut.slice(-1500)}`); }

  // 3. Next.js (separate build folder, pointed at the e2e API)
  const webEnv = { ...process.env, NEXT_PUBLIC_API_URL: E.API_URL, INTERNAL_API_URL: E.API_URL, NEXT_DIST_DIR: '.next-e2e', NEXT_TELEMETRY_DISABLED: '1', PORT: String(E.WEB_PORT), JWT_SECRET: jwt }; // middleware.ts verifies the session token with the same secret as the API
  delete webEnv.DATABASE_URL; delete webEnv.DIRECT_URL;
  const web = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '-p', String(E.WEB_PORT)], { cwd: ROOT, env: webEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let webOut = ''; let webDead = false;
  web.stdout.on('data', (d) => { webOut += d; }); web.stderr.on('data', (d) => { webOut += d; }); web.on('exit', () => { webDead = true; });
  pids.procs.push(web.pid); fs.writeFileSync(PIDS_FILE, JSON.stringify(pids));
  try { await waitFor(`${E.WEB_URL}/login`, 240000, 'Next.js', () => webDead); } catch (e) { throw new Error(`${e.message}\n${webOut.slice(-1500)}`); }

  // 4. one UI login per role, stored as browser state (cookies) for the specs
  const state = JSON.parse(fs.readFileSync(E.STATE_FILE, 'utf8'));
  fs.mkdirSync(E.AUTH_DIR, { recursive: true });
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  for (const [key, u] of Object.entries(state.users)) {
    const ctx = await browser.newContext(); const page = await ctx.newPage();
    await page.goto(`${E.WEB_URL}/login`, { timeout: 120000 });
    await page.fill('#email', u.email); await page.fill('#password', u.password);
    await page.click('button[type="submit"]');
    await page.waitForURL('**/dashboard**', { timeout: 120000 });
    await ctx.storageState({ path: path.join(E.AUTH_DIR, `${key}.json`) });
    await ctx.close();
  }
  // warm the pages the specs use so the first test does not pay the dev-server compile time
  const warm = await browser.newContext({ storageState: path.join(E.AUTH_DIR, 'admin.json') });
  const wp = await warm.newPage();
  const s = state.scenarios;
  for (const p of ['/dashboard/returns', '/dashboard/returns/add', '/dashboard/credit-notes', `/dashboard/returns/${s.approve.ret.id}`, `/dashboard/credit-notes/${s.noteApprove.note.id}`]) {
    await wp.goto(`${E.WEB_URL}${p}`, { timeout: 180000 }).catch(() => {});
  }
  await warm.close();
  await browser.close();
};
