/**
 * M4.4.5B-S2.0 C3.1: logout and refresh coordination (test-first).
 * STATIC FILE: imports no database code (fs, path, vm, node:test, assert, typescript only). Run through scripts/run-tests.js.
 *
 * The tests EXECUTE the real mobile modules api.ts, credentialManager.ts, sessionBinding.ts, syncStatus.ts and statementCache.ts in a
 * vm (the S2.0b/C2 harness technique). The combined harness (authWorld) also executes AuthContext.tsx with a minimal hook runtime on
 * top of the SAME real API client. Only platform edges are faked: the secure store (access log, controllable failures and pauses),
 * AsyncStorage, the network (every request recorded; abort-aware), timers (optional, controllable), the sync engine and the device.
 *
 * Approved design: D-C3-1..7, Q1-Q4, R-1..R-4, C-1..C-5, U-1 (SESSION_REPLACED).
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
    // AuthContext's loading timer is irrelevant here and must not keep the process alive: it gets inert timers
    const timers = tsx ? { setTimeout: () => 0, clearTimeout() {} } : { setTimeout: overrides.__setTimeout, clearTimeout: overrides.__clearTimeout };
    vm.runInNewContext(code, { module: mod, exports: mod.exports, require: req, console: overrides.__console, ...timers, Promise, AbortController, Headers: class Headers { forEach() {} }, fetch: overrides.__fetch, __DEV__: false, URLSearchParams, JSON, Error });
    return mod.exports;
  };
  return { load: (rel) => load(path.join(SRC, rel)) };
}

const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = async (n = 20) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const codeOf = (e) => e && (e.code || (e.details && e.details.code));
const MARKER = 'credentialPersistDegraded:v1';
const ACTIVE = 'financialCache:activeAccount';
const storageError = (operation, key) => Object.assign(new Error(`Secure storage on this device could not ${operation} "${key}".`), { code: 'CREDENTIAL_STORAGE_UNAVAILABLE', operation, key });
const fingerprint = (value) => { let h = 0x811c9dc5; for (let i = 0; i < value.length; i += 1) { h ^= value.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
const staleMarker = (accountId, staleRefreshToken) => JSON.stringify({ v: 2, accountId, staleRef: fingerprint(staleRefreshToken), at: 1 });
const markerRef = (w) => { try { return JSON.parse(w.asyncMem.get(MARKER)).staleRef; } catch { return null; } };

/** A fake device with the real API client on top; with `auth: true` also the real AuthContext (hook runtime) on the same client. */
function world(initial = {}) {
  const w = { fetchCalls: [], queue: [], tokens: new Map(Object.entries(initial.tokens || {})), asyncMem: new Map(Object.entries(initial.async || {})), storeLog: [], asyncLog: [], hooks: {}, expired: 0, consoleLog: [], refreshBodies: [] };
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
    setItem: async (k, v) => { w.asyncLog.push(['set', k]); if (w.hooks.asyncSet) await w.hooks.asyncSet(k, v); w.asyncMem.set(k, String(v)); },
    removeItem: async (k) => { w.asyncLog.push(['remove', k]); if (w.hooks.asyncRemove) await w.hooks.asyncRemove(k); w.asyncMem.delete(k); },
    getAllKeys: async () => [...w.asyncMem.keys()],
  };
  // optional controllable timers (the logout refresh wait and the push-cleanup timeout are fired explicitly)
  const timers = []; let tid = 0;
  const fakeSetTimeout = (fn, ms) => { const t = { id: ++tid, fn, ms, done: false }; timers.push(t); return t.id; };
  const fakeClearTimeout = (id) => { const t = timers.find((x) => x.id === id); if (t) t.done = true; };
  w.timerMark = () => tid;
  w.fireAfter = (mark, ms) => { const t = timers.find((x) => !x.done && x.id > mark && x.ms === ms); if (!t) return false; t.done = true; t.fn(); return true; };
  const ok = (payload) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload, text: async () => JSON.stringify(payload) });
  const unauthorized = () => ({ ok: false, status: 401, headers: { get: () => 'application/json' }, json: async () => ({ error: 'expired' }), text: async () => '' });
  const serverError = () => ({ ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => ({ error: 'down' }), text: async () => '' });
  w.ok = ok; w.unauthorized = unauthorized; w.serverError = serverError;
  const loginReply = (body) => { const who = (JSON.parse(body || '{}').email || 'a')[0].toUpperCase(); return { token: `AT-${who}1`, refreshToken: `RT-${who}1`, user: { id: `acct-${who}`, name: who, email: `${who}@x` } }; };
  const defaultBody = (url, call) => (url.includes('/api/auth/login') ? loginReply(call.body) : { data: [] });
  const fetch = async (url, init = {}) => {
    const h = init.headers || {};
    const call = { url: url.replace('https://api.test', ''), method: (init.method || 'GET').toUpperCase(), auth: h.Authorization, body: init.body };
    w.fetchCalls.push(call);
    if (call.url.startsWith('/api/auth/refresh-token')) { try { w.refreshBodies.push(JSON.parse(call.body).refreshToken); } catch { w.refreshBodies.push(null); } }
    const work = (async () => { if (w.hooks.response) { const r = await w.hooks.response(call); if (r) return r; } return ok(defaultBody(url, call)); })();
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
    'services/observability': { captureException() {}, trackEvent: (n, p) => { (w.events = w.events || []).push([n, p]); }, setUserContext() {} },
    'services/apiSecurity': { assertSecureApiUrl() {}, API_BASE_URL_VALUE: 'https://api.test' },
    'services/offlineNumbers': { nextTemporaryDocumentNumber: async () => 'SO-1' },
    'services/syncEngine': { syncEngine: { initialize: async () => ({ recoveredCount: 0 }), stopForLogout: async () => 'idle', endLogout() {}, sync: async () => undefined } },
    '../services/device': { deviceService: {
      initializeNotificationListeners() {}, cleanupNotificationListeners() {}, registerPush: async () => ({}), sendPushTokenToServer: async () => undefined,
      // notificationService.removeTokenFromServer swallows every error; the device layer is best effort
      removePushTokenFromServer: async () => { if (w.hooks.pushRemoval) return w.hooks.pushRemoval(); try { await w.api.unregisterDeviceToken(); } catch { /* best effort */ } },
    } },
  };
  // minimal hook runtime for AuthContext
  const hk = { state: [], i: 0, effects: [], ran: new Set() };
  const React = {
    useState: (init) => { const k = hk.i++; if (!(k in hk.state)) hk.state[k] = typeof init === 'function' ? init() : init; return [hk.state[k], (v) => { hk.state[k] = typeof v === 'function' ? v(hk.state[k]) : v; }]; },
    useRef: (init) => { const k = hk.i++; if (!(k in hk.state)) hk.state[k] = { current: init }; return hk.state[k]; },
    useEffect: (fn) => { const k = hk.i++; if (!hk.ran.has(k)) { hk.ran.add(k); hk.effects.push(fn); } },
    createContext: () => ({ Provider: 'Provider' }), useContext: () => undefined, createElement: (type, props) => ({ type, props }),
  };
  overrides.react = { default: React, ...React };
  const loader = makeLoader(overrides);
  w.status = loader.load('services/syncStatus.ts');
  w.status.subscribeSessionExpired(() => { w.expired += 1; });
  w.api = loader.load('services/api.ts').apiClient;
  w.loader = loader;
  if (initial.auth) {
    const mod = loader.load('contexts/AuthContext.tsx');
    w.render = () => { hk.i = 0; return mod.AuthProvider({ children: null }).props.value; };
    w.start = async () => { w.render(); for (const fn of hk.effects) fn(); await flush(30); return w.render(); };
  }
  w.signIn = (id, at, rt) => { w.api.invalidateSessionAccount(); w.tokens.set('auth_token', at); w.tokens.set('refresh_token', rt); w.tokens.set('auth_user', JSON.stringify({ id })); w.api.setSessionAccount(id); };
  w.calls = (part) => w.fetchCalls.filter((c) => c.url.includes(part));
  w.sentWith = (token) => w.fetchCalls.filter((c) => c.auth === `Bearer ${token}`).map((c) => c.url);
  w.logoutBody = () => { const c = w.calls('/api/auth/logout')[0]; return c ? JSON.parse(c.body) : null; };
  w.signInAs = async (letter) => { const r = await w.api.login(`${letter.toLowerCase()}@x`, 'pw'); w.api.setSessionAccount(r.user.id); return r; };
  return w;
}

