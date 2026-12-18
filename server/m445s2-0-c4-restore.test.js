/**
 * M4.4.5B-S2.0 C4.1: safe restore behaviour (test-first). Run through scripts/run-tests.js.
 * STATIC FILE: imports no database code (fs, path, vm, node:test, assert, typescript only).
 *
 * The tests EXECUTE the real AuthContext.tsx (minimal hook runtime) on top of the real api.ts, credentialManager.ts, sessionBinding.ts,
 * syncStatus.ts and statementCache.ts in a vm (the C3 combined-harness technique). Only platform edges are faked: the secure store (access
 * log, controllable failures and pauses), AsyncStorage, the network (every request recorded, abort-aware, controllable), timers, the sync
 * engine and the device. Race ordering is decided ONLY by deferred promises (no arbitrary sleeps).
 *
 * Approved C4.1 decisions: D-C4-1/3/4/6, D-C4.1-a..e, P2 (no restore-path profile write), logoutInFlight guard.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8').replace(/\r/g, '');

function makeLoader(overrides) {
  const cache = new Map();
  const resolveFile = (from, spec) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const ext of ['', '.ts', '.tsx', '/index.ts']) { const f = base + ext; if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
    throw new Error(`cannot resolve ${spec} from ${from}`);
  };
  const keyOf = (file) => path.relative(SRC, file).replace(/\\/g, '/').replace(/\.(tsx?|js)$/, '');
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = { exports: {} }; cache.set(file, mod);
    const tsx = file.endsWith('.tsx');
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, jsx: tsx ? ts.JsxEmit.React : undefined } }).outputText;
    const req = (spec) => {
      if (Object.prototype.hasOwnProperty.call(overrides, spec)) return overrides[spec];
      if (spec.startsWith('.')) { const f = resolveFile(file, spec); const k = keyOf(f); if (Object.prototype.hasOwnProperty.call(overrides, k)) return overrides[k]; return load(f); }
      throw new Error(`unmocked package ${spec}`);
    };
    // AuthContext's 2 s loading timer is irrelevant here and must not keep the process alive: it gets inert timers
    const timers = tsx ? { setTimeout: () => 0, clearTimeout() {} } : { setTimeout: overrides.__setTimeout, clearTimeout: overrides.__clearTimeout };
    vm.runInNewContext(code, { module: mod, exports: mod.exports, require: req, console: overrides.__console, ...timers, Promise, AbortController, Headers: class Headers { forEach() {} }, fetch: overrides.__fetch, __DEV__: false, URLSearchParams, JSON, Error });
    return mod.exports;
  };
  return { load: (rel) => load(path.join(SRC, rel)) };
}

const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = async (n = 30) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };
const MARKER = 'credentialPersistDegraded:v1';
const ACTIVE = 'financialCache:activeAccount';
const A = { id: 'acct-A', name: 'A', email: 'A@x' };
const storageError = (operation, key) => Object.assign(new Error(`Secure storage on this device could not ${operation} "${key}".`), { code: 'CREDENTIAL_STORAGE_UNAVAILABLE', operation, key });
const fingerprint = (value) => { let h = 0x811c9dc5; for (let i = 0; i < value.length; i += 1) { h ^= value.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
const staleMarker = (accountId, staleRefreshToken) => JSON.stringify({ v: 2, accountId, staleRef: fingerprint(staleRefreshToken), at: 1 });
// C4.2 (A2) fixtures: realistic JWT-shaped tokens whose payload userId is the token's account (the app decodes it only for a local ownership
// check), and correctly stamped profile records (profileFormat 2, ownerUserId === id)
const tk = (label) => { const who = label.split('-')[1][0]; return `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ userId: `acct-${who}`, label })).toString('base64url')}.sig-${label}`; };
const stamp = (u) => JSON.stringify({ profileFormat: 2, ownerUserId: u.id, ...u });

/** Stored sign-in of account A on the device (tokens, optionally the cached profile); nothing in memory (a cold start). */
const storedA = (profile = stamp(A)) => ({ auth_token: tk('AT-A1'), refresh_token: tk('RT-A1'), ...(profile === null ? {} : { auth_user: profile }) });

