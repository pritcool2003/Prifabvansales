/**
 * M4.4.5B-S2.0a session identity integrity: PURE CORE ONLY (not wired into the application).
 * STATIC FILE: imports no database code (fs, path, vm, node:test, assert, typescript, jsonwebtoken only). jsonwebtoken is used only to
 * sign representative tokens with a dummy, test-only secret for the session-record size gate; no real secret or credential is used.
 *
 * The tests EXECUTE mobile-app/src/services/{sessionRecord,credentialManager,authFlow}.ts (transpiled, run in a vm) against the real
 * S1 SessionBinding. Only the edges are faked: the secure key-value store (with a write log and controllable failures) and the
 * refresh / identity transports (controlled promises, no real timers, no network).
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const SERVICES = path.join(__dirname, '..', 'mobile-app', 'src', 'services');
const ALLOWED_IMPORTS = new Set(['sessionRecord', 'credentialManager', 'authFlow', 'sessionBinding']);

function loadModules() {
  const cache = new Map();
  const sandbox = { console, setTimeout, clearTimeout, Promise, Error, TypeError, Symbol, Map, Set, Date, Math, JSON, Number, String, Object, Array };
  const context = vm.createContext(sandbox);
  const load = (name) => {
    if (!ALLOWED_IMPORTS.has(name)) throw new Error(`forbidden import from a pure S2.0a module: ${name}`);
    if (cache.has(name)) return cache.get(name).exports;
    const file = path.join(SERVICES, `${name}.ts`);
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
    const mod = { exports: {} };
    cache.set(name, mod);
    const fn = vm.runInContext(`(function (exports, require, module) {${out}\n})`, context);
    fn(mod.exports, (spec) => {
      if (!spec.startsWith('./')) throw new Error(`forbidden import from a pure S2.0a module: ${spec}`);
      return load(spec.slice(2));
    }, mod);
    return mod.exports;
  };
  return { sessionRecord: load('sessionRecord'), credentialManager: load('credentialManager'), authFlow: load('authFlow'), sessionBinding: load('sessionBinding') };
}

const plain = (v) => JSON.parse(JSON.stringify(v));
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = async (n = 10) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };
const isCode = (code) => (e) => (e && (e.code === code || (e.details && e.details.code === code))) || assert.fail(`expected ${code}, got ${e && (e.code || e.message)}`);

const KEY = 'auth_session_v2';
const LEGACY = ['auth_token', 'refresh_token', 'auth_user'];

function fakeKV(initial = {}) {
  const data = new Map(Object.entries(initial));
  const log = [];
  const hooks = {};
  return {
    data, log, hooks,
    async getItem(k) { log.push(['get', k]); if (hooks.get) { const r = await hooks.get(k); if (r !== undefined) return r; } return data.has(k) ? data.get(k) : null; },
    async setItem(k, v) { log.push(['set', k]); if (hooks.set) await hooks.set(k, v); data.set(k, v); },
    async deleteItem(k) { log.push(['del', k]); if (hooks.del) await hooks.del(k); data.delete(k); },
  };
}

function fakeRefresh() {
  const calls = [];
  const pending = [];
  const fn = (refreshToken) => { calls.push(refreshToken); const d = deferred(); pending.push(d); return d.promise; };
  return { fn, calls, pending };
}

function world(initial) {
  const m = loadModules();
  const session = new m.sessionBinding.SessionBinding();
  const kv = fakeKV(initial);
  const refresh = fakeRefresh();
  const manager = new m.credentialManager.CredentialManager({ kv, session, refresh: refresh.fn, now: () => '2026-11-26T00:00:00.000Z' });
  return { m, session, kv, refresh, manager };
}

const A = { sessionId: 'a1', accountId: 'acc-A', role: 'SALESMAN', accessToken: 'AT-A1', refreshToken: 'RT-A1' };
const B = { sessionId: 'b1', accountId: 'acc-B', role: 'SALESMAN', accessToken: 'AT-B1', refreshToken: 'RT-B1' };
const recordFor = (m, f, v = 0) => m.sessionRecord.encodeRecord(m.sessionRecord.createRecord({ ...f, credentialVersion: v, verifiedAt: '2026-11-25T00:00:00.000Z' }));

async function signIn(w, f = A, display) {
  const gen = w.manager.beginSessionChange();
  return w.manager.commitLogin(gen, f, display);
}

// ---------------------------------------------------------------------------------------------------------------------------
// sessionRecord: codec, size, tombstone, legacy detection, mirror
// ---------------------------------------------------------------------------------------------------------------------------

test('R1 codec: a minimal record round-trips, holds no name or email, and every stored form is classified (none, record, tombstone, corrupt)', () => {
  const { sessionRecord: R } = loadModules();
  const rec = R.createRecord({ ...A, credentialVersion: 3, verifiedAt: null });
  const raw = R.encodeRecord(rec);
  assert.deepEqual(Object.keys(JSON.parse(raw)), ['v', 'sessionId', 'accountId', 'role', 'accessToken', 'refreshToken', 'credentialVersion', 'verifiedAt']);
  assert.equal(/name|email/i.test(raw), false);
  assert.deepEqual(plain(R.decodeStored(raw)), { kind: 'record', record: plain(rec) });
  assert.equal(R.decodeStored(null).kind, 'none');
  assert.equal(R.decodeStored('{not json').kind, 'corrupt');
  assert.equal(R.decodeStored(JSON.stringify({ v: 1, sessionId: 'x' })).kind, 'corrupt');
  const tomb = R.decodeStored(R.encodeTombstone('a1', '2026-11-26T00:00:00.000Z'));
  assert.deepEqual(plain(tomb), { kind: 'tombstone', sessionId: 'a1' });
  for (const bad of [{ ...A, accountId: '' }, { ...A, accessToken: 1 }, { ...A, credentialVersion: -1 }, { ...A, credentialVersion: 1.5 }]) {
    assert.throws(() => R.createRecord({ credentialVersion: 0, verifiedAt: null, ...bad }), isCode('SESSION_RECORD_INVALID'));
  }
});

test('R2 UTF-8 byte length matches Node for ASCII, Arabic, emoji and a lone surrogate', () => {
  const { sessionRecord: R } = loadModules();
  for (const s of ['', 'abc', 'محمد الأحمد', 'a😀b', 'x\uD800y', 'é'.repeat(300)]) assert.equal(R.utf8ByteLength(s), Buffer.byteLength(s, 'utf8'), JSON.stringify(s));
});

test('R3 SIZE GATE: records built from representative server-shaped tokens stay at or under the 1,800-byte cap (2,048-byte SecureStore limit)', (t) => {
  const jwt = require('jsonwebtoken');
  const { sessionRecord: R } = loadModules();
  assert.equal(R.RECORD_BYTE_CAP, 1800);
  assert.equal(R.SECURE_STORE_VALUE_LIMIT, 2048);
  const SECRET = 'test-only-dummy-secret-not-a-real-key'; // never a real credential
  const uuid = '3f2a9c4e-8b1d-4e6f-9a2b-7c5d1e0f4a3b';
  const cases = [
    { name: 'typical', email: 'salesman.one@vansales-demo.ae', role: 'SALESMAN' },
    { name: 'long-email-64', email: `${'s'.repeat(51)}@example.com`, role: 'ACCOUNTANT' },
    { name: 'unicode-email', email: `${'مندوب'.repeat(8)}@مثال.امارات`, role: 'SALESMAN' },
    { name: 'extreme-email-254', email: `${'x'.repeat(64)}@${'d'.repeat(185)}.com`, role: 'WAREHOUSE_SUPERVISOR' },
    { name: 'extreme-plus-2-future-claims', email: `${'x'.repeat(64)}@${'d'.repeat(185)}.com`, role: 'WAREHOUSE_SUPERVISOR', extra: { tenantId: 'z'.repeat(64), deviceId: 'y'.repeat(64) } },
  ];
  const measured = [];
  for (const c of cases) {
    const accessToken = jwt.sign({ userId: uuid, email: c.email, role: c.role, ...(c.extra || {}) }, SECRET, { expiresIn: '15m' });
    const refreshToken = jwt.sign({ userId: uuid, type: 'refresh', ...(c.extra || {}) }, SECRET, { expiresIn: '7d' });
    const raw = R.encodeRecord(R.createRecord({ sessionId: uuid, accountId: uuid, role: c.role, accessToken, refreshToken, credentialVersion: 999999, verifiedAt: '2026-11-26T00:00:00.000Z' }));
    const bytes = R.utf8ByteLength(raw);
    assert.equal(bytes, Buffer.byteLength(raw, 'utf8'));
    measured.push({ case: c.name, accessTokenBytes: accessToken.length, refreshTokenBytes: refreshToken.length, recordBytes: bytes });
    assert.ok(bytes <= 1800, `${c.name}: ${bytes} bytes exceeds the 1,800-byte cap`);
  }
  t.diagnostic(`SIZE_GATE ${JSON.stringify(measured)}`);
});

test('R4 an oversized record is refused before anything is written: no SecureStore set or delete, no account, no ticket', async () => {
  const w = world();
  await assert.rejects(signIn(w, { ...A, accessToken: 'x'.repeat(1900) }), isCode('SESSION_RECORD_TOO_LARGE'));
  assert.equal(w.kv.log.filter(([op]) => op !== 'get').length, 0);
  assert.equal(w.session.accountId(), null);
  assert.equal(w.manager.ticket(), null);
});

test('R5 legacy detection never yields an account; the mirror writes exactly the three legacy keys from the committed record', () => {
  const { sessionRecord: R } = loadModules();
  assert.equal(R.detectLegacy({ accessToken: null, refreshToken: null, profile: null }).kind, 'absent');
  const legacy = plain(R.detectLegacy({ accessToken: 'AT-OLD', refreshToken: 'RT-OLD', profile: JSON.stringify({ id: 'acc-OLD' }) }));
  assert.deepEqual(legacy, { kind: 'legacy-unverified' });
  const mirror = plain(R.buildLegacyMirror(R.createRecord({ ...A, credentialVersion: 0, verifiedAt: null }), { name: 'Ali', email: 'ali@x.ae' }));
  assert.deepEqual(mirror.map((e) => e.key), LEGACY);
  assert.equal(mirror[0].value, 'AT-A1');
  assert.equal(mirror[1].value, 'RT-A1');
  assert.deepEqual(JSON.parse(mirror[2].value), { id: 'acc-A', role: 'SALESMAN', name: 'Ali', email: 'ali@x.ae' });
});

// ---------------------------------------------------------------------------------------------------------------------------
// credentialManager: login commit, mirror, failures
// ---------------------------------------------------------------------------------------------------------------------------

test('M1 login commit: stale legacy keys are deleted BEFORE the record is written, the record is read back, the mirror follows, and legacy keys are never read', async () => {
  const w = world({ auth_token: 'AT-OLD', refresh_token: 'RT-OLD', auth_user: '{"id":"acc-OLD"}' });
  const ticket = await signIn(w, A, { name: 'Ali', email: 'ali@x.ae' });
  const ops = w.kv.log.map(([op, k]) => `${op}:${k}`);
  assert.deepEqual(ops, ['del:auth_token', 'del:refresh_token', 'del:auth_user', `set:${KEY}`, `get:${KEY}`, 'set:auth_token', 'set:refresh_token', 'set:auth_user']);
  assert.deepEqual(plain(ticket), { sessionId: 'a1', epoch: w.session.state().epoch, accountId: 'acc-A', credentialVersion: 0, accessToken: 'AT-A1' });
  assert.equal(w.session.accountId(), 'acc-A');
  assert.equal(w.manager.status(), 'verified');
  assert.equal(w.kv.data.get('auth_token'), 'AT-A1');
  assert.equal(w.kv.data.get('refresh_token'), 'RT-A1');
});

test('M2 a mirror failure after a committed record does not undo the session and is reported', async () => {
  const w = world();
  w.kv.hooks.set = async (k) => { if (k === 'auth_user') throw new Error('keystore busy'); };
  const ticket = await signIn(w, A);
  assert.equal(w.manager.isCurrent(ticket), true);
  assert.match(String(w.manager.lastMirrorError()), /keystore busy/);
});

test('M3 login: a rejected record write whose read-back still shows the old value is NOT committed: no account, no mirror, no ticket', async () => {
  const w = world({ [KEY]: 'previous-raw' });
  w.kv.hooks.set = async (k) => { if (k === KEY) throw new Error('write failed'); };
  w.kv.hooks.get = async (k) => (k === KEY ? 'previous-raw' : undefined);
  await assert.rejects(signIn(w, A), isCode('CREDENTIAL_WRITE_FAILED'));
  assert.equal(w.session.accountId(), null);
  assert.equal(w.manager.ticket(), null);
  assert.equal(w.kv.log.filter(([op, k]) => op === 'set' && LEGACY.includes(k)).length, 0);
});

test('M4 a write that rejects but whose read-back shows the new value counts as committed (single-record commit, verified by read-back)', async () => {
  const w = world();
  w.kv.hooks.set = async (k, v) => { if (k === KEY) { w.kv.data.set(k, v); throw new Error('reported failure after write'); } };
  const ticket = await signIn(w, A);
  assert.equal(w.manager.isCurrent(ticket), true);
});

test('M5 a silently dropped write (set resolves, read-back differs) is detected and not committed', async () => {
  const w = world();
  w.kv.hooks.get = async (k) => (k === KEY ? null : undefined);
  await assert.rejects(signIn(w, A), isCode('CREDENTIAL_WRITE_FAILED'));
  assert.equal(w.manager.ticket(), null);
});

// ---------------------------------------------------------------------------------------------------------------------------
// credentialManager: refresh (single flight, compare-and-set, stale, failures)
// ---------------------------------------------------------------------------------------------------------------------------

test('F2b two simultaneous 401s for one session start ONE refresh; both callers get the same new ticket; one record write', async () => {
  const w = world();
  const t0 = await signIn(w, A);
  const before = w.kv.log.length;
  const p1 = w.manager.refresh(t0);
  const p2 = w.manager.refresh(t0);
  await flush();
  assert.deepEqual(w.refresh.calls, ['RT-A1']);
  w.refresh.pending[0].resolve({ kind: 'ok', accessToken: 'AT-A2', refreshToken: 'RT-A2' });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.kind, 'refreshed');
  assert.deepEqual(plain(r1.ticket), plain(r2.ticket));
  assert.equal(r1.ticket.credentialVersion, 1);
  assert.equal(r1.ticket.accessToken, 'AT-A2');
  assert.equal(w.kv.log.slice(before).filter(([op, k]) => op === 'set' && k === KEY).length, 1);
  assert.equal(JSON.parse(w.kv.data.get(KEY)).refreshToken, 'RT-A2');
});

test('F2 a refresh started under A that completes after B signed in is discarded: B record untouched, no write after B commit', async () => {
  const w = world();
  const tA = await signIn(w, A);
  const p = w.manager.refresh(tA);
  await flush();
  const tB = await signIn(w, B);
  const afterB = w.kv.log.length;
  w.refresh.pending[0].resolve({ kind: 'ok', accessToken: 'AT-A2', refreshToken: 'RT-A2' });
  await assert.rejects(p, isCode('ACCOUNT_CHANGED'));
  assert.equal(w.kv.log.slice(afterB).filter(([op]) => op !== 'get').length, 0);
  assert.equal(JSON.parse(w.kv.data.get(KEY)).accountId, 'acc-B');
  assert.equal(w.manager.isCurrent(tB), true);
  assert.equal(w.manager.isCurrent(tA), false);
});

test('F2 logout during a refresh: the late refresh result is discarded and the record stays removed', async () => {
  const w = world();
  const tA = await signIn(w, A);
  const p = w.manager.refresh(tA);
  await flush();
  const ended = await w.manager.endSession();
  assert.equal(ended.kind, 'ended');
  const afterLogout = w.kv.log.length;
  w.refresh.pending[0].resolve({ kind: 'ok', accessToken: 'AT-A2', refreshToken: 'RT-A2' });
  await assert.rejects(p, isCode('ACCOUNT_CHANGED'));
  assert.equal(w.kv.log.slice(afterLogout).filter(([op]) => op === 'set').length, 0);
  assert.equal(w.kv.data.has(KEY), false);
  assert.equal(w.session.accountId(), null);
});

test('R11 out-of-order: a caller holding an older credential version gets the current ticket without a new refresh; each flight commits once', async () => {
  const w = world();
  const t0 = await signIn(w, A);
  const p1 = w.manager.refresh(t0);
  await flush();
  w.refresh.pending[0].resolve({ kind: 'ok', accessToken: 'AT-A2', refreshToken: 'RT-A2' });
  const r1 = await p1;
  const stale = await w.manager.refresh(t0);
  assert.equal(stale.kind, 'already');
  assert.equal(stale.ticket.credentialVersion, 1);
  assert.equal(w.refresh.calls.length, 1);
  const p2 = w.manager.refresh(r1.ticket);
  await flush();
  w.refresh.pending[1].resolve({ kind: 'ok', accessToken: 'AT-A3', refreshToken: 'RT-A3' });
  assert.equal((await p2).ticket.credentialVersion, 2);
  assert.deepEqual(w.refresh.calls, ['RT-A1', 'RT-A2']);
});

test('F2c a network failure or timeout during refresh never clears the session', async () => {
  for (const failure of [(d) => d.reject(new Error('Request timeout')), (d) => d.resolve({ kind: 'unavailable' })]) {
    const w = world();
    const t0 = await signIn(w, A);
    const before = w.kv.log.length;
    const p = w.manager.refresh(t0);
    await flush();
    failure(w.refresh.pending[0]);
    assert.equal((await p).kind, 'unavailable');
    assert.equal(w.kv.log.slice(before).filter(([op]) => op !== 'get').length, 0);
    assert.equal(w.manager.isCurrent(t0), true);
    assert.equal(JSON.parse(w.kv.data.get(KEY)).refreshToken, 'RT-A1');
  }
});

test('R3 a refusal for the CURRENT session clears it (tombstone, legacy keys, record); a refusal arriving after B signed in clears nothing', async () => {
  const w = world();
  const tA = await signIn(w, A);
  const p = w.manager.refresh(tA);
  await flush();
  w.refresh.pending[0].resolve({ kind: 'refused' });
  assert.equal((await p).kind, 'refused');
  assert.equal(w.session.accountId(), null);
  assert.equal(w.kv.data.has(KEY), false);
  for (const k of LEGACY) assert.equal(w.kv.data.has(k), false);

  const w2 = world();
  const tA2 = await signIn(w2, A);
  const p2 = w2.manager.refresh(tA2);
  await flush();
  const tB = await signIn(w2, B);
  const afterB = w2.kv.log.length;
  w2.refresh.pending[0].resolve({ kind: 'refused' });
  await assert.rejects(p2, isCode('ACCOUNT_CHANGED'));
  assert.equal(w2.kv.log.slice(afterB).filter(([op]) => op !== 'get').length, 0);
  assert.equal(w2.manager.isCurrent(tB), true);
});

test('R5b a refresh whose record write is rejected writes no other key (no fallback store) and reports persisted:false; memory follows the server', async () => {
  const w = world();
  const t0 = await signIn(w, A);
  w.kv.hooks.set = async (k) => { if (k === KEY) throw new Error('keychain write failed'); };
  const before = w.kv.log.length;
  const p = w.manager.refresh(t0);
  await flush();
  w.refresh.pending[0].resolve({ kind: 'ok', accessToken: 'AT-A2', refreshToken: 'RT-A2' });
  const r = await p;
  assert.equal(r.kind, 'refreshed');
  assert.equal(r.persisted, false);
  assert.deepEqual(w.kv.log.slice(before).filter(([op]) => op === 'set').map(([, k]) => k), [KEY]);
  assert.equal(r.ticket.accessToken, 'AT-A2');
});

test('S1 same-account logout and re-login is a new session: tickets of the old session are refused everywhere', async () => {
  const w = world();
  const old = await signIn(w, A);
  await w.manager.endSession();
  const fresh = await signIn(w, { ...A, sessionId: 'a2', accessToken: 'AT-A9', refreshToken: 'RT-A9' });
  assert.equal(w.manager.isCurrent(old), false);
  assert.equal(w.manager.isCurrent(fresh), true);
  assert.throws(() => w.manager.assertCurrent(old), isCode('ACCOUNT_CHANGED'));
  await assert.rejects(w.manager.refresh(old), isCode('ACCOUNT_CHANGED'));
  assert.equal(w.refresh.calls.length, 0);
});

test('S1 an epoch change made by the existing S1 session code (invalidate) also makes manager tickets stale', async () => {
  const w = world();
  const t = await signIn(w, A);
  w.session.invalidate();
  assert.equal(w.manager.isCurrent(t), false);
  assert.equal(w.manager.ticket(), null);
});

test('L1 logout while a login commit is in flight: the commit is refused and the final state is signed out', async () => {
  const w = world();
  const gate = deferred();
  w.kv.hooks.set = async (k) => { if (k === KEY && !gate.used) { gate.used = true; await gate.promise; } };
  const gen = w.manager.beginSessionChange();
  const commit = w.manager.commitLogin(gen, A);
  await flush();
  const ending = w.manager.endSession();
  gate.resolve();
  await assert.rejects(commit, isCode('ACCOUNT_CHANGED'));
  await ending;
  assert.equal(w.session.accountId(), null);
  assert.equal(w.manager.ticket(), null);
  assert.equal(w.kv.data.has(KEY), false);
});

// ---------------------------------------------------------------------------------------------------------------------------
// logout tombstone and load (restore read)
// ---------------------------------------------------------------------------------------------------------------------------

test('T1 logout writes a tombstone first; if the record delete fails the tombstone blocks the next restore; if both fail logout is incomplete', async () => {
  const w = world();
  await signIn(w, A);
  w.kv.hooks.del = async (k) => { if (k === KEY) throw new Error('delete failed'); };
  const r = await w.manager.endSession();
  assert.equal(r.kind, 'ended');
  assert.equal(w.kv.data.has(KEY), true);
  const next = world(Object.fromEntries(w.kv.data));
  assert.equal((await next.manager.load()).kind, 'tombstone');
  assert.equal(next.session.accountId(), null);

  const w2 = world();
  await signIn(w2, A);
  w2.kv.hooks.set = async (k) => { if (k === KEY) throw new Error('set failed'); };
  w2.kv.hooks.del = async (k) => { if (k === KEY) throw new Error('delete failed'); };
  w2.kv.hooks.get = async (k) => (k === KEY ? 'unchanged' : undefined);
  assert.equal((await w2.manager.endSession()).kind, 'incomplete');
  assert.equal(w2.session.accountId(), null);
});

test('T2 logout keeps the tombstone when a legacy key cannot be deleted (the record is removed only after the legacy keys)', async () => {
  const w = world();
  await signIn(w, A);
  w.kv.hooks.del = async (k) => { if (k === 'refresh_token') throw new Error('legacy delete failed'); };
  await w.manager.endSession();
  assert.equal(w.m.sessionRecord.decodeStored(w.kv.data.get(KEY)).kind, 'tombstone');
});

test('L2 restore read failure: credential-unknown, nothing deleted or written, no ticket', async () => {
  const w = world();
  w.kv.hooks.get = async () => { throw new Error('keychain locked'); };
  assert.equal((await w.manager.load()).kind, 'credential-unknown');
  assert.equal(w.kv.log.filter(([op]) => op !== 'get').length, 0);
  assert.equal(w.manager.ticket(), null);
  assert.equal(w.manager.status(), 'credential-unknown');
});

test('L3 restore: a stored record is adopted as restored-unverified without reading legacy keys; legacy-only storage adopts NO account', async () => {
  const w0 = world();
  const w = world({ [KEY]: recordFor(w0.m, A, 4), auth_token: 'AT-OTHER' });
  const r = await w.manager.load();
  assert.equal(r.kind, 'restored');
  assert.equal(r.ticket.credentialVersion, 4);
  assert.equal(w.session.accountId(), 'acc-A');
  assert.equal(w.manager.status(), 'restored-unverified');
  assert.equal(w.kv.log.filter(([, k]) => LEGACY.includes(k)).length, 0);

  const legacy = world({ auth_token: 'AT-B', refresh_token: 'RT-B', auth_user: '{"id":"acc-A"}' });
  assert.equal((await legacy.manager.load()).kind, 'legacy-unverified');
  assert.equal(legacy.session.accountId(), null);
  assert.equal(legacy.manager.ticket(), null);
  assert.equal(legacy.kv.log.filter(([op]) => op !== 'get').length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------------
// authFlow (pure orchestration): F1, F1b at core level, verification, login generation
// ---------------------------------------------------------------------------------------------------------------------------

function identity() {
  const calls = [];
  const pending = [];
  const fn = (token) => { calls.push(token); const d = deferred(); pending.push(d); return d.promise; };
  return { fn, calls, pending };
}

test('F1 a restore whose identity answer arrives after B signed in has NO effect: B stays, nothing is written, A is not adopted', async () => {
  const w0 = world();
  const w = world({ [KEY]: recordFor(w0.m, A) });
  const id = identity();
  const restoring = w.m.authFlow.restoreSession({ manager: w.manager, verifyIdentity: id.fn, identityProofAvailable: true });
  await flush();
  assert.deepEqual(id.calls, ['AT-A1']);
  const tB = await signIn(w, B);
  const afterB = w.kv.log.length;
  id.pending[0].resolve({ kind: 'user', id: 'acc-A' });
  assert.equal((await restoring).kind, 'stale');
  assert.equal(w.kv.log.slice(afterB).filter(([op]) => op !== 'get').length, 0);
  assert.equal(w.session.accountId(), 'acc-B');
  assert.equal(w.manager.isCurrent(tB), true);
});

test('F1b a restore that fails (timeout or 401) after B signed in deletes nothing and does not refresh with B\'s token', async () => {
  for (const outcome of [{ kind: 'unavailable' }, { kind: 'unauthorized' }]) {
    const w0 = world();
    const w = world({ [KEY]: recordFor(w0.m, A) });
    const id = identity();
    const restoring = w.m.authFlow.restoreSession({ manager: w.manager, verifyIdentity: id.fn, identityProofAvailable: true });
    await flush();
    await signIn(w, B);
    const afterB = w.kv.log.length;
    id.pending[0].resolve(outcome);
    assert.equal((await restoring).kind, 'stale');
    assert.equal(w.kv.log.slice(afterB).filter(([op]) => op !== 'get').length, 0);
    assert.equal(w.refresh.calls.length, 0);
    assert.equal(JSON.parse(w.kv.data.get(KEY)).accountId, 'acc-B');
  }
});

test('F1 a restore READ still in progress when B signs in adopts nothing (the login waits for the lock; the restore ends stale)', async () => {
  const w0 = world();
  const w = world({ [KEY]: recordFor(w0.m, A) });
  const gate = deferred();
  w.kv.hooks.get = async (k) => { if (k === KEY && !gate.used) { gate.used = true; await gate.promise; } return undefined; };
  const loading = w.manager.load();
  await flush();
  const login = signIn(w, B);
  await flush();
  gate.resolve();
  assert.equal((await loading).kind, 'stale');
  const tB = await login;
  assert.equal(w.session.accountId(), 'acc-B');
  assert.equal(w.manager.isCurrent(tB), true);
  assert.equal(w.kv.log.filter(([op, k]) => op === 'del' && k === KEY).length, 0);
});

test('V1 identity verification: without the cookie-isolation condition the identity call is never made; with it, 401 then refresh then a matching id verifies', async () => {
  const w0 = world();
  const off = world({ [KEY]: recordFor(w0.m, A) });
  const id0 = identity();
  const r0 = await off.m.authFlow.restoreSession({ manager: off.manager, verifyIdentity: id0.fn, identityProofAvailable: false });
  assert.equal(r0.kind, 'restored-unverified');
  assert.equal(id0.calls.length, 0);

  const w = world({ [KEY]: recordFor(w0.m, A) });
  const id = identity();
  const restoring = w.m.authFlow.restoreSession({ manager: w.manager, verifyIdentity: id.fn, identityProofAvailable: true });
  await flush();
  id.pending[0].resolve({ kind: 'unauthorized' });
  await flush();
  w.refresh.pending[0].resolve({ kind: 'ok', accessToken: 'AT-A2', refreshToken: 'RT-A2' });
  await flush();
  assert.deepEqual(id.calls, ['AT-A1', 'AT-A2']);
  id.pending[1].resolve({ kind: 'user', id: 'acc-A' });
  const r = await restoring;
  assert.equal(r.kind, 'verified');
  assert.equal(w.manager.status(), 'verified');
});

test('V2 an identity answer for a DIFFERENT account ends the restored session (tombstone and delete); nothing is adopted', async () => {
  const w0 = world();
  const w = world({ [KEY]: recordFor(w0.m, A) });
  const id = identity();
  const restoring = w.m.authFlow.restoreSession({ manager: w.manager, verifyIdentity: id.fn, identityProofAvailable: true });
  await flush();
  id.pending[0].resolve({ kind: 'user', id: 'acc-B' });
  assert.equal((await restoring).kind, 'mismatch');
  assert.equal(w.session.accountId(), null);
  assert.equal(w.kv.data.has(KEY), false);
});

test('V3 restore offline (identity unavailable) keeps the restored record unverified and writes nothing', async () => {
  const w0 = world();
  const w = world({ [KEY]: recordFor(w0.m, A) });
  const id = identity();
  const restoring = w.m.authFlow.restoreSession({ manager: w.manager, verifyIdentity: id.fn, identityProofAvailable: true });
  await flush();
  id.pending[0].resolve({ kind: 'unavailable' });
  assert.equal((await restoring).kind, 'restored-unverified');
  assert.equal(w.kv.log.filter(([op]) => op !== 'get').length, 0);
});

test('G1 login generation: an older login whose server answer arrives after a newer login started is never committed', async () => {
  const w = world();
  const first = deferred();
  const second = deferred();
  const answers = [first, second];
  let n = 0;
  const transport = () => answers[n++].promise;
  const ids = ['s-old', 's-new'];
  let k = 0;
  const pOld = w.m.authFlow.loginSession({ manager: w.manager, transport, newSessionId: () => ids[k++] });
  await flush();
  const pNew = w.m.authFlow.loginSession({ manager: w.manager, transport, newSessionId: () => ids[k++] });
  await flush();
  second.resolve({ user: { id: 'acc-B', role: 'SALESMAN' }, token: 'AT-B1', refreshToken: 'RT-B1' });
  const rNew = await pNew;
  first.resolve({ user: { id: 'acc-A', role: 'SALESMAN' }, token: 'AT-A1', refreshToken: 'RT-A1' });
  const rOld = await pOld;
  assert.equal(rOld.kind, 'stale');
  assert.equal(rNew.kind, 'signed-in');
  assert.equal(w.session.accountId(), 'acc-B');
  assert.equal(JSON.parse(w.kv.data.get(KEY)).accountId, 'acc-B');
});

// ---------------------------------------------------------------------------------------------------------------------------
// scope: pure, not wired, S1 untouched
// ---------------------------------------------------------------------------------------------------------------------------

test('SC1 scope: the three modules import only each other and sessionBinding; only api.ts uses credentialManager (S2.0b); sessionRecord and authFlow are not wired (S2.0c)', () => {
  const names = ['sessionRecord', 'credentialManager', 'authFlow'];
  for (const n of names) {
    // comments are stripped: the modules' documentation names the platform pieces they deliberately do NOT use
    const src = fs.readFileSync(path.join(SERVICES, `${n}.ts`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    const specs = [...src.matchAll(/(?:from\s+|require\()\s*['"]([^'"]+)['"]/g)].map((x) => x[1]);
    for (const s of specs) assert.ok(['./sessionRecord', './credentialManager', './sessionBinding'].includes(s), `${n} imports ${s}`);
    assert.equal(/AsyncStorage|react-native|expo-secure-store|\bfetch\(|utils\/storage/.test(src), false, `${n} touches a platform edge`);
  }
  const appRoot = path.join(__dirname, '..', 'mobile-app');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const appFiles = walk(appRoot).filter((f) => /\.(ts|tsx|js)$/.test(f) && !names.some((n) => f.endsWith(`${n}.ts`)));
  const users = (re) => appFiles.filter((f) => re.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(appRoot, f).replace(/\\/g, '/'));
  assert.deepEqual(users(/['"][^'"]*\/(sessionRecord|authFlow)['"]/), [], 'restore / login orchestration and the session record are S2.0c');
  assert.deepEqual(users(/['"][^'"]*\/credentialManager['"]/), ['src/services/api.ts'], 'S2.0b wires the credential manager into the API client only');
});