/** data endpoints answer 401 for `expired`; the refresh endpoint answers via `refresh(call)` */
function expire(w, expired, refresh) {
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return refresh(call);
    if (!call.url.startsWith('/api/auth/') && call.auth === `Bearer ${expired}`) return w.unauthorized();
    return null;
  };
}
const waitFor = async (cond, n = 200) => { for (let i = 0; i < n && !cond(); i += 1) await flush(2); assert.ok(cond(), 'condition not reached'); };

/** credential-unknown via a foreground refresh whose save cannot be read back ('store-old': the writes were dropped). */
async function makeUnknown(w, mode) {
  const previous = w.hooks.response;
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' });
    if (call.url.startsWith('/api/mobile/customers') && call.auth === 'Bearer AT-A1') return w.unauthorized();
    return previous ? previous(call) : null;
  };
  let breakRead = false;
  w.hooks.onSet = async (k) => { if (k === 'refresh_token') breakRead = true; if (mode === 'store-old' && (k === 'auth_token' || k === 'refresh_token')) return 'drop'; return undefined; };
  w.hooks.onRead = async (k) => { if (breakRead && k === 'auth_token') { breakRead = false; throw storageError('read', k); } };
  await assert.rejects(w.api.request('/mobile/customers'), (e) => codeOf(e) === 'CREDENTIAL_STATE_UNKNOWN');
  w.hooks.onSet = null; w.hooks.onRead = null; w.hooks.response = previous;
  assert.equal(w.api.credentialHealth().state, 'credential-unknown');
}

/** A refresh of RT-A1 held at the server; release(ok|refuse) answers it. */
function holdRefresh(w) {
  const gate = deferred();
  expire(w, 'AT-A1', async () => { const r = await gate.promise; return r === 'refuse' ? w.unauthorized() : w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }); });
  return { release: (r = 'ok') => gate.resolve(r) };
}

/* =============================================== C3-A: the refresh token sent at logout =============================================== */

test('C3-01 logout during a running refresh: logout waits for it and sends the NEW in-memory refresh token; the request is not replayed', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  const h = holdRefresh(w);
  const p = w.api.request('/mobile/customers').catch((e) => e);
  await waitFor(() => w.refreshBodies.length === 1);
  const out = w.api.logout();
  await flush(); h.release();
  const r = await out;
  assert.equal(w.logoutBody().refreshToken, 'RT-A2');
  assert.equal(codeOf(await p), 'LOGOUT_IN_PROGRESS', 'the replay after the refresh is blocked');
  assert.deepEqual(w.sentWith('AT-A2').filter((u) => !u.startsWith('/api/auth/')), [], 'no replay');
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.tokens.has('refresh_token'), false);
  assert.equal(r.serverRevoked, false);
  // the running refresh is REFUSED while logout waits: that end belongs to the logout (no session-expired event, not "replaced")
  const x = world(); x.signIn('acct-A', 'AT-A1', 'RT-A1'); await x.api.request('/mobile/orders');
  const hx = holdRefresh(x);
  const px = x.api.request('/mobile/customers').catch((e) => e);
  await waitFor(() => x.refreshBodies.length === 1);
  const outX = x.api.logout();
  await flush(); hx.release('refuse');
  const rx = await outX; await px;
  assert.equal(x.expired, 0, 'no session-expired event during a voluntary logout');
  assert.equal(rx.credentialsCleared, true); assert.equal(x.calls('/api/auth/logout').length, 1);
  assert.equal(x.tokens.has('auth_token'), false); assert.equal(x.api.getSessionAccountId(), null);
});