/** A fake device with the real API client, credential manager and AuthContext on top. */
function world(initial = {}) {
  const w = { fetchCalls: [], tokens: new Map(Object.entries(initial.tokens || {})), asyncMem: new Map(Object.entries(initial.async || {})), storeLog: [], asyncLog: [], hooks: {}, expired: 0, consoleLog: [], refreshBodies: [] };
  const record = (...args) => { w.consoleLog.push(args.map((x) => { try { return typeof x === 'string' ? x : `${x && x.message ? x.message : ''} ${JSON.stringify(x)}`; } catch { return String(x); } }).join(' ')); };
  const silent = { log: record, warn: record, error: record, info: record };
  const storage = {
    getItemAsync: async (k) => { w.storeLog.push(['get', k]); if (w.hooks.onRead) await w.hooks.onRead(k); return w.tokens.has(k) ? w.tokens.get(k) : null; },
    setItemAsync: async (k, v) => { w.storeLog.push(['set', k, v]); if (w.hooks.onSet && (await w.hooks.onSet(k, v)) === 'drop') return; w.tokens.set(k, v); },
    deleteItemAsync: async (k) => { w.storeLog.push(['del', k]); if (w.hooks.onDelete) await w.hooks.onDelete(k); w.tokens.delete(k); },
  };
  const isCredentialStorageError = (e) => !!e && (e.code === 'CREDENTIAL_STORAGE_UNAVAILABLE' || (e.details && e.details.code === 'CREDENTIAL_STORAGE_UNAVAILABLE'));
  const asyncStorage = {
    getItem: async (k) => { w.asyncLog.push(['get', k]); if (w.hooks.asyncGet) { const r = await w.hooks.asyncGet(k); if (r !== undefined) return r; } return w.asyncMem.has(k) ? w.asyncMem.get(k) : null; },
    setItem: async (k, v) => { w.asyncLog.push(['set', k]); w.asyncMem.set(k, String(v)); },
    removeItem: async (k) => { w.asyncLog.push(['remove', k]); w.asyncMem.delete(k); },
    getAllKeys: async () => [...w.asyncMem.keys()],
  };
  const timers = []; let tid = 0;
  const fakeSetTimeout = (fn, ms) => { const t = { id: ++tid, fn, ms, done: false }; timers.push(t); return t.id; };
  const fakeClearTimeout = (id) => { const t = timers.find((x) => x.id === id); if (t) t.done = true; };
  w.timerMark = () => tid;
  w.fireAfter = (mark, ms) => { const t = timers.find((x) => !x.done && x.id > mark && x.ms === ms); if (!t) return false; t.done = true; t.fn(); return true; };
  const reply = (status, payload) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => 'application/json' }, json: async () => payload, text: async () => JSON.stringify(payload) });
  w.ok = (payload) => reply(200, payload); w.status = (s) => reply(s, { error: `HTTP ${s}` }); w.unauthorized = () => reply(401, { error: 'expired' });
  const loginReply = (body) => { const who = (JSON.parse(body || '{}').email || 'a')[0].toUpperCase(); return { token: tk(`AT-${who}1`), refreshToken: tk(`RT-${who}1`), user: { id: `acct-${who}`, name: who, email: `${who}@x` } }; };
  const fetch = async (url, init = {}) => {
    const h = init.headers || {};
    const call = { url: url.replace('https://api.test', ''), method: (init.method || 'GET').toUpperCase(), auth: h.Authorization, body: init.body };
    w.fetchCalls.push(call);
    if (call.url.startsWith('/api/auth/refresh-token')) { try { w.refreshBodies.push(JSON.parse(call.body).refreshToken); } catch { w.refreshBodies.push(null); } }
    const work = (async () => {
      if (w.hooks.response) { const r = await w.hooks.response(call); if (r) return r; }
      if (call.url.startsWith('/api/auth/login')) return w.ok(loginReply(call.body));
      return w.ok({ data: [] });
    })();
    if (!init.signal) return work;
    return new Promise((resolve, reject) => {
      const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      if (init.signal.aborted) return abort();
      init.signal.addEventListener('abort', abort);
      work.then(resolve, reject);
    });
  };
  const overrides = {
    __console: silent, __fetch: fetch,
    __setTimeout: initial.fakeTimers ? fakeSetTimeout : setTimeout, __clearTimeout: initial.fakeTimers ? fakeClearTimeout : clearTimeout,
    'react-native': { Platform: { OS: 'ios' } },
    '@react-native-async-storage/async-storage': { default: asyncStorage },
    'utils/storage': { default: storage, isCredentialStorageError }, 'utils/runtime': { isExpoGo: false },
    'services/observability': { captureException() {}, trackEvent() {}, setUserContext() {} },
    'services/apiSecurity': { assertSecureApiUrl() {}, API_BASE_URL_VALUE: 'https://api.test' },
    'services/offlineNumbers': { nextTemporaryDocumentNumber: async () => 'SO-1' },
    'services/syncEngine': { syncEngine: { initialize: async () => ({ recoveredCount: 0 }), stopForLogout: async () => 'idle', endLogout() {}, sync: async () => { w.syncs = (w.syncs || 0) + 1; } } },
    '../services/device': { deviceService: {
      initializeNotificationListeners() {}, cleanupNotificationListeners() {}, registerPush: async () => ({}), sendPushTokenToServer: async () => undefined,
      removePushTokenFromServer: async () => { try { await w.api.unregisterDeviceToken(); } catch { /* best effort */ } },
    } },
  };
  const hk = { state: [], i: 0, effects: [], ran: new Set() };
  const React = {
    useState: (init) => { const k = hk.i++; if (!(k in hk.state)) hk.state[k] = typeof init === 'function' ? init() : init; return [hk.state[k], (v) => { hk.state[k] = typeof v === 'function' ? v(hk.state[k]) : v; }]; },
    useRef: (init) => { const k = hk.i++; if (!(k in hk.state)) hk.state[k] = { current: init }; return hk.state[k]; },
    useEffect: (fn) => { const k = hk.i++; if (!hk.ran.has(k)) { hk.ran.add(k); hk.effects.push(fn); } },
    createContext: () => ({ Provider: 'Provider' }), useContext: () => undefined, createElement: (type, props) => ({ type, props }),
  };
  overrides.react = { default: React, ...React };
  const loader = makeLoader(overrides);
  w.statusMod = loader.load('services/syncStatus.ts');
  w.statusMod.subscribeSessionExpired(() => { w.expired += 1; });
  w.api = loader.load('services/api.ts').apiClient;
  const mod = loader.load('contexts/AuthContext.tsx');
  w.render = () => { hk.i = 0; return mod.AuthProvider({ children: null }).props.value; };
  /** mounts the provider: runs its effects (the cold-start restore begins); does not wait for a held restore */
  w.start = async () => { w.render(); for (const fn of hk.effects) fn(); await flush(); return w.render(); };
  w.calls = (part) => w.fetchCalls.filter((c) => c.url.includes(part));
  w.profileWritesOf = (accountId) => w.storeLog.filter(([op, k, v]) => op === 'set' && k === 'auth_user' && String(v).includes(`"${accountId}"`));
  w.dels = () => w.storeLog.filter(([op]) => op === 'del').map(([, k]) => k);
  return w;
}

