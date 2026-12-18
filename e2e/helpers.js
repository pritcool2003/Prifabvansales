// Shared helpers for browser specs written after M4.4.3 (the M4.4.3 spec keeps its own copy and was not touched).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const E = require('./harness/env');

const state = () => JSON.parse(fs.readFileSync(E.STATE_FILE, 'utf8'));
const authFile = (role) => path.join(E.AUTH_DIR, `${role}.json`);

async function openAs(browser, role) {
  const context = await browser.newContext({ storageState: authFile(role), viewport: { width: 1280, height: 900 } });
  return { context, page: await context.newPage() };
}

const tokens = {}; // one API login per role (the login endpoint is rate limited)
async function apiAs(role, method, url, body) {
  const u = state().users[role];
  const headers = { 'Content-Type': 'application/json', 'X-Mobile-Client': 'vansales-native' };
  if (!tokens[role]) {
    const login = await fetch(`${E.API_URL}/api/auth/login`, { method: 'POST', headers, body: JSON.stringify({ email: u.email, password: u.password }) });
    if (login.status !== 200) throw new Error(`API login for ${role} failed: ${login.status}`);
    tokens[role] = (await login.json()).token;
  }
  const res = await fetch(`${E.API_URL}${url}`, { method, headers: { ...headers, Authorization: `Bearer ${tokens[role]}` }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json };
}

/** Read-only SQL against the throw-away e2e database named in the harness pid file; refuses anything else. */
function db(sql) {
  const pids = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'vansales-e2e-pids.json'), 'utf8'));
  if (!/^vansales_e2e_/.test(pids.db)) throw new Error('refusing to query a database that is not an e2e scratch database');
  const c = E.adminConnection();
  const r = spawnSync(E.pgBin('psql'), ['-h', c.host, '-p', c.port, '-U', c.user, '-d', pids.db, '-At', '-c', sql], { env: { ...process.env, PGPASSWORD: c.password }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr}`);
  return r.stdout.trim();
}
const count = (sql) => Number(db(sql));
const shot = (page, name) => page.screenshot({ path: path.join('e2e-results', 'screenshots', `${name}.png`), fullPage: true });

module.exports = { state, openAs, apiAs, db, count, shot };
