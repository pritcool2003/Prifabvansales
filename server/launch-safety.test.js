/**
 * M4.3C: server launch safety.
 *
 * Failure mode being prevented: `node server/index.js` started from the repository root made ts-node pick up the ROOT
 * tsconfig.json (the Next.js one: target es5, allowJs true), which silently recompiled the server's JavaScript to ES5.
 * `for...of` / spread over a Map or Set then iterated zero times, so reconciliations and settlements were stored WITHOUT
 * their items (HTTP 201, no error). These tests start the real server in every launch mode against an isolated database
 * and check the stored items through the HTTP response AND an independent database read.
 *
 * Needs a scratch PostgreSQL (scripts/run-tests.js provides one database per test file). The same file can be pointed at
 * another launcher with M43C_SERVER_ENTRY=<file name in server/> (used once to prove the tests fail on the pre-fix launcher).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const bcrypt = require('bcryptjs');
const ts = require('typescript');
const db = require('./database');
const { launchServer } = require('./test-api');

const root = path.join(__dirname, '..');
const ENTRY = process.env.M43C_SERVER_ENTRY || 'index.js';
const guard = () => require('./launchGuard'); // lazily, so the integration tests can run against a launcher that predates it
const run = `m43c${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const JWT = 'launch-safety-test-secret-0123456789abcdef0123456789';
let adminEmail; let adminPassword; let P1; let P2;

test.before(async () => {
  await db.initializeData(); // M4.3D: wait for the default series/settings before this file seeds overlapping series
  adminEmail = `${uniq('adm')}@example.com`; adminPassword = `Pw-${run}-Aa1!`;
  await db.prisma.user.create({ data: { email: adminEmail, password: await bcrypt.hash(adminPassword, 10), name: 'Launch Admin', role: 'ADMIN' } });
  P1 = (await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'L1', price: 10, stockQuantity: 0 } })).id;
  P2 = (await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'L2', price: 10, stockQuantity: 0 } })).id;
  await db.prisma.documentSeries.upsert({ where: { type_branch_active: { type: 'SET', branch: 'MAIN', active: true } }, update: {}, create: { type: 'SET', branch: 'MAIN', prefix: 'SET-25-', padding: 5, nextNo: 1, active: true } });
});
test.after(async () => { await db.prisma.$disconnect(); });

/* ------------------------------------------------------------------ helpers */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Starts the real server. `entry` is relative to `cwd`, exactly as an operator would type it. */
async function startServer({ cwd, entry, nodeEnv, extraEnv = {}, nodePath }) {
  const env = { ...process.env, NODE_ENV: nodeEnv, JWT_SECRET: JWT, DATABASE_URL: process.env.DATABASE_URL, DIRECT_URL: process.env.DATABASE_URL, CORS_ORIGINS: 'http://localhost:3000', ...extraEnv };
  for (const k of Object.keys(env)) if (k.startsWith('TS_NODE_') && !(k in extraEnv)) delete env[k];
  if (nodePath) env.NODE_PATH = nodePath;
  return launchServer({ cwd, entry, env }); // TEST-INFRA-RELIABILITY-1: OS-assigned port, reported by the exact child
}
/** Resolves 'up' when the API answers, or 'exited' if the process ends first. */
async function waitUpOrExit(srv, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (srv.exited()) return 'exited';
    if (srv.base) { try { const r = await fetch(`${srv.base}/api/auth/csrf`, { headers: { 'X-Test-Instance-Probe': '1' }, signal: AbortSignal.timeout(1500) }); if (r.status === 200 && r.headers.get('x-test-instance') === srv.nonce) return 'up'; } catch { /* not yet */ } }
    await sleep(300);
  }
  return 'timeout';
}
const call = async (srv, method, p, token, body) => {
  const r = await fetch(srv.base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Mobile-Client': 'vansales-native', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch { /* none */ }
  return { status: r.status, body: json };
};
const mkSalesman = (tag) => db.prisma.user.create({ data: { email: `${uniq(tag)}@example.com`, password: 'x', name: `Launch ${tag}`, role: 'SALESMAN' } });
let dayCounter = 0;
const nextDate = () => { dayCounter += 1; return `2024-03-${String(10 + dayCounter).padStart(2, '0')}`; }; // one settlement per salesman and date; each call uses a fresh salesman anyway

/** The two behaviours that were silently broken: reconciliation create (2 items) and settlement create (inventory items). */
async function exerciseItems(srv) {
  const login = await call(srv, 'POST', '/api/auth/login', null, { email: adminEmail, password: adminPassword });
  assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`);
  const token = login.body.token; assert.ok(token, 'mobile-client login returns a token');

  // 1. reconciliation with exactly two items over HTTP
  const a = await mkSalesman('rec');
  const created = await call(srv, 'POST', '/api/stock-ledger/reconciliations', token, { salesmanId: a.id, businessDate: nextDate(), items: [{ productId: P1, physicalClosingStock: 3 }, { productId: P2, physicalClosingStock: 5 }] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const dbItems = await db.prisma.stockReconciliationItem.count({ where: { reconciliationId: created.body.id } });
  assert.equal(dbItems, 2, `ITEMS LOST: the database holds ${dbItems} item(s) for a reconciliation created with 2 (HTTP response carried ${(created.body.items || []).length})`);
  assert.equal((created.body.items || []).length, 2, 'HTTP response carries both items');
  const listed = await call(srv, 'GET', `/api/stock-ledger/reconciliations?salesman_id=${a.id}`, token);
  assert.equal(listed.status, 200);
  assert.equal((listed.body.find((r) => r.id === created.body.id) || { items: [] }).items.length, 2, 'retrieval returns both items');

  // 2. settlement: its inventory lines and the linked reconciliation keep their items
  const b = await mkSalesman('set');
  const s = await call(srv, 'POST', '/api/settlements', token, { salesmanId: b.id, businessDate: nextDate(), inventoryItems: [{ productId: P1, closingCount: 4 }, { productId: P2, closingCount: 6 }], denominations: [{ denomination: 100, count: 1 }] });
  assert.equal(s.status, 201, JSON.stringify(s.body));
  assert.ok(s.body.stockReconciliationId, 'settlement is linked to a stock reconciliation');
  const recItems = await db.prisma.stockReconciliationItem.count({ where: { reconciliationId: s.body.stockReconciliationId } });
  const setItems = await db.prisma.settlementInventoryItem.count({ where: { settlementId: s.body.id } });
  assert.equal(recItems, 2, `ITEMS LOST: linked reconciliation holds ${recItems} item(s), expected 2`);
  assert.equal(setItems, 2, `ITEMS LOST: settlement holds ${setItems} inventory line(s), expected 2`);
  const got = await call(srv, 'GET', `/api/settlements/${s.body.id}`, token);
  assert.equal(got.status, 200); assert.equal((got.body.inventoryItems || []).length, 2, 'retrieved settlement shows both inventory lines');
  return { reconciliationItems: dbItems, settlementReconciliationItems: recItems, settlementInventoryLines: setItems };
}
const guardLine = (srv) => (srv.output().match(/\[launch-guard\][^\n]*/) || [null])[0];

/* ------------------------------------------------------------------ unit: the guard itself */
test('guard: refuses the root Next.js configuration, an ES5 target, allowJs, and a missing configuration; accepts the server configuration', () => {
  const g = guard();
  const serverCfg = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(__dirname, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, __dirname);
  const rootCfg = ts.parseJsonConfigFileContent({ compilerOptions: { target: 'es5', allowJs: true } }, ts.sys, root);
  const svc = (configFilePath, options) => ({ configFilePath, config: { options } });
  assert.doesNotThrow(() => g.assertCompilerConfig(svc(path.join(__dirname, 'tsconfig.json'), serverCfg.options)), 'real server config is accepted');
  assert.throws(() => g.assertCompilerConfig(svc(path.join(root, 'tsconfig.json'), rootCfg.options)), /LAUNCH GUARD/, 'root tsconfig refused');
  assert.throws(() => g.assertCompilerConfig(svc(path.join(__dirname, 'tsconfig.json'), { ...serverCfg.options, target: ts.ScriptTarget.ES5 })), /LAUNCH GUARD/, 'ES5 refused even from the right file');
  assert.throws(() => g.assertCompilerConfig(svc(path.join(__dirname, 'tsconfig.json'), { ...serverCfg.options, allowJs: true })), /LAUNCH GUARD/, 'allowJs refused');
  assert.throws(() => g.assertCompilerConfig(svc(undefined, serverCfg.options)), /LAUNCH GUARD/, 'no configuration file refused');
  assert.deepEqual(g.assertCompilerConfig(null), { mode: 'plain-node' }, 'no ts-node (production) is fine');
});

test('canary: a Map/Set iteration check that FAILS when the code is recompiled to ES5 and passes on ES2022', () => {
  const g = guard();
  const src = `module.exports = (${g.mapSetIterationCanary.toString()})();`;
  const evalAt = (target) => { const out = ts.transpileModule(src, { compilerOptions: { target, module: ts.ModuleKind.CommonJS } }).outputText; const m = { exports: {} }; new Function('module', 'exports', out)(m, m.exports); return m.exports; };
  const good = evalAt(ts.ScriptTarget.ES2022); const bad = evalAt(ts.ScriptTarget.ES5);
  assert.equal(g.canaryPassed(good), true, `ES2022 result ${JSON.stringify(good)}`);
  assert.equal(g.canaryPassed(bad), false, `ES5 result ${JSON.stringify(bad)} must be detected (this is the exact failure that lost the items)`);
  assert.equal(bad.mapForOf, 0, 'ES5 recompile reproduces the zero-iteration bug');
  assert.equal(g.canaryPassed(g.mapSetIterationCanary()), true, 'the canary passes in this very process');
  assert.doesNotThrow(() => g.assertCanary());
});

/* ------------------------------------------------------------------ integration: real servers, every launch mode */
test('launch from the REPOSITORY ROOT in development stores exactly the items sent (the original failure case)', { timeout: 180000 }, async () => {
  const srv = await startServer({ cwd: root, entry: path.join('server', ENTRY), nodeEnv: 'development' });
  try {
    assert.equal(await waitUpOrExit(srv), 'up', `server did not start:\n${srv.output().slice(-1500)}`);
    const result = await exerciseItems(srv);
    assert.deepEqual(result, { reconciliationItems: 2, settlementReconciliationItems: 2, settlementInventoryLines: 2 });
    const line = guardLine(srv); assert.ok(line, 'startup prints a [launch-guard] line'); assert.match(line, /server[\\/]tsconfig\.json/, line); assert.match(line, /target=ES2022/, line); assert.match(line, /allowJs=false/, line);
    assert.doesNotMatch(line, /[\\/]project[\\/]tsconfig\.json/);
  } finally { await srv.stop(); }
});

test('launch from server/ in development (npm run server) stores exactly the items sent', { timeout: 180000 }, async () => {
  const srv = await startServer({ cwd: __dirname, entry: ENTRY, nodeEnv: 'development' });
  try {
    assert.equal(await waitUpOrExit(srv), 'up', `server did not start:\n${srv.output().slice(-1500)}`);
    assert.deepEqual(await exerciseItems(srv), { reconciliationItems: 2, settlementReconciliationItems: 2, settlementInventoryLines: 2 });
    const line = guardLine(srv); assert.ok(line); assert.match(line, /server[\\/]tsconfig\.json/, line); assert.match(line, /target=ES2022/, line);
  } finally { await srv.stop(); }
});

test('production mode (the Docker layout: compiled side-car JS, no ts-node) stores exactly the items sent', { timeout: 240000 }, async () => {
  // Dockerfile.backend runs `tsc -p server/tsconfig.json` so that every .ts has a .js beside it, then `node server/index.js` with NODE_ENV=production.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm43c-prod-'));
  try {
    fs.cpSync(__dirname, path.join(tmp, 'server'), { recursive: true, filter: (p) => !/node_modules|\.test\.js$|[\\/]scripts[\\/]|private_uploads|\.pre-m43c/.test(p) });
    fs.copyFileSync(path.join(root, 'package.json'), path.join(tmp, 'package.json'));
    const build = spawnSync(process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', path.join(__dirname, 'tsconfig.json'), '--outDir', path.join(tmp, 'server')], { cwd: root, encoding: 'utf8' });
    assert.equal(build.status, 0, `tsc failed:\n${build.stdout}${build.stderr}`);
    fs.mkdirSync(path.join(tmp, 'private_uploads'), { recursive: true });
    const srv = await startServer({ cwd: tmp, entry: path.join('server', ENTRY), nodeEnv: 'production', nodePath: path.join(root, 'node_modules') });
    try {
      assert.equal(await waitUpOrExit(srv), 'up', `production server did not start:\n${srv.output().slice(-2000)}`);
      assert.deepEqual(await exerciseItems(srv), { reconciliationItems: 2, settlementReconciliationItems: 2, settlementInventoryLines: 2 });
      const line = guardLine(srv); assert.ok(line, 'startup prints a [launch-guard] line'); assert.match(line, /plain node|ts-node not used/i, line);
    } finally { await srv.stop(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a wrong configuration forced through ts-node environment variables is never silent: either the server is still correct, or it refuses to start with a clear message', { timeout: 180000 }, async () => {
  const srv = await startServer({ cwd: root, entry: path.join('server', ENTRY), nodeEnv: 'development', extraEnv: { TS_NODE_PROJECT: path.join(root, 'tsconfig.json'), TS_NODE_COMPILER_OPTIONS: JSON.stringify({ target: 'es5', allowJs: true }) } });
  try {
    const state = await waitUpOrExit(srv);
    if (state === 'up') {
      // acceptable only if the items are still stored correctly
      assert.deepEqual(await exerciseItems(srv), { reconciliationItems: 2, settlementReconciliationItems: 2, settlementInventoryLines: 2 });
      const line = guardLine(srv); assert.ok(line); assert.match(line, /target=ES2022/, line);
    } else {
      assert.equal(state, 'exited', `unexpected state ${state}`);
      assert.notEqual(srv.exited().code, 0, 'exits with a failure code');
      assert.match(srv.output(), /LAUNCH GUARD/, `silent exit:\n${srv.output().slice(-800)}`);
      assert.match(srv.output(), /npm run server/, 'the message names the supported launch command');
    }
  } finally { await srv.stop(); }
});