/** /auth/me answers through `me(call)` (default: account A); other endpoints default. */
const meHook = (w, me) => { w.hooks.response = async (call) => (call.url.startsWith('/api/auth/me') ? me(call) : null); };
const waitFor = async (cond, n = 300) => { for (let i = 0; i < n && !cond(); i += 1) await flush(2); assert.ok(cond(), 'condition not reached'); };
function assertKept(w, label = '') {
  assert.deepEqual(w.dels(), [], `${label} nothing deleted`);
  assert.equal(w.tokens.get('auth_token'), tk('AT-A1'), `${label} access token kept`); assert.equal(w.tokens.get('refresh_token'), tk('RT-A1'), `${label} refresh token kept`);
}
function assertNoTokensLogged(w) { const all = w.consoleLog.join('\n'); for (const t of [tk('AT-A1'), tk('RT-A1'), tk('AT-B1'), tk('RT-B1'), tk('AT-A2'), tk('RT-A2')]) assert.equal(all.includes(t), false, `token ${t} logged`); }

/* =============================================== controls and indeterminate outcomes =============================================== */

test('C4-01 control: a genuine current-session 401 (refresh refused) ends the session: credentials removed, sessionExpired set, no user', async () => {
  const w = world({ tokens: storedA() });
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return w.unauthorized();
    if (call.url.startsWith('/api/auth/me')) return w.unauthorized();
    return null;
  };
  await w.start(); await flush();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(v.sessionExpired, true);
  for (const k of ['auth_token', 'refresh_token', 'auth_user']) assert.equal(w.tokens.has(k), false, `${k} removed`);
  assert.equal(v.restoreUnavailable, false);
});

test('C4-02 control: a network failure WITH a readable cached profile continues offline as that account; nothing deleted, no profile write', async () => {
  const w = world({ tokens: storedA() });
  meHook(w, async () => { throw new Error('Network request failed'); });
  await w.start();
  const v = w.render();
  assert.equal(v.user && v.user.id, 'acct-A'); assert.equal(w.api.getSessionAccountId(), 'acct-A');
  assert.equal(v.restoreUnavailable, false);
  assertKept(w); assert.equal(w.tokens.get('auth_user'), stamp(A));
  assert.deepEqual(w.profileWritesOf('acct-A'), []);
});

for (const [id, label, setup] of [
  ['C4-03', 'a network failure', (w) => meHook(w, async () => { throw new Error('Network request failed'); })],
  ['C4-05', 'an HTTP 500', (w) => meHook(w, async () => w.status(500))],
  ['C4-06', 'an HTTP 403 (non-401 4xx)', (w) => meHook(w, async () => w.status(403))],
]) {
  test(`${id} ${label} with NO cached profile keeps the credentials and exposes the retryable unavailable state (no user, nothing deleted)`, async () => {
    const w = world({ tokens: storedA(null) });
    setup(w);
    await w.start();
    const v = w.render();
    assert.equal(v.user, null); assert.equal(v.restoreUnavailable, true); assert.equal(v.sessionExpired, false);
    assertKept(w, id); assert.equal(w.api.getSessionAccountId(), null);
    assertNoTokensLogged(w);
  });
}

test('C4-04 a request timeout (fake timer) with NO cached profile keeps the credentials and exposes the unavailable state', async () => {
  const w = world({ tokens: storedA(null), fakeTimers: true });
  meHook(w, async () => new Promise(() => {}));
  const mark = w.timerMark();
  await w.start();
  await waitFor(() => w.calls('/api/auth/me').length === 1);
  assert.ok(w.fireAfter(mark, 10000), 'the identity request has a 10 s timeout');
  await flush();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(v.restoreUnavailable, true);
  assertKept(w);
});

test('C4-07 CREDENTIAL_STATE_UNKNOWN (refresh save unreadable): credentials kept; with a profile -> offline, without -> unavailable; nothing adopted by AuthContext', async () => {
  for (const withProfile of [true, false]) {
    const w = world({ tokens: storedA(withProfile ? stamp(A) : null) });
    let breakRead = false;
    w.hooks.response = async (call) => {
      if (call.url.startsWith('/api/auth/refresh-token')) return w.ok({ token: tk('AT-A2'), refreshToken: tk('RT-A2') });
      if (call.url.startsWith('/api/auth/me') && call.auth === `Bearer ${tk('AT-A1')}`) return w.unauthorized();
      return null;
    };
    w.hooks.onSet = async (k) => { if (k === 'refresh_token') breakRead = true; };
    w.hooks.onRead = async (k) => { if (breakRead && k === 'auth_token') { breakRead = false; throw storageError('read', k); } };
    await w.start(); await flush();
    const v = w.render();
    assert.deepEqual(w.dels(), [], `withProfile=${withProfile}: nothing deleted`);
    if (withProfile) { assert.equal(v.user && v.user.id, 'acct-A'); assert.equal(v.restoreUnavailable, false); }
    else { assert.equal(v.user, null); assert.equal(v.restoreUnavailable, true); assert.equal(w.api.getSessionAccountId(), null); }
    assert.equal(v.sessionExpired, false);
  }
});

test('C4-08 CREDENTIAL_PERSISTENCE_UNKNOWN (marker unreadable): credentials kept; with a profile -> offline, without -> unavailable', async () => {
  for (const withProfile of [true, false]) {
    const w = world({ tokens: storedA(withProfile ? stamp(A) : null) });
    w.hooks.asyncGet = async (k) => { if (k === MARKER) throw new Error('AsyncStorage unavailable'); };
    await w.start();
    const v = w.render();
    assertKept(w, `withProfile=${withProfile}`);
    assert.equal(w.calls('/api/auth/me').length, 0, 'nothing sent while the persistence state is unknown');
    if (withProfile) { assert.equal(v.user && v.user.id, 'acct-A'); assert.equal(v.restoreUnavailable, false); }
    else { assert.equal(v.user, null); assert.equal(v.restoreUnavailable, true); }
  }
});