test('C3-02 once logout has begun, new authenticated requests are refused locally (LOGOUT_IN_PROGRESS, no status), including the sync ticket paths', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  const runTicket = await w.api.captureTicket('acct-A');
  const before = w.fetchCalls.length;
  const begun = w.api.beginLogout();
  await assert.rejects(w.api.request('/mobile/orders'), (e) => codeOf(e) === 'LOGOUT_IN_PROGRESS' && e.status === undefined);
  await assert.rejects(w.api.captureTicket('acct-A'), (e) => codeOf(e) === 'LOGOUT_IN_PROGRESS');
  assert.throws(() => w.api.ticketRequestInit(runTicket), (e) => codeOf(e) === 'LOGOUT_IN_PROGRESS');
  assert.equal(w.fetchCalls.length, before, 'nothing sent');
  await begun;
  // logout begins WHILE a request is being prepared (here: inside a request interceptor, after its ticket was taken): the synchronous
  // re-check right before dispatch refuses it
  const x = world(); x.signIn('acct-A', 'AT-A1', 'RT-A1'); await x.api.request('/mobile/orders');
  let started = false;
  x.api.addRequestInterceptor(() => { if (!started) { started = true; x.api.beginLogout(); } });
  const sent = x.fetchCalls.length;
  await assert.rejects(x.api.request('/mobile/customers'), (e) => codeOf(e) === 'LOGOUT_IN_PROGRESS');
  assert.equal(x.fetchCalls.length, sent, 'refused immediately before dispatch');
});

test('C3-03 a 401 arriving after logout began: no refresh, no replay, no expiry and no session-expired event', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  const gate = deferred();
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/mobile/slow')) { await gate.promise; return w.unauthorized(); } return null; };
  const slow = w.api.request('/mobile/slow', { retries: 0 }).catch((e) => e);
  await flush();
  const begun = w.api.beginLogout();
  gate.resolve();
  const e = await slow;
  assert.equal(codeOf(e), 'LOGOUT_IN_PROGRESS'); assert.equal(e.status, undefined);
  assert.deepEqual(w.refreshBodies, []); assert.equal(w.calls('/api/mobile/slow').length, 1, 'no replay');
  assert.equal(w.expired, 0); assert.equal(w.tokens.get('auth_token'), 'AT-A1', 'no expiry clearing');
  await begun;
  // the manager's own guard: a refresh requested directly while logout is pending never reaches the transport
  const ticket = w.api['credentials'].ticket();
  assert.ok(ticket, 'still the current session (logout has not invalidated yet)');
  assert.equal((await w.api['credentials'].refresh(ticket)).kind, 'logout-pending');
  assert.deepEqual(w.refreshBodies, []);
  // a 401 on a no-further-refresh request (e.g. a replay) after logout began never expires (clears) the session
  const y = world(); y.signIn('acct-A', 'AT-A1', 'RT-A1'); await y.api.request('/mobile/orders');
  const g2 = deferred();
  y.hooks.response = async (call) => { if (call.url.startsWith('/api/mobile/once')) { await g2.promise; return y.unauthorized(); } return null; };
  const once = y.api.request('/mobile/once', { retries: 0, _skipAuthRefresh: true }).catch((e) => e);
  await flush();
  const b2 = y.api.beginLogout();
  g2.resolve();
  assert.equal(codeOf(await once), 'LOGOUT_IN_PROGRESS');
  assert.equal(y.tokens.get('auth_token'), 'AT-A1', 'not expired'); assert.equal(y.expired, 0);
  await b2;
});

test('C3-04 several simultaneous 401s, then logout: exactly one refresh; logout sends its result', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  const h = holdRefresh(w);
  const a = w.api.request('/mobile/customers').catch((e) => e); const b = w.api.request('/mobile/products').catch((e) => e);
  await waitFor(() => w.refreshBodies.length === 1);
  const out = w.api.logout();
  await flush(); h.release(); await out; await a; await b;
  assert.deepEqual(w.refreshBodies, ['RT-A1'], 'single flight');
  assert.equal(w.logoutBody().refreshToken, 'RT-A2');
});

test('C3-05 a refresh that never settles: after the 10 s wait logout proceeds with the current token; the late result is discarded and nothing is written', async () => {
  const w = world({ fakeTimers: true }); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  const h = holdRefresh(w);
  const p = w.api.request('/mobile/customers').catch((e) => e);
  await waitFor(() => w.refreshBodies.length === 1);
  const mark = w.timerMark();
  const out = w.api.logout();
  await flush();
  assert.ok(w.fireAfter(mark, 10000), 'the logout waits on a 10 s timer');
  const r = await out;
  assert.equal(w.logoutBody().refreshToken, 'RT-A1');
  assert.equal(r.serverRevoked, false);
  const writes = w.storeLog.length;
  h.release(); await p; await flush();
  assert.deepEqual(w.storeLog.slice(writes).filter(([op]) => op === 'set'), [], 'the late refresh result is never written');
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.api.credentialHealth().state, 'none');
});

