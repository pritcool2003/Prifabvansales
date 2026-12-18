/**
 * M4.3D: database initialization is awaitable, idempotent, concurrency-safe and visible when it fails.
 *
 * Background: database.js used to start initializeData() from its constructor without awaiting it and without a
 * conflict-safe insert (upsert with an empty update is SELECT-then-INSERT). Test files that seeded the same document
 * series right after `require('./database')` could collide on the unique key (type, branch, active), the API listened
 * (and logged "ready") before the defaults existed, and a failed initialization was only logged.
 *
 * Runs against the isolated per-file database from scripts/run-tests.js (a scratch PostgreSQL, never `vansales`).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const db = require('./database');
const { launchServer, apiEnv } = require('./test-api');

const { DatabaseWrapper, DEFAULT_DOCUMENT_SERIES } = db;
const TYPES = DEFAULT_DOCUMENT_SERIES.map((s) => s.type);
const serverDir = __dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fresh = () => new DatabaseWrapper({ autoInitialize: false }); // an independent starter: its own Prisma client, no automatic run
const closeAll = (ws) => Promise.all(ws.map((w) => w.prisma.$disconnect()));
const allSeries = () => db.prisma.documentSeries.findMany({ orderBy: [{ type: 'asc' }, { branch: 'asc' }, { active: 'desc' }, { id: 'asc' }] });
const defaults = () => db.prisma.documentSeries.findMany({ where: { branch: 'MAIN', active: true, type: { in: TYPES } }, orderBy: { type: 'asc' } });
const wipeAndReseed = async () => { // back to the pristine post-initialization state, independent of what a previous test did
  await db.prisma.documentSeries.deleteMany({}); await db.prisma.settingsCompany.deleteMany({});
  const w = fresh(); try { await w.initializeData(); } finally { await closeAll([w]); }
};

test.before(async () => { await db.initializeData(); });
test.after(async () => { await db.prisma.$disconnect(); });

test('the shared instance is initialized once awaited: defaults and company settings exist', async () => {
  await db.initializeData();
  assert.equal(db.isInitialized(), true); assert.equal(db.initError, null);
  const rows = await defaults();
  assert.deepEqual(rows.map((r) => r.type), [...TYPES].sort(), 'all nine default series exist for MAIN');
  for (const r of rows) { assert.equal(r.active, true); assert.equal(r.nextNo, 1); assert.equal(r.padding, 5); assert.equal(r.prefix, `${r.type}-25-`); }
  assert.equal(await db.prisma.settingsCompany.count({ where: { id: 1 } }), 1);
});

test('calling initialization twice (and a second starter after it) changes nothing: no duplicates, ids and values identical', async () => {
  await wipeAndReseed();
  const before = JSON.stringify(await allSeries());
  const w = fresh();
  try {
    const first = await w.initializeData(); const second = await w.initializeData();
    assert.equal(first, second, 'repeated calls on one instance share the same result');
    assert.equal(first.seriesCreated, 0, 'nothing was missing, so nothing is inserted');
  } finally { await closeAll([w]); }
  assert.equal(JSON.stringify(await allSeries()), before, 'table is byte-identical');
  assert.equal(await db.prisma.documentSeries.count(), TYPES.length);
});

test('concurrent and repeated calls on ONE instance share a single run', async () => {
  const w = fresh();
  try {
    const p1 = w.initializeData(); const p2 = w.initializeData(); const p3 = w.initializeData();
    assert.equal(p1, p2); assert.equal(p2, p3);
    await Promise.all([p1, p2, p3]);
    assert.equal(w.isInitialized(), true);
  } finally { await closeAll([w]); }
});

test('missing default series are created (only the missing ones) while existing ones keep their values', async () => {
  await wipeAndReseed();
  await db.prisma.documentSeries.update({ where: { type_branch_active: { type: 'SO', branch: 'MAIN', active: true } }, data: { nextNo: 42, prefix: 'X-', padding: 7 } });
  await db.prisma.documentSeries.deleteMany({ where: { type: { in: ['PO', 'APR'] } } });
  const w = fresh();
  try { const r = await w.initializeData(); assert.equal(r.seriesCreated, 2, JSON.stringify(r)); } finally { await closeAll([w]); }
  const rows = Object.fromEntries((await defaults()).map((r) => [r.type, r]));
  assert.equal(Object.keys(rows).length, 9);
  assert.deepEqual([rows.PO.prefix, rows.PO.padding, rows.PO.nextNo, rows.PO.active], ['PO-25-', 5, 1, true], 'recreated with the documented defaults');
  assert.deepEqual([rows.APR.prefix, rows.APR.padding, rows.APR.nextNo, rows.APR.active], ['APR-25-', 5, 1, true]);
  assert.deepEqual([rows.SO.prefix, rows.SO.padding, rows.SO.nextNo], ['X-', 7, 42], 'existing series is NOT reset');
});

test('existing counters, formats, branch and active status are never reset or overwritten (6 concurrent starters)', async () => {
  await wipeAndReseed();
  await db.prisma.documentSeries.update({ where: { type_branch_active: { type: 'SI', branch: 'MAIN', active: true } }, data: { nextNo: 1234, prefix: 'INV-', padding: 8 } });
  await db.prisma.documentSeries.update({ where: { type_branch_active: { type: 'RC', branch: 'MAIN', active: true } }, data: { nextNo: 77 } });
  await db.prisma.documentSeries.create({ data: { type: 'SO', branch: 'MAIN', prefix: 'OLD-', nextNo: 9, padding: 3, active: false } }); // retired series of the same type
  await db.prisma.documentSeries.create({ data: { type: 'SO', branch: 'DXB', prefix: 'DXB-', nextNo: 500, padding: 4, active: true } }); // another branch
  await db.prisma.settingsCompany.update({ where: { id: 1 }, data: { companyName: 'Customised Name LLC', currency: 'USD' } });
  const before = JSON.stringify(await allSeries());
  const ws = Array.from({ length: 6 }, fresh);
  try {
    const results = await Promise.allSettled(ws.map((w) => w.initializeData()));
    assert.deepEqual(results.map((r) => r.status), Array(6).fill('fulfilled'), JSON.stringify(results.filter((r) => r.status === 'rejected').map((r) => String(r.reason))));
    assert.equal(results.reduce((a, r) => a + r.value.seriesCreated, 0), 0, 'nothing was missing');
  } finally { await closeAll(ws); }
  assert.equal(JSON.stringify(await allSeries()), before, 'every series row (including the inactive one and the other branch) is byte-identical');
  const company = await db.prisma.settingsCompany.findUnique({ where: { id: 1 } });
  assert.equal(company.companyName, 'Customised Name LLC'); assert.equal(company.currency, 'USD');
  assert.equal(await db.reserveDocumentNumber('SI', 'MAIN'), 'INV-00001234', 'the counter continues where it was');
  assert.equal((await db.prisma.documentSeries.findFirst({ where: { type: 'SI', branch: 'MAIN', active: true } })).nextNo, 1235);
});

test('concurrent initialization from independent starters never fails and creates each default exactly once (25 rounds x 6 starters)', { timeout: 240000 }, async () => {
  for (let round = 1; round <= 25; round++) {
    await db.prisma.documentSeries.deleteMany({}); await db.prisma.settingsCompany.deleteMany({});
    const ws = Array.from({ length: 6 }, fresh);
    try {
      const results = await Promise.allSettled(ws.map((w) => w.initializeData()));
      const failed = results.filter((r) => r.status === 'rejected');
      assert.equal(failed.length, 0, `round ${round}: ${failed.map((r) => String(r.reason).slice(0, 300)).join(' | ')}`);
      assert.equal(results.reduce((a, r) => a + r.value.seriesCreated, 0), TYPES.length, `round ${round}: every default is inserted by exactly one starter`);
      assert.equal(results.reduce((a, r) => a + r.value.companySettingsCreated, 0), 1, `round ${round}: company settings inserted once`);
    } finally { await closeAll(ws); }
    assert.equal(await db.prisma.documentSeries.count(), TYPES.length, `round ${round}: no duplicate rows`);
  }
});

test('initialization racing with test setup: awaiting it first makes overlapping seeding safe (20 rounds); initialization itself never fails even against a legacy writer', { timeout: 240000 }, async () => {
  const seedLikeM3 = async () => { for (const [type, prefix] of [['SO', 'SO-'], ['CN', 'CN-'], ['ST', 'ST-'], ['RC', 'RC-'], ['SI', 'SI-'], ['SET', 'SET-']]) await db.prisma.documentSeries.upsert({ where: { type_branch_active: { type, branch: 'MAIN', active: true } }, update: {}, create: { type, branch: 'MAIN', prefix, padding: 6, nextNo: 1, active: true } }); };
  for (let round = 1; round <= 20; round++) {
    await db.prisma.documentSeries.deleteMany({});
    const a = fresh(); const b = fresh();
    try {
      await Promise.all([a.initializeData(), b.initializeData()]); // what the fixed test files now do first
      await seedLikeM3();                                           // the overlapping upserts can no longer collide with initialization
    } finally { await closeAll([a, b]); }
  }
  let initFailures = 0; let legacyFailures = 0;
  for (let round = 1; round <= 20; round++) {
    await db.prisma.documentSeries.deleteMany({});
    const w = fresh();
    try {
      const [init, legacy] = await Promise.allSettled([w.initializeData(), seedLikeM3()]); // the unsafe order: both at once
      if (init.status === 'rejected') initFailures += 1; if (legacy.status === 'rejected') legacyFailures += 1;
    } finally { await closeAll([w]); }
  }
  assert.equal(initFailures, 0, 'initialization is conflict-safe: it never fails because someone else inserted the same row');
  console.log(`      (informational) legacy upsert writer failed in ${legacyFailures} of 20 unsafe-order rounds: that writer, not initialization, is why tests now await first`);
});

test('a failed initialization is visible, reported not-ready, rejects with the original error, and can be retried', async () => {
  const w = fresh(); const real = w.prisma; const boom = new Error('boom: simulated database failure');
  const logged = []; const origError = console.error; console.error = (...a) => { logged.push(a.map(String).join(' ')); };
  try {
    w.prisma = { settingsCompany: { createMany: async () => { throw boom; } }, documentSeries: { findMany: async () => [], createMany: async () => ({ count: 0 }) } };
    await assert.rejects(w.initializeData(), (e) => e === boom, 'the ORIGINAL error reaches the caller (unrelated errors are not hidden or rewrapped)');
    assert.equal(w.isInitialized(), false, 'not ready'); assert.equal(w.initError, boom);
    assert.ok(logged.some((l) => /Error initializing database/.test(l) && /boom/.test(l)), `failure is logged: ${logged.join(' // ').slice(0, 200)}`);
    w.prisma = real; const ok = await w.initializeData(); // retry after the cause is gone
    assert.equal(w.isInitialized(), true); assert.equal(w.initError, null); assert.equal(typeof ok.seriesCreated, 'number');
  } finally { console.error = origError; await closeAll([w]); }
});

test('an error from the series insert is not swallowed either (no blanket conflict handling)', async () => {
  const w = fresh(); const real = w.prisma; const err = Object.assign(new Error('P2002-looking error from somewhere else'), { code: 'P2002' });
  const origError = console.error; console.error = () => {};
  try {
    w.prisma = { settingsCompany: real.settingsCompany, documentSeries: { findMany: async () => [], createMany: async () => { throw err; } } };
    await assert.rejects(w.initializeData(), (e) => e === err);
    assert.equal(w.isInitialized(), false);
  } finally { console.error = origError; w.prisma = real; await closeAll([w]); }
});

/* ------------------------------------------------------------------ API readiness (real server processes) */
// TEST-INFRA-RELIABILITY-1: OS-assigned port reported by the exact child (srv.port stays null until that child has bound it)
const startApi = async (databaseUrl) => launchServer({ cwd: serverDir, env: apiEnv({ jwt: 'db-init-test-secret-0123456789abcdef0123456789', databaseUrl }) });
const waitFor = async (srv, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (srv.exited()) return 'exited'; if (srv.base) { try { const r = await fetch(`${srv.base}/ready`, { headers: { 'X-Test-Instance-Probe': '1' }, signal: AbortSignal.timeout(1500) }); if (r.headers.get('x-test-instance') === srv.nonce) return `http ${r.status}`; } catch { /* not listening yet */ } } await sleep(300); } return 'timeout'; };