test('C4-09 secure storage unavailable (token and profile unreadable): credentials kept, credentialStorageUnavailable and restoreUnavailable set, no user', async () => {
  const w = world({ tokens: storedA() });
  w.hooks.onRead = async (k) => { throw storageError('read', k); };
  await w.start();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(v.credentialStorageUnavailable, true); assert.equal(v.restoreUnavailable, true);
  assertKept(w); assert.equal(w.calls('/api/auth/me').length, 0);
});

test('C4-10 a malformed cached profile with an indeterminate failure is treated as NO profile: credentials kept, unavailable state, no deletion', async () => {
  const w = world({ tokens: storedA('{not json') });
  meHook(w, async () => { throw new Error('Network request failed'); });
  await w.start();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(v.restoreUnavailable, true);
  assertKept(w); assert.equal(w.tokens.get('auth_user'), '{not json', 'the malformed profile is not deleted either');
});

test('C4-11 control: a malformed cached profile with a genuine 401 still ends the session (removal as before)', async () => {
  const w = world({ tokens: storedA('{not json') });
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/refresh-token') || call.url.startsWith('/api/auth/me') ? w.unauthorized() : null);
  await w.start(); await flush();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(v.sessionExpired, true);
  for (const k of ['auth_token', 'refresh_token', 'auth_user']) assert.equal(w.tokens.has(k), false, k);
});

test('C4-12 an unexpected (non-storage) failure during restore is indeterminate: nothing deleted, unavailable state', async () => {
  const w = world({ tokens: storedA(null) });
  let first = true;
  w.hooks.onRead = async (k) => { if (k === 'auth_token' && first) { first = false; throw new Error('unexpected platform failure'); } };
  await w.start();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(v.restoreUnavailable, true);
  assertKept(w);
});

/* =============================================== retry semantics =============================================== */

test('C4-13 retry after recovery re-evaluates the session: the user is restored and both flags clear', async () => {
  const w = world({ tokens: storedA() });
  w.hooks.onRead = async (k) => { throw storageError('read', k); };
  let v = await w.start();
  v = w.render(); assert.equal(v.restoreUnavailable, true);
  w.hooks.onRead = null;
  meHook(w, async () => w.ok({ user: A }));
  await v.retryRestore(); await flush();
  v = w.render();
  assert.equal(v.user && v.user.id, 'acct-A'); assert.equal(w.api.getSessionAccountId(), 'acct-A');
  assert.equal(v.restoreUnavailable, false); assert.equal(v.credentialStorageUnavailable, false);
  assertKept(w);
});

test('C4-14 retry when the stored sign-in is now absent clears the stale user AND unbinds the session account', async () => {
  const w = world({ tokens: storedA() });
  meHook(w, async () => { throw new Error('Network request failed'); });
  let v = await w.start();
  v = w.render(); assert.equal(v.user && v.user.id, 'acct-A'); assert.equal(w.api.getSessionAccountId(), 'acct-A');
  w.tokens.delete('auth_token'); w.tokens.delete('refresh_token');
  await v.retryRestore(); await flush();
  v = w.render();
  assert.equal(v.user, null, 'no stale authenticated user'); assert.equal(w.api.getSessionAccountId(), null, 'session account unbound');
  assert.equal(v.restoreUnavailable, false);
});

test('C4-15 a retry whose result arrives after B signed in never touches B (binding, user, profile, tokens)', async () => {
  const w = world({ tokens: storedA() });
  meHook(w, async () => { throw new Error('Network request failed'); });
  let v = await w.start();
  const gate = deferred();
  meHook(w, async () => { await gate.promise; return w.ok({ user: A }); });
  const retry = w.render().retryRestore();
  await waitFor(() => w.calls('/api/auth/me').length === 2);
  w.hooks.response = ((prev) => async (call) => (call.url.startsWith('/api/auth/login') ? null : prev(call)))(w.hooks.response);
  await w.render().login('b@x', 'pw');
  gate.resolve(); await retry; await flush();
  v = w.render();
  assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B');
  assert.equal(JSON.parse(w.tokens.get('auth_user')).id, 'acct-B'); assert.equal(w.tokens.get('auth_token'), tk('AT-B1'));
});

test('C4-16 control: CREDENTIALS_NOT_SAVED keeps its documented handling (rejected session: removal, sessionExpired)', async () => {
  const w = world({ tokens: storedA(), async: { [MARKER]: staleMarker('acct-A', tk('RT-A1')) } });
  await w.start();
  const v = w.render();
  assert.equal(v.sessionExpired, true); assert.equal(v.user, null);
  assert.deepEqual(w.dels(), ['auth_token', 'refresh_token', 'auth_user']);
  assert.equal(w.calls('/api/auth/me').length, 0, 'refused before anything was sent');
});

/* =============================================== late results vs logout and sign-in =============================================== */

test('C4-17 a restore result that arrives after a completed logout never revives the session', async () => {
  const w = world({ tokens: storedA(), fakeTimers: true });
  const gate = deferred();
  meHook(w, async () => { await gate.promise; return w.ok({ user: A }); });
  await w.start();
  await waitFor(() => w.calls('/api/auth/me').length === 1);
  await w.render().logout();
  gate.resolve(); await flush();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null);
  assert.equal(w.tokens.has('auth_token'), false); assert.deepEqual(w.profileWritesOf('acct-A'), []);
});