test('C3-06 a late refresh result or refusal for A after B signed in has no effect: B untouched, no session-expired event', async () => {
  for (const answer of ['ok', 'refuse']) {
    const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
    const h = holdRefresh(w);
    const p = w.api.request('/mobile/customers').catch((e) => e);
    await waitFor(() => w.refreshBodies.length === 1);
    w.hooks.response = ((prev) => async (call) => (call.url.startsWith('/api/auth/login') ? null : prev(call)))(w.hooks.response);
    await w.signInAs('B');
    h.release(answer); await p; await flush();
    assert.equal(w.tokens.get('auth_token'), 'AT-B1', answer); assert.equal(w.tokens.get('refresh_token'), 'RT-B1', answer);
    assert.equal(w.expired, 0, answer); assert.equal(w.api.getSessionAccountId(), 'acct-B', answer);
  }
});

test('C3-07 a refresh save that completes while logout is waiting: logout sends the saved token, then storage ends up empty; no marker, nothing adopted', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  expire(w, 'AT-A1', async () => w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  const writeGate = deferred();
  w.hooks.onSet = async (k, v) => { if (k === 'auth_token' && v === 'AT-A2') { w.hooks.onSet = null; await writeGate.promise; } };
  const p = w.api.request('/mobile/customers').catch((e) => e);
  await waitFor(() => w.storeLog.some(([op, k, v]) => op === 'set' && v === 'AT-A2'));
  const out = w.api.logout();
  await flush(); writeGate.resolve(); await out; await p;
  assert.equal(w.logoutBody().refreshToken, 'RT-A2');
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.tokens.has('refresh_token'), false);
  assert.equal(w.asyncMem.has(MARKER), false); assert.equal(w.api.credentialHealth().state, 'none');
});

test('C3-08 the stored refresh token is unreadable but the session is in memory: logout sends the in-memory token', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  w.hooks.onRead = async (k) => { if (k === 'refresh_token') throw storageError('read', k); };
  await w.api.logout();
  assert.equal(w.logoutBody().refreshToken, 'RT-A1');
});

test('C3-09 persist-degraded and credential-unknown: logout sends the live in-memory token (RT-A2), never the stored one, without reconciling', async () => {
  const d = world(); d.signIn('acct-A', 'AT-A1', 'RT-A1');
  expire(d, 'AT-A1', async () => d.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  d.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain write failed'); };
  await d.api.request('/mobile/customers');
  assert.equal(d.api.credentialHealth().state, 'persist-degraded');
  d.hooks.onSet = null;
  await d.api.logout();
  assert.equal(d.logoutBody().refreshToken, 'RT-A2', 'persist-degraded');
  const u = world(); u.signIn('acct-A', 'AT-A1', 'RT-A1');
  await makeUnknown(u, 'store-old');
  const s = u.storeLog.length; const a = u.asyncLog.length;
  await u.api.logout();
  assert.equal(u.logoutBody().refreshToken, 'RT-A2', 'credential-unknown');
  assert.deepEqual(u.storeLog.slice(s).filter(([op, k]) => op === 'get' && k === 'auth_token'), [], 'no reconciliation read');
  assert.deepEqual(u.asyncLog.slice(a).filter(([op, k]) => op === 'set' && k === MARKER), [], 'no marker written');
});

test('C3-10 restart (nothing in memory) with a stale, unreadable or malformed marker: logout sends null, never the stored token; the marker is not changed', async () => {
  for (const [label, async, hook] of [
    ['stale', { [MARKER]: staleMarker('acct-A', 'RT-A1') }, null],
    ['unreadable', {}, async (k) => { if (k === MARKER) throw new Error('AsyncStorage unavailable'); }],
    ['malformed', { [MARKER]: 'not-json' }, null],
  ]) {
    const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' }, async });
    w.api.setSessionAccount('acct-A');
    if (hook) w.hooks.asyncGet = hook;
    const before = w.asyncMem.get(MARKER);
    await w.api.logout();
    assert.equal(w.logoutBody().refreshToken, null, label);
    assert.equal(w.asyncMem.get(MARKER), before, `${label}: marker unchanged`);
  }
});

test('C3-11 restart with an obsolete marker: the stored refresh token is current and is sent; the marker is not changed', async () => {
  const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' }, async: { [MARKER]: staleMarker('acct-A', 'RT-OLDER') } });
  w.api.setSessionAccount('acct-A');
  await w.api.logout();
  assert.equal(w.logoutBody().refreshToken, 'RT-A1');
  assert.equal(w.asyncMem.get(MARKER), staleMarker('acct-A', 'RT-OLDER'));
});

test('C3-12 repeated rotations (RT1 -> RT2 -> RT3), then logout: the newest token is sent', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  let expired = 'AT-A1';
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) { const rt = JSON.parse(call.body).refreshToken; const n = Number(rt.slice(-1)) + 1; return w.ok({ token: `AT-A${n}`, refreshToken: `RT-A${n}` }); }
    if (!call.url.startsWith('/api/auth/') && call.auth === `Bearer ${expired}`) return w.unauthorized();
    return null;
  };
  await w.api.request('/mobile/customers'); expired = 'AT-A2';
  await w.api.request('/mobile/customers');
  await w.api.logout();
  assert.deepEqual(w.refreshBodies, ['RT-A1', 'RT-A2']);
  assert.equal(w.logoutBody().refreshToken, 'RT-A3');
});

/* =============================================== push-token cleanup during logout =============================================== */

test('C3-13 the push-token DELETE during logout gets a 401: no refresh, no replay, no expiry, no session-expired event; logout then completes', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  w.hooks.response = async (call) => (call.url.startsWith('/api/notifications/device-token') ? w.unauthorized() : null);
  await w.api.beginLogout();
  await assert.rejects(w.api.unregisterDeviceToken(), (e) => e.status === 401);
  assert.equal(w.calls('/api/notifications/device-token').length, 1, 'no replay');
  assert.deepEqual(w.refreshBodies, []); assert.equal(w.expired, 0); assert.equal(w.tokens.get('auth_token'), 'AT-A1');
  const r = await w.api.logout();
  assert.equal(r.credentialsCleared, true); assert.equal(w.tokens.has('auth_token'), false);
});