test('API: starts listening only after initialization succeeded; /ready is 200 and the log shows initialization before "Server running"', { timeout: 120000 }, async () => {
  const srv = await startApi(process.env.DATABASE_URL);
  try {
    assert.equal(await waitFor(srv, 60000), 'http 200', srv.output().slice(-1500));
    const body = await (await fetch(`${srv.base}/ready`)).json(); assert.equal(body.status, 'ready');
    const out = srv.output(); const iInit = out.search(/Database initialization completed/); const iListen = out.search(/Server running on/);
    assert.ok(iInit >= 0 && iListen >= 0 && iInit < iListen, `initialization must complete before the listener (init at ${iInit}, listen at ${iListen})`);
  } finally { await srv.stop(); }
});

test('API: when initialization fails the process says so, exits non-zero, never listens and never reports ready', { timeout: 120000 }, async () => {
  const name = `m43d_empty_${Date.now()}`; // a real, reachable database with no tables at all: initialization cannot succeed
  await db.prisma.$executeRawUnsafe(`CREATE DATABASE ${name}`);
  const u = new URL(process.env.DATABASE_URL); u.pathname = `/${name}`;
  const srv = await startApi(u.toString());
  try {
    const state = await waitFor(srv, 60000);
    assert.equal(state, 'exited', `server must not come up; state ${state}\n${srv.output().slice(-800)}`);
    assert.notEqual(srv.exited().code, 0, 'non-zero exit code');
    assert.match(srv.output(), /FATAL: database initialization failed/, 'the failure is visible');
    assert.match(srv.output(), /Error initializing database/, 'with the underlying error logged');
    assert.doesNotMatch(srv.output(), /Server running on|Database initialized and ready/, 'never claims to be running or ready');
    assert.equal(srv.port, null, 'the process never listened on any port');
  } finally { await srv.stop(); await db.prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); }
});

test('API: /ready answers 503 while required initialization has not succeeded and 200 afterwards', { timeout: 120000 }, async () => {
  const app = require('./index'); // not started as the main module: only the Express app
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const original = db.isInitialized;
  try {
    db.isInitialized = () => false;
    const pending = await fetch(`${base}/ready`); assert.equal(pending.status, 503); assert.deepEqual((await pending.json()).reason, 'database_initialization_pending');
    db.isInitialized = original;
    const ready = await fetch(`${base}/ready`); assert.equal(ready.status, 200); assert.equal((await ready.json()).status, 'ready');
  } finally { db.isInitialized = original; await new Promise((r) => server.close(r)); }
});