test('C4-18 restore A held past the loading timeout; B signs in; A then SUCCEEDS: B\'s binding, user, profile and tokens are untouched', async () => {
  const w = world({ tokens: storedA() });
  const gate = deferred();
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/auth/me')) { await gate.promise; return w.ok({ user: A }); } return null; };
  await w.start();
  await waitFor(() => w.calls('/api/auth/me').length === 1);
  await w.render().login('b@x', 'pw');
  gate.resolve(); await flush();
  const v = w.render();
  assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B');
  assert.equal(JSON.parse(w.tokens.get('auth_user')).id, 'acct-B'); assert.equal(w.tokens.get('auth_token'), tk('AT-B1'));
  assert.deepEqual(w.profileWritesOf('acct-A'), []);
});

test('C4-19 restore A held; B signs in; A then gets a 401: B\'s credentials are never deleted', async () => {
  const w = world({ tokens: storedA() });
  const gate = deferred();
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/me')) { await gate.promise; return w.unauthorized(); }
    if (call.url.startsWith('/api/auth/refresh-token')) return w.unauthorized();
    return null;
  };
  await w.start();
  await waitFor(() => w.calls('/api/auth/me').length === 1);
  await w.render().login('b@x', 'pw');
  gate.resolve(); await flush();
  const v = w.render();
  assert.equal(w.tokens.get('auth_token'), tk('AT-B1')); assert.equal(w.tokens.get('refresh_token'), tk('RT-B1'));
  assert.equal(JSON.parse(w.tokens.get('auth_user')).id, 'acct-B'); assert.equal(v.user.id, 'acct-B'); assert.equal(v.sessionExpired, false);
});

test('C4-20 a stale result (ACCOUNT_CHANGED) after the session changed during restore changes nothing: no deletion, no state', async () => {
  const w = world({ tokens: storedA(null) });
  const gate = deferred();
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/auth/me')) { await gate.promise; return w.unauthorized(); } return null; };
  await w.start();
  await waitFor(() => w.calls('/api/auth/me').length === 1);
  w.api.invalidateSessionAccount(); // the session changed while the restore was in flight
  gate.resolve(); await flush();
  const v = w.render();
  assertKept(w); assert.equal(v.user, null); assert.equal(v.restoreUnavailable, false, 'the stale restore does not even set the retry state');
});

/* =============================================== static guarantees =============================================== */

const bodyOf = (src, sig) => { const i = src.indexOf(sig); assert.ok(i >= 0, `missing ${sig}`); let d = 0; const j = src.indexOf('{', i + sig.length - 1); for (let k = j; k < src.length; k += 1) { if (src[k] === '{') d += 1; else if (src[k] === '}') { d -= 1; if (!d) return src.slice(i, k + 1); } } throw new Error('unbalanced'); };

test('C4-21 static: the restore functions delete credentials ONLY in the rejected-session branch and never write the cached profile (P2)', () => {
  const auth = read('contexts', 'AuthContext.tsx');
  const check = bodyOf(auth, 'const checkAuthStatus = async () =>');
  const rejected = bodyOf(check, 'if (sessionRejected) {');
  const outside = check.replace(rejected, '');
  assert.doesNotMatch(outside, /deleteItemAsync/, 'no deletion outside the rejected-session branch');
  assert.match(rejected, /deleteItemAsync/);
  for (const sig of ['const continueWithoutReadableCredentials = async (', 'const retryRestore = async () =>']) assert.doesNotMatch(bodyOf(auth, sig), /deleteItemAsync|setItemAsync/, sig);
  assert.doesNotMatch(check, /setItemAsync\(AUTH_USER_KEY/, 'P2: no restore-path profile write');
});

test('C4-22 static: the m421 anchor and the rejected-session rule are unchanged', () => {
  assert.match(read('contexts', 'AuthContext.tsx'), /const sessionRejected = status === 401;/);
});

/* =============================================== P2 and the logout guard =============================================== */

test('C4-23 restore A is held where it used to write auth_user; B signs in and writes its profile; A is released: B stays everywhere and restore never writes auth_user', async () => {
  const w = world({ tokens: storedA() });
  const gateA = deferred();
  w.hooks.onSet = async (k, v) => { if (k === 'auth_user' && String(v).includes('"acct-A"')) await gateA.promise; };
  meHook(w, async () => w.ok({ user: A }));
  await w.start();
  await waitFor(() => w.calls('/api/auth/me').length === 1);
  await w.render().login('b@x', 'pw');
  gateA.resolve(); await flush();
  const v = w.render();
  assert.equal(JSON.parse(w.tokens.get('auth_user')).id, 'acct-B'); assert.equal(w.tokens.get('auth_token'), tk('AT-B1'));
  assert.equal(w.api.getSessionAccountId(), 'acct-B'); assert.equal(v.user.id, 'acct-B');
  assert.deepEqual(w.profileWritesOf('acct-A'), [], 'the restore path performed no auth_user write');
});

test('C4-24 A\'s restore and B\'s profile write are held independently and released in both orders: B\'s profile remains; restore writes no profile', async () => {
  for (const order of ['A-then-B', 'B-then-A']) {
    const w = world({ tokens: storedA() });
    const gateA = deferred(); const gateB = deferred(); const gateMe = deferred();
    w.hooks.onSet = async (k, v) => {
      if (k === 'auth_user' && String(v).includes('"acct-A"')) await gateA.promise;
      if (k === 'auth_user' && String(v).includes('"acct-B"')) await gateB.promise;
    };
    meHook(w, async () => { await gateMe.promise; return w.ok({ user: A }); });
    await w.start();
    await waitFor(() => w.calls('/api/auth/me').length === 1);
    gateMe.resolve(); await flush(); // A's restore result arrives first (it would have started its profile write here)
    const loginB = w.render().login('b@x', 'pw');
    await waitFor(() => w.storeLog.some(([op, k, v]) => op === 'set' && k === 'auth_user' && String(v).includes('"acct-B"')));
    if (order === 'A-then-B') { gateA.resolve(); await flush(); gateB.resolve(); } else { gateB.resolve(); await flush(); gateA.resolve(); }
    await loginB; await flush();
    const v = w.render();
    assert.equal(JSON.parse(w.tokens.get('auth_user')).id, 'acct-B', order); assert.equal(w.tokens.get('auth_token'), tk('AT-B1'), order);
    assert.equal(w.api.getSessionAccountId(), 'acct-B', order); assert.equal(v.user.id, 'acct-B', order);
    assert.deepEqual(w.profileWritesOf('acct-A'), [], `${order}: the restore path performed no profile write`);
  }
});

test('C4-25 logout starts while a restore is pending; the restore then resolves: no A profile write, no revival, no rebinding; the logout completes normally', async () => {
  const w = world({ tokens: storedA(), fakeTimers: true });
  const gate = deferred();
  meHook(w, async () => { await gate.promise; return w.ok({ user: A }); });
  await w.start();
  await waitFor(() => w.calls('/api/auth/me').length === 1);
  const out = w.render().logout();
  await waitFor(() => w.calls('/api/auth/logout').length === 1);
  gate.resolve(); await out; await flush();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null);
  assert.deepEqual(w.profileWritesOf('acct-A'), []);
  for (const k of ['auth_token', 'refresh_token', 'auth_user']) assert.equal(w.tokens.has(k), false, `${k} removed by the logout`);
  assert.equal(v.lastSignOut.credentialsCleared, true);
});