test('C3-14 a hanging push-token DELETE during logout is aborted after 5 s; logout completes', async () => {
  const w = world({ fakeTimers: true }); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  w.hooks.response = async (call) => (call.url.startsWith('/api/notifications/device-token') ? new Promise(() => {}) : null);
  await w.api.beginLogout();
  const mark = w.timerMark();
  const p = w.api.unregisterDeviceToken().catch((e) => e);
  await flush();
  assert.ok(w.fireAfter(mark, 5000), 'the cleanup request has a 5 s timeout');
  const e = await p;
  assert.match(e.message, /timeout/i);
  const r = await w.api.logout();
  assert.equal(r.credentialsCleared, true);
});

test('C3-15 server logout failure (HTTP 500): signed out locally; accepted false, revoked false; credentials cleared', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/logout') ? w.serverError() : null);
  await assert.rejects(w.api.logout(), (e) => e.status === 500 && JSON.stringify(e.logoutResult) === JSON.stringify({ serverLogoutAccepted: false, serverRevoked: false, credentialsCleared: true }));
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.api.getSessionAccountId(), null);
});

test('C3-16 the local session is invalidated BEFORE the server logout request is sent', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  let atLogout = null;
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/auth/logout')) atLogout = { account: w.api.getSessionAccountId(), state: w.api.credentialHealth().state }; return null; };
  await w.api.logout();
  assert.deepEqual(atLogout, { account: null, state: 'none' });
});

test('C3-17 a sign-in after logout is not affected by the old logout guard: requests and refresh work for B', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  await w.api.logout();
  await w.signInAs('B');
  await w.api.request('/mobile/orders');
  assert.equal(w.calls('/api/mobile/orders').pop().auth, 'Bearer AT-B1');
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return w.ok({ token: 'AT-B2', refreshToken: 'RT-B2' });
    if (!call.url.startsWith('/api/auth/') && call.auth === 'Bearer AT-B1') return w.unauthorized();
    return null;
  };
  await w.api.request('/mobile/customers');
  assert.deepEqual(w.refreshBodies, ['RT-B1']); assert.equal(w.tokens.get('auth_token'), 'AT-B2');
});

/* =============================================== R-1: a newer sign-in during logout =============================================== */

test('C3-18 B signs in while A\'s server logout request is still pending: B\'s credentials survive and B\'s requests use B\'s token', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  const gate = deferred();
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/auth/logout')) { await gate.promise; } return null; };
  const out = w.api.logout();
  await waitFor(() => w.calls('/api/auth/logout').length === 1);
  await w.signInAs('B');
  gate.resolve(); await out;
  assert.equal(w.tokens.get('auth_token'), 'AT-B1'); assert.equal(w.tokens.get('refresh_token'), 'RT-B1');
  await w.api.request('/mobile/orders');
  assert.equal(w.calls('/api/mobile/orders').pop().auth, 'Bearer AT-B1');
  assert.equal(w.logoutBody().refreshToken, 'RT-A1', 'A\'s logout carried A\'s token');
});

test('C3-19 a pre-account identity request (/auth/me) during logout is refused and adopts nothing from the store', async () => {
  const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' } });
  const begun = w.api.beginLogout();
  const s = w.storeLog.length;
  await assert.rejects(w.api.getCurrentUser(), (e) => codeOf(e) === 'LOGOUT_IN_PROGRESS');
  assert.deepEqual(w.storeLog.slice(s).filter(([op, k]) => op === 'get' && k === 'auth_token'), []);
  assert.equal(w.calls('/api/auth/me').length, 0);
  await begun;
});

test('C3-20 the logout-cleanup option is accepted ONLY for DELETE /notifications/device-token and has exactly one call site', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  await w.api.beginLogout();
  await assert.rejects(w.api.request('/mobile/orders', { _logoutCleanup: true }), (e) => codeOf(e) === 'LOGOUT_CLEANUP_NOT_ALLOWED');
  await assert.rejects(w.api.request('/notifications/device-token', { method: 'POST', _logoutCleanup: true }), (e) => codeOf(e) === 'LOGOUT_CLEANUP_NOT_ALLOWED');
  const api = read('services', 'api.ts');
  assert.equal((api.match(/_logoutCleanup: true/g) || []).length, 1);
  const i = api.indexOf('async unregisterDeviceToken()');
  assert.ok(api.indexOf('_logoutCleanup: true') > i && api.indexOf('_logoutCleanup: true') < api.indexOf('\n  }', i), 'the only use is in unregisterDeviceToken');
});

test('C3-21 serverRevoked is never true and serverLogoutAccepted reflects only the HTTP acceptance (normal, degraded, unknown, restart)', async () => {
  const normal = world(); normal.signIn('acct-A', 'AT-A1', 'RT-A1'); await normal.api.request('/mobile/orders');
  const deg = world(); deg.signIn('acct-A', 'AT-A1', 'RT-A1');
  expire(deg, 'AT-A1', async () => deg.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  deg.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain'); };
  await deg.api.request('/mobile/customers'); deg.hooks.onSet = null;
  const unk = world(); unk.signIn('acct-A', 'AT-A1', 'RT-A1'); await makeUnknown(unk, 'store-new');
  const restart = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' } }); restart.api.setSessionAccount('acct-A');
  for (const [label, w] of [['normal', normal], ['degraded', deg], ['unknown', unk], ['restart', restart]]) {
    const r = await w.api.logout();
    assert.deepEqual(JSON.parse(JSON.stringify(r)), { serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true }, label);
  }
});

/* =============================================== C-3: the deferred unsaved marker =============================================== */

/** A rotation during logout whose save fails (the marker write is deferred); `onDelete` decides what the deletion does. */
async function rotationDuringLogout(w, onDelete) {
  w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  const h = holdRefresh(w);
  const p = w.api.request('/mobile/customers').catch((e) => e);
  await waitFor(() => w.refreshBodies.length === 1);
  const out = w.api.logout().then((r) => ({ r }), (e) => ({ e }));
  await flush();
  w.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain write failed'); };
  w.hooks.onDelete = onDelete;
  h.release();
  const res = await out; await p;
  w.hooks.onSet = null; w.hooks.onDelete = null;
  return res;
}

test('C3-22 deferred marker: the rotation could not be saved AND the stored refresh token could not be deleted: the marker names A\'s stale stored token; a restart never uses it', async () => {
  const w = world();
  const res = await rotationDuringLogout(w, async (k) => { if (k === 'refresh_token') throw storageError('delete', k); });
  assert.equal(w.logoutBody().refreshToken, 'RT-A2');
  assert.ok(res.e, 'logout reports the storage failure');
  assert.deepEqual(JSON.parse(JSON.stringify(res.e.logoutResult.notCleared)), ['refresh_token']); // the array comes from the vm realm
  assert.equal(w.tokens.get('refresh_token'), 'RT-A1'); assert.equal(markerRef(w), fingerprint('RT-A1'));
  const restart = world({ tokens: Object.fromEntries(w.tokens), async: Object.fromEntries(w.asyncMem) });
  restart.tokens.set('auth_token', 'AT-A1'); restart.api.setSessionAccount('acct-A');
  await assert.rejects(restart.api.request('/mobile/orders'), (e) => codeOf(e) === 'CREDENTIALS_NOT_SAVED');
  assert.deepEqual(restart.refreshBodies, []); assert.equal(restart.calls('/api/mobile/orders').length, 0);
});

test('C3-23 deferred marker: the rotation could not be saved but the deletion succeeded: no marker is written and an older existing marker is unchanged', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  w.asyncMem.set(MARKER, staleMarker('acct-A', 'RT-OLDER'));
  const h = holdRefresh(w);
  const p = w.api.request('/mobile/customers').catch((e) => e);
  await waitFor(() => w.refreshBodies.length === 1);
  const out = w.api.logout();
  await flush();
  w.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain write failed'); };
  h.release();
  const r = await out; await p;
  assert.equal(r.credentialsCleared, true);
  assert.equal(w.asyncMem.get(MARKER), staleMarker('acct-A', 'RT-OLDER'), 'the existing marker is untouched');
});

/* =============================================== AuthContext (combined harness) =============================================== */

async function signedInAuth(letter = 'A') {
  const w = world({ auth: true });
  let v = await w.start();
  await v.login(`${letter.toLowerCase()}@x`, 'pw'); v = w.render();
  assert.equal(v.user.id, `acct-${letter}`);
  await w.api.request('/mobile/orders'); // the session's credentials are in memory
  return w;
}

test('C3-24 AuthContext: if api.logout fails before invalidating (no newer session), the finalizer still removes the credentials, unbinds and signs out', async () => {
  const w = await signedInAuth('A');
  w.api.logout = async () => { throw new Error('injected failure before invalidation'); };
  await w.render().logout();
  const v = w.render();
  for (const k of ['auth_token', 'refresh_token', 'auth_user']) assert.equal(w.tokens.has(k), false, k);
  assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null);
  assert.deepEqual(JSON.parse(JSON.stringify(v.lastSignOut)), { credentialsCleared: true, notCleared: [], serverLogoutAccepted: false, serverRevoked: false });
  await w.signInAs('B'); await w.api.request('/mobile/orders');
  assert.equal(w.calls('/api/mobile/orders').pop().auth, 'Bearer AT-B1', 'the old guard does not block a new session');
  // a push-token removal that THROWS never prevents the server logout (separate try blocks)
  const x = await signedInAuth('A');
  x.hooks.pushRemoval = async () => { throw new Error('push layer crashed'); };
  await x.render().logout();
  assert.equal(x.calls('/api/auth/logout').length, 1, 'the server logout was still requested');
  assert.equal(x.render().user, null); assert.equal(x.tokens.has('auth_token'), false);
});

test('C3-25 AuthContext: secure storage unavailable during logout: every removal is attempted independently, failures reported honestly, user signed out', async () => {
  const w = await signedInAuth('A');
  w.hooks.onDelete = async (k) => { throw storageError('delete', k); };
  await w.render().logout();
  const v = w.render();
  assert.equal(v.user, null);
  assert.deepEqual(JSON.parse(JSON.stringify(v.lastSignOut)), { credentialsCleared: false, notCleared: ['auth_token', 'refresh_token', 'auth_user'], serverLogoutAccepted: true, serverRevoked: false });
  const dels = w.storeLog.filter(([op]) => op === 'del').map(([, k]) => k);
  for (const k of ['auth_token', 'refresh_token', 'auth_user']) assert.ok(dels.includes(k), `${k} attempted`);
});