test('C4-26 a restore that succeeds after beginLogout() but BEFORE session invalidation is aborted, although the S1 session state is still unchanged', async () => {
  const w = world({ tokens: storedA(), fakeTimers: true });
  const gateMe = deferred(); const gatePush = deferred();
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/me')) { await gateMe.promise; return w.ok({ user: A }); }
    if (call.url.startsWith('/api/notifications/device-token')) { await gatePush.promise; return w.ok({}); }
    return null;
  };
  const s0 = w.api.getSessionState();
  await w.start();
  await waitFor(() => w.calls('/api/auth/me').length === 1);
  const out = w.render().logout();
  await waitFor(() => w.calls('/api/notifications/device-token').length === 1); // beginLogout() has opened the guard; no invalidation yet
  assert.equal(w.api.isSessionUnchanged(s0), true, 'the S1 session state alone cannot see this logout yet');
  const before = w.render();
  gateMe.resolve(); await flush();
  let v = w.render();
  assert.equal(v.user, null, 'no setUser(A)'); assert.equal(w.api.getSessionAccountId(), null, 'no setSessionAccount(A)');
  assert.equal(v.restoreUnavailable, before.restoreUnavailable, 'the retry state is not changed');
  assert.deepEqual(w.dels(), [], 'no deletion by the restore'); assert.deepEqual(w.profileWritesOf('acct-A'), []);
  gatePush.resolve(); await out; await flush();
  v = w.render();
  assert.equal(v.user, null); assert.equal(w.tokens.has('auth_token'), false, 'the logout completed');
});

/* =============================================== C4.1 test-only extension: mutation-gap closure (C4-27..C4-29) ===============================================
 * Added after the C4.1 mutation campaign left M02 (restore sequence), M13 (rejected-session guards) and M16 (storage-unavailable guard)
 * alive. Production code is unchanged; these tests drive the REAL api.ts / credentialManager.ts / AuthContext.tsx through the same world().
 * C4-28 needs no seam: the real API client raises CREDENTIALS_NOT_SAVED (HTTP 401) from requestTicket()'s marker read, which happens BEFORE
 * the request's session re-check, so a marker read that began before B signed in still delivers a genuine 401 to AuthContext afterwards.
 */

test('C4-27 overlapping restores: an older restore that settles after a newer one cannot overwrite it (user, flags, binding, background sync, storage)', async () => {
  // Both restores necessarily read the same stored sign-in: any sign-in or sign-out in between changes the session state (C4-15/17/18).
  // What the sequence check protects is the NEWER restore's result against an older restore of the same session.
  for (const late of ['stale-success', 'late-failure']) {
    const w = world({ tokens: storedA(null) });
    const FRESH = { ...A, name: 'A (current profile)' };
    const gateOld = deferred();
    let me = 0;
    w.hooks.response = async (call) => {
      if (!call.url.startsWith('/api/auth/me')) return null;
      me += 1;
      if (me === 1) return w.ok({ user: A }); // the cold start: the session is bound to acct-A
      if (me === 2) { await gateOld.promise; if (late === 'stale-success') return w.ok({ user: A }); throw new Error('Network request failed'); } // OLDER
      return w.ok({ user: FRESH }); // NEWER
    };
    let v = await w.start();
    v = w.render(); assert.equal(v.user && v.user.id, 'acct-A');
    const older = v.retryRestore();
    await waitFor(() => w.calls('/api/auth/me').length === 2); // the older restore is in flight
    const newerMark = w.storeLog.length; // C4.2: everything the newer restore stores is logged after this mark
    await w.render().retryRestore(); await flush(); // the newer restore starts afterwards and settles first
    v = w.render();
    assert.equal(v.user.name, FRESH.name, `${late}: the newer restore applied`); assert.equal(v.restoreUnavailable, false);
    const stateAfterNewer = JSON.stringify(w.api.getSessionState());
    const syncsAfterNewer = w.syncs || 0;
    const logMark = w.storeLog.length;
    gateOld.resolve(); await older; await flush();
    v = w.render();
    assert.equal(v.user.name, FRESH.name, `${late}: the older restore did not overwrite the user`);
    assert.equal(v.restoreUnavailable, false, `${late}: the older restore did not change the restore flag`);
    assert.equal(v.credentialStorageUnavailable, false, late); assert.equal(v.sessionExpired, false, late);
    assert.equal(w.api.getSessionAccountId(), 'acct-A', late);
    assert.equal(JSON.stringify(w.api.getSessionState()), stateAfterNewer, `${late}: the binding (account and epoch) is untouched`);
    assert.equal(w.syncs || 0, syncsAfterNewer, `${late}: the older restore started no background sync`);
    assert.deepEqual(w.storeLog.slice(logMark).filter(([op]) => op !== 'get').map(([op, k]) => `${op}:${k}`), [], `${late}: no storage write or deletion`);
    assertKept(w, late);
    // C4.2 (D4, approved C4-27 change): restore may repair the profile from its FRESH server answer; only the older restore must store nothing
    const profileOps = (from, to) => w.storeLog.slice(from, to).filter(([op, k]) => k === 'auth_user' && (op === 'set' || op === 'del'));
    assert.deepEqual(profileOps(logMark), [], `${late}: the older restore performed no profile write or deletion`);
    assert.deepEqual(profileOps(newerMark, logMark), [['set', 'auth_user', stamp(FRESH)]], `${late}: exactly one repair write by the newer restore, with its fresh profile`);
    assert.equal(w.tokens.get('auth_user'), stamp(FRESH), `${late}: the stored profile is the newer restore's`);
  }
});