// C4.2 fixture: a realistic JWT-shaped token whose payload carries the account's userId (the app decodes it only for a local ownership check)
const jwtFor = (userId, label) => `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ userId, label })).toString('base64url')}.sig-${label}`;
test('C3-26a A\'s cleanup paused after its ownership check while B\'s sign-in runs beginSessionChange: B\'s writes wait; A\'s finalizer leaves B\'s binding and UI alone; B then works end to end', async () => {
  const w = await signedInAuth('A');
  let finalizerInvalidations = 0;
  const invalidate = w.api.invalidateSessionAccount.bind(w.api);
  w.api.invalidateSessionAccount = () => { finalizerInvalidations += 1; invalidate(); };
  const pause = deferred(); const reached = deferred(); let rtDeletes = 0;
  w.hooks.onDelete = async (k) => { if (k === 'refresh_token' && ++rtDeletes === 2) { reached.resolve(); await pause.promise; } };
  const out = w.render().logout();
  await reached.promise; // A's AuthContext cleanup callback holds the credential lock; its ownership check has passed
  const bLogin = w.api.login('b@x', 'pw'); // a DIRECT API sign-in: AuthContext.login itself would wait for the logout
  await waitFor(() => w.calls('/api/auth/login').length === 2);
  await flush(30);
  assert.notEqual(w.tokens.get('auth_token'), 'AT-B1', 'B\'s tokens are not written while A\'s cleanup holds the lock');
  pause.resolve(); w.hooks.onDelete = null;
  await out; await bLogin;
  assert.equal(w.tokens.get('auth_token'), 'AT-B1'); assert.equal(w.tokens.get('refresh_token'), 'RT-B1');
  assert.equal(finalizerInvalidations, 0, 'A\'s finalizer did not unbind (a newer session exists)');
  assert.notEqual(w.render().user, null, 'A\'s finalizer did not clear the UI');
  // B's own sign-in through AuthContext (it waits for A's finished logout) and B's full lifecycle
  // C4.2 (A8): this sign-in carries realistic JWT tokens (the app checks the token owner before saving the profile)
  const B_AT = jwtFor('acct-B', 'AT-B1'); const B_RT = jwtFor('acct-B', 'RT-B1');
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/login') ? w.ok({ token: B_AT, refreshToken: B_RT, user: { id: 'acct-B', name: 'B', email: 'B@x' } }) : null);
  await w.render().login('b@x', 'pw');
  let v = w.render();
  assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B');
  assert.equal(JSON.parse(w.tokens.get('auth_user')).id, 'acct-B'); assert.equal(w.asyncMem.get(ACTIVE), 'acct-B');
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return w.ok({ token: 'AT-B2', refreshToken: 'RT-B2' });
    if (!call.url.startsWith('/api/auth/') && call.auth === `Bearer ${B_AT}`) return w.unauthorized();
    return null;
  };
  await w.api.request('/mobile/customers');
  assert.equal(w.refreshBodies.pop(), B_RT); assert.equal(w.tokens.get('auth_token'), 'AT-B2');
  await v.logout(); v = w.render();
  assert.equal(v.user, null); assert.equal(w.tokens.has('auth_token'), false);
  assert.equal(JSON.parse(w.calls('/api/auth/logout').pop().body).refreshToken, 'RT-B2', 'B\'s logout carried B\'s newest token');
});

test('C3-26b AuthContext.login waits for an unfinished logout: no sign-in request is sent until A\'s logout has fully finished', async () => {
  const w = await signedInAuth('A');
  const gate = deferred();
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/auth/logout')) await gate.promise; return null; };
  const outA = w.render().logout();
  await waitFor(() => w.calls('/api/auth/logout').length === 1);
  const logins = w.calls('/api/auth/login').length;
  const pB = w.render().login('b@x', 'pw');
  await flush(40);
  assert.equal(w.calls('/api/auth/login').length, logins, 'no sign-in request while A\'s logout is unfinished');
  gate.resolve(); await outA; await pB;
  assert.equal(w.calls('/api/auth/login').length, logins + 1);
  assert.equal(w.render().user.id, 'acct-B'); assert.equal(w.tokens.get('auth_token'), 'AT-B1');
});

test('C3-26c B\'s sign-in lands between A\'s beginLogout and A\'s invalidation: A captures, sends and deletes nothing of B (SESSION_REPLACED)', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  await w.api.beginLogout();
  await w.signInAs('B');
  await assert.rejects(w.api.logout(), (e) => codeOf(e) === 'SESSION_REPLACED' && e.status === undefined
    && JSON.stringify(e.logoutResult) === JSON.stringify({ serverLogoutAccepted: false, serverRevoked: false, credentialsCleared: false, notCleared: [] }));
  assert.equal(w.calls('/api/auth/logout').length, 0);
  assert.equal(w.tokens.get('auth_token'), 'AT-B1'); assert.equal(w.tokens.get('refresh_token'), 'RT-B1');
  await w.api.request('/mobile/orders');
  assert.equal(w.calls('/api/mobile/orders').pop().auth, 'Bearer AT-B1');
});

test('C3-26d the deferred marker only ever names A\'s stale token; B\'s refresh token is never deleted and B adopts normally afterwards', async () => {
  // B signs in WHILE A's server logout is still pending, after A's deletion task: whatever A does afterwards must never mark B's token
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  const hold = deferred(); let refreshGate;
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) { await refreshGate; return w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }); }
    if (call.url.startsWith('/api/auth/logout')) { await hold.promise; return null; }
    if (!call.url.startsWith('/api/auth/') && call.auth === 'Bearer AT-A1') return w.unauthorized();
    return null;
  };
  const rg = deferred(); refreshGate = rg.promise;
  const p = w.api.request('/mobile/customers').catch((e) => e);
  await waitFor(() => w.refreshBodies.length === 1);
  const out = w.api.logout().then((r) => ({ r }), (e) => ({ e }));
  await flush();
  w.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain write failed'); };
  w.hooks.onDelete = async (k) => { if (k === 'refresh_token') throw storageError('delete', k); };
  rg.resolve();
  await waitFor(() => w.calls('/api/auth/logout').length === 1);
  await p; await flush(30);
  w.hooks.onSet = null; w.hooks.onDelete = null;
  assert.equal(markerRef(w), fingerprint('RT-A1'), 'the marker (written inside A\'s deletion task) names A\'s stale token');
  await w.signInAs('B'); // while A's server logout is still pending
  hold.resolve(); await out;
  assert.equal(w.tokens.get('refresh_token'), 'RT-B1', 'B\'s refresh token is never deleted');
  assert.notEqual(markerRef(w), fingerprint('RT-B1'), 'no marker ever names B\'s token');
  await w.api.request('/mobile/orders');
  assert.equal(w.calls('/api/mobile/orders').pop().auth, 'Bearer AT-B1', 'B adopts normally');
});