test('C4-28 a late rejected-session result (CREDENTIALS_NOT_SAVED, HTTP 401 from the real API client) never touches a newer session', async () => {
  // bounded waits (existing waitFor helper): a step that never happens fails by assertion instead of hanging the run
  const reach = async (cond, what) => { try { await waitFor(cond); } catch { assert.fail(`expected step never happened: ${what}`); } };
  // (a) the rejection is delivered to AuthContext only after B signed in (the marker read began before B's sign-in)
  {
    const w = world({ tokens: storedA(), async: { [MARKER]: staleMarker('acct-A', tk('RT-A1')) } });
    const gate = deferred(); const reached = deferred(); let held = false;
    w.hooks.asyncGet = async (k) => {
      if (k !== MARKER || held) return undefined;
      held = true;
      const value = w.asyncMem.has(k) ? w.asyncMem.get(k) : null; // the read starts now and returns what the store held at this moment
      reached.resolve(); await gate.promise; return value;
    };
    await w.start(); await reach(() => held, '(a) the restore\'s marker read (CREDENTIALS_NOT_SAVED path) never started');
    await w.render().login('b@x', 'pw');
    let v = w.render(); assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B');
    const syncs = w.syncs || 0; const logMark = w.storeLog.length; const consoleMark = w.consoleLog.length;
    gate.resolve(); await flush();
    v = w.render();
    assert.ok(w.consoleLog.slice(consoleMark).some((l) => l.includes('Failed to fetch user data') && l.includes('could not be saved')),
      '(a) the late 401 really reached the rejected-session branch (the real API client did not convert it)');
    assert.equal(w.tokens.get('auth_token'), tk('AT-B1'), '(a) B access token untouched'); assert.equal(w.tokens.get('refresh_token'), tk('RT-B1'), '(a) B refresh token untouched');
    assert.equal(JSON.parse(w.tokens.get('auth_user')).id, 'acct-B', '(a) B profile untouched');
    assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B');
    assert.equal(v.sessionExpired, false, '(a) no stale session-expired state'); assert.equal(v.restoreUnavailable, false); assert.equal(v.credentialStorageUnavailable, false);
    assert.equal(w.syncs || 0, syncs, '(a) no background sync for the stale session');
    assert.deepEqual(w.storeLog.slice(logMark).filter(([op]) => op !== 'get').map(([op, k]) => `${op}:${k}`), [], '(a) no storage write or deletion');
    assert.deepEqual(w.dels(), [], '(a) nothing deleted at all');
  }
  // (b) B signs in while the rejected session's credential removal is in progress (entry guard passed; per-key guards decide)
  {
    const w = world({ tokens: storedA(), async: { [MARKER]: staleMarker('acct-A', tk('RT-A1')) } });
    const gate = deferred(); const reached = deferred(); let held = false;
    // Secure-store operations apply in issue order: the removal of A's access token is applied when issued (before B's later write);
    // only its completion is reported late. Test-local instrumentation of the fake store's map models exactly that.
    const realDelete = w.tokens.delete.bind(w.tokens); let alreadyApplied = false;
    w.tokens.delete = (k) => { if (alreadyApplied && k === 'auth_token') { alreadyApplied = false; return true; } return realDelete(k); };
    w.hooks.onDelete = async (k) => {
      if (k !== 'auth_token' || held) return;
      held = true;
      realDelete(k); // applied now
      reached.resolve(); await gate.promise; // completion reported later
      alreadyApplied = true; // the fake re-applies the removal right after this hook: it already happened
    };
    await w.start(); await reach(() => held, '(b) AuthContext never removed auth_token (no onDelete event for the rejected session)');
    let v = w.render(); assert.equal(v.sessionExpired, true, '(b) the genuine rejection is being handled (entry guard passed)');
    await v.login('b@x', 'pw');
    v = w.render(); assert.equal(v.user.id, 'acct-B'); assert.equal(w.tokens.get('auth_token'), tk('AT-B1'));
    const syncs = w.syncs || 0;
    gate.resolve(); await flush();
    v = w.render();
    assert.equal(w.tokens.get('auth_token'), tk('AT-B1'), '(b) B access token untouched'); assert.equal(w.tokens.get('refresh_token'), tk('RT-B1'), '(b) B refresh token untouched');
    assert.equal(JSON.parse(w.tokens.get('auth_user')).id, 'acct-B', '(b) B profile untouched');
    assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B'); assert.equal(v.sessionExpired, false, '(b) B is not shown as expired');
    assert.equal(w.syncs || 0, syncs, '(b) no background sync for the stale session');
    assert.deepEqual(w.dels(), ['auth_token'], '(b) only the removal issued before B signed in (A\'s access token); nothing after');
  }
});

test('C4-29 a secure-storage-unavailable restore that settles after B began signing in, or after a logout began, never binds the old account or changes the newer state', async () => {
  // bounded waits (existing waitFor helper): a step that never happens fails by assertion instead of hanging the run
  const reach = async (cond, what) => { try { await waitFor(cond); } catch { assert.fail(`expected step never happened: ${what}`); } };
  // (a) sign-in: the stale profile read returns A's profile while B's sign-in is in progress (tokens stored, session invalidated)
  {
    const w = world({ tokens: storedA() });
    const gateRead = deferred(); const readReached = deferred(); const gateB = deferred(); const bWriteReached = deferred();
    let tokenFailed = false; let profileHeld = false; let bWriteHeld = false;
    w.hooks.onRead = async (k) => {
      if (k === 'auth_token' && !tokenFailed) { tokenFailed = true; throw storageError('read', k); }
      if (k === 'auth_user' && !profileHeld) { profileHeld = true; readReached.resolve(); await gateRead.promise; }
    };
    w.hooks.onSet = async (k, value) => { if (k === 'auth_user' && String(value).includes('"acct-B"')) { bWriteHeld = true; bWriteReached.resolve(); await gateB.promise; } };
    await w.start(); await reach(() => profileHeld, '(a) the storage-unavailable restore never read the cached profile');
    const loginB = w.render().login('b@x', 'pw');
    await reach(() => bWriteHeld, '(a) B\'s sign-in never reached its profile write'); // B's tokens are stored and the API client invalidated the session; B's profile write is in flight
    const mid = JSON.stringify(w.api.getSessionState());
    gateRead.resolve(); await flush(); // the stale restore's profile read returns A's profile now
    let v = w.render();
    assert.equal(w.api.getSessionAccountId(), null, '(a) the old account was not bound'); assert.equal(JSON.stringify(w.api.getSessionState()), mid, '(a) binding untouched');
    assert.equal(v.user, null, '(a) no stale user'); assert.equal(v.credentialStorageUnavailable, false, '(a) no stale storage flag'); assert.equal(v.restoreUnavailable, false);
    assert.equal(w.syncs || 0, 0, '(a) no background sync from the stale restore');
    gateB.resolve(); await loginB; await flush();
    v = w.render();
    assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B');
    assert.equal(w.tokens.get('auth_token'), tk('AT-B1')); assert.equal(w.tokens.get('refresh_token'), tk('RT-B1')); assert.equal(JSON.parse(w.tokens.get('auth_user')).id, 'acct-B');
    assert.equal(v.credentialStorageUnavailable, false, '(a) the newer state is not overwritten'); assert.equal(v.restoreUnavailable, false); assert.equal(v.sessionExpired, false);
    assert.deepEqual(w.dels(), [], '(a) no replacement credential deleted'); assert.equal(w.syncs || 0, 1, '(a) only B\'s own sign-in started a sync');
  }
  // (b) logout: the stale profile read returns after the logout began (beginLogout done, logoutInFlight set) but before the session was invalidated
  {
    const w = world({ tokens: storedA(), fakeTimers: true });
    const gateRead = deferred(); const readReached = deferred(); const gateRT = deferred(); const rtReached = deferred();
    let tokenFailed = false; let profileHeld = false; let rtHeld = false;
    w.hooks.onRead = async (k) => {
      if (k === 'auth_token' && !tokenFailed) { tokenFailed = true; throw storageError('read', k); }
      if (k === 'auth_user' && !profileHeld) { profileHeld = true; readReached.resolve(); await gateRead.promise; }
      if (k === 'refresh_token' && !rtHeld) { rtHeld = true; rtReached.resolve(); await gateRT.promise; } // api.logout's stored-token read
    };
    await w.start(); await reach(() => profileHeld, '(b) the storage-unavailable restore never read the cached profile');
    const s0 = w.api.getSessionState();
    const out = w.render().logout();
    await reach(() => rtHeld, '(b) the logout never read the stored refresh token');
    assert.equal(w.api.isSessionUnchanged(s0), true, '(b) the S1 session state alone cannot see this logout yet');
    gateRead.resolve(); await flush();
    let v = w.render();
    assert.equal(w.api.getSessionAccountId(), null, '(b) the old account was not bound during the logout'); assert.equal(v.user, null, '(b) no revival');
    assert.equal(v.credentialStorageUnavailable, false, '(b) no stale storage flag'); assert.equal(v.restoreUnavailable, false);
    gateRT.resolve(); await out; await flush();
    v = w.render();
    assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null); assert.equal(v.credentialStorageUnavailable, false, '(b) final state not overwritten');
    for (const k of ['auth_token', 'refresh_token']) assert.equal(w.tokens.has(k), false, `(b) ${k} removed by the logout`);
    // C4.2-F1 (approved): the token could not be read, so the session's owner is unknown: the stamped profile is kept and reported
    assert.equal(w.tokens.get('auth_user'), stamp(A), '(b) kept-owner-unknown'); assert.equal(v.lastSignOut.credentialsCleared, false, '(b) not claimed as cleared'); assert.equal(w.syncs || 0, 0, '(b) no background sync');
  }
});