test('C3-26e A\'s delayed closeLogout(handleA) cannot close B\'s logout guard; B\'s logout completes normally', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders');
  const handleA = await w.api.beginLogout();
  await w.api.logout();
  await w.signInAs('B'); await w.api.request('/mobile/orders');
  await w.api.beginLogout();
  w.api['credentials'].closeLogout(handleA);
  await assert.rejects(w.api.request('/mobile/orders'), (e) => codeOf(e) === 'LOGOUT_IN_PROGRESS', 'B\'s guard is still active');
  await w.api.logout();
  assert.equal(w.tokens.has('auth_token'), false);
  assert.equal(JSON.parse(w.calls('/api/auth/logout').pop().body).refreshToken, 'RT-B1', 'B\'s logout carried B\'s token');
});

/* =============================================== C-3 serialization: no nested lock, honest reporting =============================================== */

test('C3-27 the deferred marker write fails twice inside the deletion lock task: its fallback deletion runs, the lock is released, and notCleared is re-checked honestly', async () => {
  const w = world();
  let rtFailures = 0;
  w.hooks.asyncSet = async (k) => { if (k === MARKER) throw new Error('AsyncStorage full'); };
  const res = await Promise.race([
    rotationDuringLogout(w, async (k) => { if (k === 'refresh_token' && rtFailures++ === 0) throw storageError('delete', k); }),
    realSleep(5000).then(() => 'HANG'),
  ]);
  assert.notEqual(res, 'HANG', 'logout settled (no nested lock acquisition)');
  assert.ok(res.r, 'nothing remained, so logout resolves');
  assert.equal(res.r.credentialsCleared, true);
  assert.equal(w.tokens.has('refresh_token'), false, 'the fallback deleted the stale stored token');
  w.hooks.asyncSet = null;
  const signIn = await Promise.race([w.signInAs('B'), realSleep(5000).then(() => 'HANG')]);
  assert.notEqual(signIn, 'HANG', 'the credential lock was released');
  assert.equal(w.tokens.get('auth_token'), 'AT-B1');
});

test('C3-28 static: the post-deletion step and setUnsavedMarker never call a function that takes the credential lock', () => {
  const api = read('services', 'api.ts');
  const body = (sig) => { const i = api.indexOf(sig); assert.ok(i >= 0, `missing ${sig}`); let d = 0; const j = api.indexOf('{', i + sig.length - 1); for (let k = j; k < api.length; k += 1) { if (api[k] === '{') d += 1; else if (api[k] === '}') { d -= 1; if (!d) return api.slice(i, k + 1); } } throw new Error('unbalanced'); };
  for (const sig of ['private async finishLogoutDeletion(', 'private async setUnsavedMarker(accountId: string | null)']) {
    assert.doesNotMatch(body(sig), /runExclusive|clearSession|setSessionTokens|deleteStoredTokens|endSession|\.expire\(|retryPersist|commitLogin|runLogoutCleanup/, sig);
  }
});

/* =============================================== guard-close ownership (approved correction) =============================================== */

test('C3-29 a guard AuthContext opened stays pending until AuthContext\'s cleanup finishes: a pre-account /auth/me in the window after authAPI.logout() returned is refused with no store read; a guard api.logout created itself closes when it completes', async () => {
  const w = await signedInAuth('A');
  // api.logout cannot delete the access token (so a stored token remains in the window); AuthContext's cleanup is paused inside the lock
  let accessDeletes = 0; const pause = deferred(); const reached = deferred();
  w.hooks.onDelete = async (k) => {
    if (k !== 'auth_token') return;
    accessDeletes += 1;
    if (accessDeletes === 1) throw storageError('delete', k);
    if (accessDeletes === 2) { reached.resolve(); await pause.promise; }
  };
  const out = w.render().logout();
  await reached.promise; // authAPI.logout() has returned; runLogoutCleanup has not finished
  assert.equal(w.calls('/api/auth/logout').length, 1, 'the API logout work is done');
  assert.equal(w.tokens.get('auth_token'), 'AT-A1', 'a stored access token remains (its deletion failed)');
  const s = w.storeLog.length; const f = w.fetchCalls.length; const rb = w.refreshBodies.length;
  await assert.rejects(w.api.getCurrentUser(), (e) => codeOf(e) === 'LOGOUT_IN_PROGRESS' && e.status === undefined);
  assert.deepEqual(w.storeLog.slice(s).filter(([op]) => op === 'get'), [], 'no stored-token read, reconciliation or adoption');
  assert.equal(w.fetchCalls.length, f, 'nothing sent'); assert.equal(w.refreshBodies.length, rb, 'no refresh');
  assert.ok(w.api['credentials'].openLogoutHandle(), 'the guard AuthContext opened is still open');
  pause.resolve(); await out; w.hooks.onDelete = null;
  assert.equal(w.api['credentials'].openLogoutHandle(), null, 'AuthContext\'s cleanup closed its own guard');
  assert.equal(w.api['credentials'].isLogoutPending(), false);
  await w.render().login('b@x', 'pw');
  await w.api.request('/mobile/orders');
  assert.equal(w.calls('/api/mobile/orders').pop().auth, 'Bearer AT-B1', 'a later sign-in and request work normally');
  // a guard api.logout created itself is closed when its own operation completes
  const x = world(); x.signIn('acct-A', 'AT-A1', 'RT-A1'); await x.api.request('/mobile/orders');
  await x.api.logout();
  assert.equal(x.api['credentials'].openLogoutHandle(), null); assert.equal(x.api['credentials'].isLogoutPending(), false);
});
