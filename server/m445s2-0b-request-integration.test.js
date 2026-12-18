/**
 * M4.4.5B-S2.0b: request, 401, refresh and pull-token integration (test-first).
 * STATIC FILE: imports no database code (fs, path, vm, node:test, assert, typescript only).
 *
 * The tests EXECUTE the real mobile modules api.ts, syncEngine.ts, syncStatus.ts, stockOps.ts, credentialManager.ts and
 * sessionBinding.ts in a vm with a small module loader (the S1 pull-binding technique). Only the platform edges are faked: the secure
 * token store (with a write log and controllable failures), AsyncStorage, WatermelonDB, the repositories and the network. Every
 * request is recorded on the fake wire with its Authorization header, `credentials` mode and X-Mobile-Client header.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8').replace(/\r/g, '');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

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
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
    const req = (spec) => {
      if (Object.prototype.hasOwnProperty.call(overrides, spec)) return overrides[spec];
      if (spec.startsWith('.')) { const f = resolveFile(file, spec); const k = keyOf(f); if (Object.prototype.hasOwnProperty.call(overrides, k)) return overrides[k]; return load(f); }
      throw new Error(`unmocked package ${spec}`);
    };
    vm.runInNewContext(code, { module: mod, exports: mod.exports, require: req, console: overrides.__console, setTimeout, clearTimeout, Promise, AbortController, Headers: class Headers { forEach() {} }, fetch: overrides.__fetch, __DEV__: false, URLSearchParams });
    return mod.exports;
  };
  return { load: (rel) => load(path.join(SRC, rel)) };
}

const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = async (n = 20) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };
const codeOf = (e) => e && (e.code || (e.details && e.details.code));
const isCode = (code) => (e) => codeOf(e) === code || assert.fail(`expected ${code}, got ${codeOf(e)} / ${e && e.message}`);

/** A fake device (secure store, AsyncStorage, database, network) with the real mobile modules on top. */
function world(initial = {}) {
  const w = { fetchCalls: [], statuses: [], queue: [], tokens: new Map(Object.entries(initial.tokens || {})), asyncMem: new Map(Object.entries(initial.async || {})), storeLog: [], hooks: {}, expired: 0, consoleLog: [] };
  // console output is recorded (never printed) so a test can check that no credential is logged
  const record = (...args) => { w.consoleLog.push(args.map((x) => { try { return typeof x === 'string' ? x : `${x && x.message ? x.message : ''} ${JSON.stringify(x)}`; } catch { return String(x); } }).join(' ')); };
  const silent = { log: record, warn: record, error: record, info: record };
  const storage = {
    getItemAsync: async (k) => { w.storeLog.push(['get', k]); if (w.hooks.onRead) await w.hooks.onRead(k); return w.tokens.has(k) ? w.tokens.get(k) : null; },
    // a hook returning 'drop' simulates a write that reports success but is not stored (read-back then differs)
    setItemAsync: async (k, v) => { w.storeLog.push(['set', k]); if (w.hooks.onSet && (await w.hooks.onSet(k, v)) === 'drop') return; w.tokens.set(k, v); },
    deleteItemAsync: async (k) => { w.storeLog.push(['del', k]); if (w.hooks.onDelete) await w.hooks.onDelete(k); w.tokens.delete(k); },
  };
  // AsyncStorage with explicit failure injection (asyncGet / asyncSet / asyncRemove hooks may throw) and an access log
  w.asyncLog = [];
  const asyncStorage = {
    getItem: async (k) => { w.asyncLog.push(['get', k]); if (w.hooks.asyncGet) { const r = await w.hooks.asyncGet(k); if (r !== undefined) return r; } return w.asyncMem.has(k) ? w.asyncMem.get(k) : null; },
    setItem: async (k, v) => { w.asyncLog.push(['set', k]); if (w.hooks.asyncSet) await w.hooks.asyncSet(k, v); w.asyncMem.set(k, String(v)); },
    removeItem: async (k) => { w.asyncLog.push(['remove', k]); if (w.hooks.asyncRemove) await w.hooks.asyncRemove(k); w.asyncMem.delete(k); },
    getAllKeys: async () => [...w.asyncMem.keys()],
  };
  const collection = (name) => ({ query: () => ({ fetch: async () => (name === 'sync_queue' ? w.queue : []), fetchCount: async () => 0 }), find: async () => { throw new Error('not found'); }, prepareCreate: () => ({}) });
  const database = { get: collection, write: async (fn) => fn(), batch: async () => undefined };
  const repo = () => class { async syncFromServer() {} async pruneNotIn() { return 0; } };
  const ok = (payload) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload, text: async () => JSON.stringify(payload) });
  const unauthorized = () => ({ ok: false, status: 401, headers: { get: () => 'application/json' }, json: async () => ({ error: 'expired' }), text: async () => '' });
  w.ok = ok; w.unauthorized = unauthorized;
  const defaultBody = (url) => {
    if (url.includes('/api/sync/bootstrap')) return { entities: { products: [], customers: [], orders: [], prices: { customerPrices: [] }, promotions: [] }, hasMore: false, pagination: {} };
    if (url.includes('/api/mobile/van-stock')) return { data: [{ productId: 'P1', quantity: 5, product: { name: 'Water' } }] };
    if (url.includes('/api/mobile/route/today')) return { data: [] };
    if (url.includes('/api/auth/login')) return { token: 'AT-L1', refreshToken: 'RT-L1', user: { id: 'acct-L' } };
    return { data: [] };
  };
  const fetch = async (url, init = {}) => {
    const h = init.headers || {};
    const call = { url: url.replace('https://api.test', ''), auth: h.Authorization, credentials: init.credentials, mobile: h['X-Mobile-Client'], body: init.body };
    w.fetchCalls.push(call);
    if (w.hooks.response) { const r = await w.hooks.response(call); if (r) return r; }
    return ok(defaultBody(url));
  };
  const overrides = {
    __console: silent, __fetch: fetch,
    'react-native': { Platform: { OS: 'ios' } },
    '@react-native-async-storage/async-storage': { default: asyncStorage },
    '@nozbe/watermelondb': { Q: { where: (col, val) => ({ col, val }) } },
    'utils/storage': { default: storage }, 'utils/runtime': { isExpoGo: false },
    'services/observability': { captureException() {}, trackEvent() {}, setUserContext() {} },
    'services/apiSecurity': { assertSecureApiUrl() {}, API_BASE_URL_VALUE: 'https://api.test' },
    'services/offlineNumbers': { nextTemporaryDocumentNumber: async () => 'SO-1' },
    'database/index': { database }, 'database/models/SyncQueue': { SyncQueue: class {} },
    'repositories/ProductRepository': { ProductRepository: repo() },
    'repositories/OrderRepository': { OrderRepository: repo() },
    'repositories/CustomerPricingRepository': { CustomerPricingRepository: repo() },
    'repositories/PromotionRepository': { PromotionRepository: repo() },
    'repositories/CustomerRepository': { CustomerRepository: repo() },
  };
  const loader = makeLoader(overrides);
  w.status = loader.load('services/syncStatus.ts');
  w.status.subscribeSessionExpired(() => { w.expired += 1; });
  w.api = loader.load('services/api.ts').apiClient;
  w.engine = loader.load('services/syncEngine.ts').syncEngine;
  w.stockOps = loader.load('services/stockOps.ts');
  // the existing sign-in / restore effect (AuthContext is unchanged in S2.0b): tokens stored, account set
  w.signIn = (id, at, rt) => { w.api.invalidateSessionAccount(); w.tokens.set('auth_token', at); w.tokens.set('refresh_token', rt); w.tokens.set('auth_user', JSON.stringify({ id })); w.api.setSessionAccount(id); };
  w.sentWith = (token) => w.fetchCalls.filter((c) => c.auth === `Bearer ${token}`).map((c) => c.url);
  w.calls = (part) => w.fetchCalls.filter((c) => c.url.includes(part));
  w.tokenReads = () => w.storeLog.filter(([op, k]) => op === 'get' && k === 'auth_token').length;
  w.lastStatus = () => w.statuses.concat(w.status.getSyncStatus()).pop();
  return w;
}

/** The marker records WHICH stored refresh token is stale, as a non-secret FNV-1a fingerprint (independent copy of the algorithm). */
const MARKER = 'credentialPersistDegraded:v1';
const fingerprint = (value) => { let h = 0x811c9dc5; for (let i = 0; i < value.length; i += 1) { h ^= value.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
const staleMarker = (accountId, staleRefreshToken) => JSON.stringify({ v: 2, accountId, staleRef: fingerprint(staleRefreshToken), at: 1 });
const markerReads = (w) => w.asyncLog.filter(([op, k]) => op === 'get' && k === MARKER).length;

/** 401 for the expired access token on data endpoints; the refresh endpoint answers via `refreshReply`. */
function expireToken(w, expired, refreshReply) {
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return refreshReply(call);
    if (!call.url.startsWith('/api/auth/') && call.auth === `Bearer ${expired}`) return w.unauthorized();
    return null;
  };
}

/* =============================================== tickets on every request =============================================== */

test('I1 every non-authentication request carries the ticket token (read from the store once per session), credentials:"omit" and X-Mobile-Client', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await w.api.request('/mobile/customers'); await w.api.request('/mobile/orders');
  assert.deepEqual(w.fetchCalls.map((c) => c.auth), ['Bearer AT-A1', 'Bearer AT-A1']);
  for (const c of w.fetchCalls) { assert.equal(c.credentials, 'omit'); assert.equal(c.mobile, 'vansales-native'); }
  assert.equal(w.tokenReads(), 1, 'the token is taken from the session ticket, not re-read from the store for every request');
  w.tokens.set('auth_token', 'AT-WRITTEN-ELSEWHERE'); // a write outside the credential manager, same session
  await w.api.request('/mobile/customers');
  assert.equal(w.fetchCalls.pop().auth, 'Bearer AT-A1');
});

test('I2 D-1: an UNBOUND request is refused when the session changes while it is being prepared; nothing leaves with the other account\'s token', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.onRead = async (k) => { if (k === 'auth_token') { w.hooks.onRead = null; w.signIn('acct-B', 'AT-B1', 'RT-B1'); } };
  await assert.rejects(w.api.request('/mobile/customers'), isCode('ACCOUNT_CHANGED'));
  assert.deepEqual(w.fetchCalls, []);
  const w2 = world(); w2.signIn('acct-A', 'AT-A1', 'RT-A1');
  let switched = false;
  w2.api.addRequestInterceptor(() => { if (!switched) { switched = true; w2.signIn('acct-B', 'AT-B1', 'RT-B1'); } });
  await assert.rejects(w2.api.request('/mobile/customers'), isCode('ACCOUNT_CHANGED'));
  assert.deepEqual(w2.sentWith('AT-B1'), []); assert.deepEqual(w2.fetchCalls, []);
});

test('I3 with no signed-in session a data request is refused locally (NO_SESSION), nothing is sent and no session-expired event is raised', async () => {
  const w = world({ tokens: { auth_token: 'AT-LEFTOVER' } });
  await assert.rejects(w.api.request('/mobile/customers'), isCode('NO_SESSION'));
  assert.deepEqual(w.fetchCalls, []); assert.equal(w.expired, 0);
});

test('I4 authentication endpoints carry no Authorization header and no ticket, with credentials:"omit"', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await w.api.login('a@x.ae', 'pw');
  const login = w.calls('/api/auth/login')[0];
  assert.equal(login.auth, undefined); assert.equal(login.credentials, 'omit'); assert.equal(login.mobile, 'vansales-native');
});

/* =============================================== refresh: single flight, stale 401, failures =============================================== */

test('I5 F2b: two simultaneous 401s start exactly ONE refresh; both requests are replayed once with the new token; credentials stored; no sign-out', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  const gate = deferred();
  expireToken(w, 'AT-A1', async () => { await gate.promise; return w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }); });
  const p1 = w.api.request('/mobile/customers'); const p2 = w.api.request('/mobile/orders');
  await flush();
  assert.equal(w.calls('/api/auth/refresh-token').length, 1);
  assert.match(w.calls('/api/auth/refresh-token')[0].body, /"refreshToken":"RT-A1"/);
  gate.resolve(); await Promise.all([p1, p2]);
  assert.equal(w.calls('/api/auth/refresh-token').length, 1, 'still one refresh');
  assert.deepEqual(w.sentWith('AT-A2').sort(), ['/api/mobile/customers', '/api/mobile/orders']);
  assert.equal(w.tokens.get('auth_token'), 'AT-A2'); assert.equal(w.tokens.get('refresh_token'), 'RT-A2'); assert.equal(w.expired, 0);
});

test('I6 R3: a 401 that arrives after B signed in is stale: no refresh, no replay, no clear, no session-expired; B keeps its tokens', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  const gate = deferred();
  w.hooks.response = async (call) => (call.url === '/api/mobile/customers' && call.auth === 'Bearer AT-A1' ? (await gate.promise, w.unauthorized()) : null);
  const p = w.api.request('/mobile/customers');
  await flush(); w.signIn('acct-B', 'AT-B1', 'RT-B1'); gate.resolve();
  await assert.rejects(p, isCode('ACCOUNT_CHANGED'));
  assert.equal(w.calls('/api/auth/refresh-token').length, 0); assert.equal(w.calls('/api/mobile/customers').length, 1);
  assert.equal(w.tokens.get('auth_token'), 'AT-B1'); assert.equal(w.tokens.get('refresh_token'), 'RT-B1'); assert.equal(w.expired, 0);
});

test('I7 R3: a refresh REFUSAL that arrives after B signed in clears nothing and raises no session-expired event', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  const gate = deferred();
  expireToken(w, 'AT-A1', async () => { await gate.promise; return w.unauthorized(); });
  const p = w.api.request('/mobile/customers');
  await flush(); w.signIn('acct-B', 'AT-B1', 'RT-B1'); gate.resolve();
  await assert.rejects(p, isCode('ACCOUNT_CHANGED'));
  assert.equal(w.tokens.get('auth_token'), 'AT-B1'); assert.equal(w.tokens.get('refresh_token'), 'RT-B1'); assert.equal(w.expired, 0);
  assert.deepEqual(w.sentWith('AT-B1'), []);
});

test('I8 a refusal for the CURRENT session clears the stored tokens and raises exactly one session-expired event', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  expireToken(w, 'AT-A1', async () => w.unauthorized());
  await assert.rejects(w.api.request('/mobile/customers'), (e) => e.status === 401);
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.tokens.has('refresh_token'), false);
  assert.equal(w.expired, 1); assert.equal(w.api.getSessionAccountId(), null);
});

test('I9 F2c: a network failure during the refresh keeps the session and the stored tokens; the error is transient; no session-expired', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  expireToken(w, 'AT-A1', async () => { throw new Error('Network request failed'); });
  await assert.rejects(w.api.request('/mobile/customers'), (e) => /network request failed/i.test(e.message) && codeOf(e) === 'REFRESH_UNAVAILABLE');
  assert.equal(w.tokens.get('auth_token'), 'AT-A1'); assert.equal(w.tokens.get('refresh_token'), 'RT-A1');
  assert.equal(w.expired, 0); assert.equal(w.api.getSessionAccountId(), 'acct-A');
});

test('I10 the single replay after a refresh stays in the same session: a switch before the replay dispatches refuses it', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  expireToken(w, 'AT-A1', async () => w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  let n = 0;
  w.api.addRequestInterceptor(({ url }) => { if (url.includes('/mobile/customers') && ++n === 2) w.signIn('acct-B', 'AT-B1', 'RT-B1'); });
  await assert.rejects(w.api.request('/mobile/customers'), isCode('ACCOUNT_CHANGED'));
  assert.deepEqual(w.sentWith('AT-B1'), []); assert.deepEqual(w.sentWith('AT-A2'), []);
});

test('I11 a 401 for the freshly refreshed token ends the session once: no second refresh, tokens cleared, one session-expired event', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' });
    return call.url.startsWith('/api/auth/') ? null : w.unauthorized();
  };
  await assert.rejects(w.api.request('/mobile/customers'), (e) => e.status === 401);
  assert.equal(w.calls('/api/auth/refresh-token').length, 1); assert.equal(w.calls('/api/mobile/customers').length, 2);
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.expired, 1);
});

test('I12 session-expired notifications are epoch-filtered: delivered only while the ended session is still the latest state', () => {
  const w = world();
  const before = w.expired;
  w.status.notifySessionExpired(7, () => false); assert.equal(w.expired, before, 'a stale expiry is dropped');
  w.status.notifySessionExpired(7, () => true); assert.equal(w.expired, before + 1);
  w.status.notifySessionExpired(); assert.equal(w.expired, before + 2, 'an unqualified call still notifies (compatibility)');
});

test('I13 logout while a refresh commit is being written: the logout clearing runs after it, so the old credentials are not left behind', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  expireToken(w, 'AT-A1', async () => w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  const writeGate = deferred();
  w.hooks.onSet = async (k, v) => { if (k === 'auth_token' && v === 'AT-A2') { w.hooks.onSet = null; await writeGate.promise; } };
  const p = w.api.request('/mobile/customers');
  await flush();
  const out = w.api.logout();
  await flush(); writeGate.resolve();
  await out; await assert.rejects(p, isCode('LOGOUT_IN_PROGRESS')); // C3.1 (D-C3-2): the replay is blocked once logout has begun
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.tokens.has('refresh_token'), false);
  assert.deepEqual(w.sentWith('AT-A2'), [], 'the request was not replayed after the logout');
});

/* =============================================== refresh persistence failure (requirement A) =============================================== */

test('A1 refresh rotated by the server but NOT saved: degraded state, the request completes with the in-memory token, sync is paused, a marker is written', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  expireToken(w, 'AT-A1', async () => w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  w.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain write failed'); };
  await w.api.request('/mobile/customers');
  assert.deepEqual(w.sentWith('AT-A2'), ['/api/mobile/customers']);
  assert.equal(w.tokens.get('auth_token'), 'AT-A1', 'the store still holds the old (now rotated) credentials');
  assert.deepEqual(JSON.parse(JSON.stringify(w.api.credentialHealth())), { present: true, persisted: false, state: 'persist-degraded' });
  assert.equal(JSON.parse(w.asyncMem.get('credentialPersistDegraded:v1')).accountId, 'acct-A');
  const before = w.fetchCalls.length;
  await w.engine.sync();
  assert.equal(w.fetchCalls.length, before, 'no pull and no push while the credentials are not saved');
  assert.match(w.status.getSyncStatus().error || '', /could not be saved/i); assert.equal(w.expired, 0, 'not silently signed out');
  w.hooks.onSet = null; // the store works again
  await w.engine.sync();
  assert.equal(w.tokens.get('auth_token'), 'AT-A2'); assert.equal(w.tokens.get('refresh_token'), 'RT-A2');
  assert.equal(w.asyncMem.has('credentialPersistDegraded:v1'), false);
  assert.deepEqual(w.calls('/api/sync/bootstrap').map((c) => c.auth), ['Bearer AT-A2']);
});

test('A2 after a restart with the unsaved-credentials marker, the stale stored refresh token is never used: no request, no refresh; a new login clears the marker', async () => {
  const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' }, async: { [MARKER]: staleMarker('acct-A', 'RT-A1') } });
  w.api.setSessionAccount('acct-A'); // the existing restore sets the account from the stored profile
  await assert.rejects(w.api.request('/mobile/customers'), isCode('CREDENTIALS_NOT_SAVED'));
  await assert.rejects(w.api.getCurrentUser(), isCode('CREDENTIALS_NOT_SAVED'));
  assert.deepEqual(w.fetchCalls, []);
  await w.api.login('a@x.ae', 'pw');
  assert.equal(w.asyncMem.has('credentialPersistDegraded:v1'), false);
});

/* =============================================== pull token =============================================== */

test('P1 the pull uses the run ticket: every pull request carries the run session token even if the store is overwritten mid-run; credentials omitted', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/sync/bootstrap')) w.tokens.set('auth_token', 'AT-EXTERNAL'); return null; };
  await w.engine.sync();
  assert.deepEqual(w.fetchCalls.map((c) => c.url.split('?')[0]), ['/api/sync/bootstrap', '/api/mobile/van-stock', '/api/mobile/route/today']);
  assert.deepEqual(w.fetchCalls.map((c) => c.auth), ['Bearer AT-A1', 'Bearer AT-A1', 'Bearer AT-A1']);
  for (const c of w.fetchCalls) { assert.equal(c.credentials, 'omit'); assert.equal(c.mobile, 'vansales-native'); }
});

test('P2 a pull page after a foreground refresh of the SAME session uses the newer in-memory credentials; another session stops the run', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  const run = await w.api.captureTicket('acct-A');
  assert.equal(w.api.ticketRequestInit(run).headers.Authorization, 'Bearer AT-A1');
  expireToken(w, 'AT-A1', async () => w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  await w.api.request('/mobile/customers');
  assert.equal(w.api.ticketRequestInit(run).headers.Authorization, 'Bearer AT-A2');
  w.signIn('acct-B', 'AT-B1', 'RT-B1');
  assert.throws(() => w.api.ticketRequestInit(run), isCode('ACCOUNT_CHANGED'));
  await w.api.request('/mobile/orders'); // B's session is now active in memory as well (a foreground request by B)
  assert.throws(() => w.api.ticketRequestInit(run), isCode('ACCOUNT_CHANGED'), 'the run of A never obtains B\'s credentials');
});

test('A3 logout while a failing refresh save is in progress: no unsaved-credentials marker and no degraded state are left for the ended session', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  expireToken(w, 'AT-A1', async () => w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  const writeGate = deferred();
  w.hooks.onSet = async (k, v) => { if (k === 'auth_token' && v === 'AT-A2') { w.hooks.onSet = null; await writeGate.promise; throw new Error('keychain write failed'); } };
  const p = w.api.request('/mobile/customers');
  await flush();
  const out = w.api.logout();
  await flush(); writeGate.resolve();
  await out; await assert.rejects(p, isCode('LOGOUT_IN_PROGRESS')); // C3.1 (D-C3-2): the replay is blocked once logout has begun
  assert.equal(w.asyncMem.has('credentialPersistDegraded:v1'), false);
  assert.equal(w.api.credentialHealth().state, 'none');
  assert.equal(w.tokens.has('auth_token'), false);
});

test('I14 replay contract: a request marked as the replay of an older session never dispatches, even when a valid newer session exists', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await w.api.request('/mobile/customers');
  w.signIn('acct-B', 'AT-B1', 'RT-B1');
  await assert.rejects(w.api.request('/mobile/orders', { _replayOf: { sessionId: 'live-session-of-A', epoch: 1 } }), isCode('ACCOUNT_CHANGED'));
  assert.deepEqual(w.sentWith('AT-B1'), []);
});

/* =============================================== compare-and-set contract (requirement B), direct =============================================== */

function pureManager(extra = {}) {
  const cache = new Map(); const sandbox = vm.createContext({ console, setTimeout, clearTimeout, Promise, Error, Symbol, Map, Set, Date, Math, JSON, Number, String, Object, Array });
  const one = (name) => { if (cache.has(name)) return cache.get(name).exports; const mod = { exports: {} }; cache.set(name, mod); const out = ts.transpileModule(read('services', `${name}.ts`), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText; vm.runInContext(`(function (exports, require, module) {${out}\n})`, sandbox)(mod.exports, (s) => one(s.slice(2)), mod); return mod.exports; };
  const { CredentialManager } = one('credentialManager'); const { SessionBinding } = one('sessionBinding');
  const data = new Map(); const log = [];
  const kv = { getItem: async (k) => (data.has(k) ? data.get(k) : null), setItem: async (k, v) => { log.push(['set', k]); data.set(k, v); }, deleteItem: async (k) => { log.push(['del', k]); data.delete(k); } };
  const session = new SessionBinding();
  const m = new CredentialManager({ kv, session, refresh: async () => ({ kind: 'unavailable' }), ...extra });
  return { m, log, data, session };
}

test('B2 expire contract: only the current session AND credential version can be ended by a 401; older versions and other sessions change nothing', async () => {
  const refused = [];
  const { m, log } = pureManager({ onRefused: (t) => refused.push(t.sessionId) });
  const t0 = await m.commitLogin(m.beginSessionChange(), { sessionId: 's1', accountId: 'acct-A', role: '', accessToken: 'AT-1', refreshToken: 'RT-1' });
  const t1 = (await m.applyRefreshOutcome(t0, { kind: 'ok', accessToken: 'AT-2', refreshToken: 'RT-2' })).ticket;
  const before = log.length;
  assert.equal(await m.expire(t0), false, 'a 401 for the older credential version does not end the session');
  assert.equal(log.length, before); assert.deepEqual(refused, []); assert.equal(m.isCurrent(t1), true);
  assert.equal(await m.expire(t1), true);
  assert.deepEqual(refused, ['s1']); assert.equal(m.ticket(), null);
  assert.equal(await m.expire(t1), false, 'an ended session cannot be ended again');
});

test('B1 commit contract: a refresh outcome for an OLDER credential version of the current session cannot commit; another session is refused', async () => {
  const { m, log } = pureManager();
  const t0 = await m.commitLogin(m.beginSessionChange(), { sessionId: 's1', accountId: 'acct-A', role: '', accessToken: 'AT-1', refreshToken: 'RT-1' });
  const r1 = await m.applyRefreshOutcome(t0, { kind: 'ok', accessToken: 'AT-2', refreshToken: 'RT-2' });
  assert.equal(r1.kind, 'refreshed'); assert.equal(r1.ticket.credentialVersion, 1);
  const writes = log.length;
  const stale = await m.applyRefreshOutcome(t0, { kind: 'ok', accessToken: 'AT-OLD', refreshToken: 'RT-OLD' });
  assert.equal(stale.kind, 'already'); assert.equal(stale.ticket.accessToken, 'AT-2'); assert.equal(log.length, writes, 'nothing written for the stale version');
  const refusedStale = await m.applyRefreshOutcome(t0, { kind: 'refused' });
  assert.equal(refusedStale.kind, 'already'); assert.equal(m.isCurrent(r1.ticket), true, 'a refusal for an older version does not end the session');
  const t1 = r1.ticket; await m.endSession();
  await m.commitLogin(m.beginSessionChange(), { sessionId: 's2', accountId: 'acct-A', role: '', accessToken: 'AT-9', refreshToken: 'RT-9' });
  await assert.rejects(m.applyRefreshOutcome(t1, { kind: 'ok', accessToken: 'AT-X', refreshToken: 'RT-X' }), isCode('ACCOUNT_CHANGED'));
});

/* =============================================== static wiring and scope =============================================== */

test('W1 wiring: the pull no longer reads the token from the store; the health check asks the API client; ops fetches omit cookies', () => {
  const engine = strip(read('services', 'syncEngine.ts'));
  const pull = engine.slice(engine.indexOf('private async pullFromServer()'), engine.indexOf('private async pushToServer()'));
  assert.doesNotMatch(pull, /storage\.getItemAsync/); assert.match(pull, /apiClient\.captureTicket\(run\.accountId\)/);
  assert.match(pull, /const res = await fetch\(`\$\{API_BASE_URL\}\$\{endpoint\}`, apiClient\.ticketRequestInit\(runTicket\)\);/);
  const health = strip(read('services', 'ops', 'adapters', 'DefaultHealthCheckService.ts'));
  assert.doesNotMatch(health, /getItemAsync\(ACCESS_TOKEN_KEY\)/); assert.match(health, /credentialHealth\(\)/);
  assert.equal((health.match(/credentials: 'omit'/g) || []).length, 2);
  const api = strip(read('services', 'api.ts'));
  assert.doesNotMatch(api, /private async refreshAccessToken\(/, 'the unguarded refresh path is gone');
  assert.match(api, /credentials: 'omit'/);
});

test('W2 scope: AuthContext, storage, sessionBinding and syncLifecycle do not use the credential manager (no S2.0c work); the restore and login orchestration is not wired', () => {
  for (const f of [['contexts', 'AuthContext.tsx'], ['utils', 'storage.ts'], ['services', 'sessionBinding.ts'], ['services', 'syncLifecycle.ts']]) assert.doesNotMatch(read(...f), /credentialManager|authFlow/);
  assert.doesNotMatch(read('services', 'api.ts'), /authFlow|restoreSession|loginSession/);
});

/* =============================================== corrective: the unsaved-credentials marker fails CLOSED =============================================== */

const degrade = (w) => { // a refresh the server rotates but the secure store cannot save
  expireToken(w, 'AT-A1', async () => w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  w.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain write failed'); };
};
const restartFrom = (w) => world({ tokens: Object.fromEntries(w.tokens), async: Object.fromEntries(w.asyncMem) });

test('K1 marker read succeeds and the marker is absent: the stored session is used normally', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await w.api.request('/mobile/customers');
  assert.deepEqual(w.sentWith('AT-A1'), ['/api/mobile/customers']);
  assert.equal(markerReads(w), 1);
});

test('K2 marker read succeeds and marks the STORED refresh token stale: refused (CREDENTIALS_NOT_SAVED), nothing sent, no refresh', async () => {
  const w = world({ async: { [MARKER]: staleMarker('acct-A', 'RT-A1') } }); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await assert.rejects(w.api.request('/mobile/customers'), isCode('CREDENTIALS_NOT_SAVED'));
  assert.deepEqual(w.fetchCalls, []);
  assert.equal(w.tokens.get('refresh_token'), 'RT-A1', 'the session is not cleared by the client');
});

test('K3 marker read rejects: persistence is UNKNOWN (bounded retry, then refused without a 401); nothing sent; the session and tokens are kept', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.asyncGet = async (k) => { if (k === MARKER) throw new Error('AsyncStorage unavailable'); };
  await assert.rejects(w.api.request('/mobile/customers'), (e) => codeOf(e) === 'CREDENTIAL_PERSISTENCE_UNKNOWN' && e.status === undefined);
  assert.equal(markerReads(w), 2, 'one retry, no unbounded loop');
  assert.deepEqual(w.fetchCalls, []);
  assert.equal(w.api.getSessionAccountId(), 'acct-A'); assert.equal(w.tokens.get('auth_token'), 'AT-A1'); assert.equal(w.tokens.get('refresh_token'), 'RT-A1');
  assert.equal(w.expired, 0);
  w.hooks.asyncGet = null; // storage recovers: the next request checks again and proceeds
  await w.api.request('/mobile/customers');
  assert.deepEqual(w.sentWith('AT-A1'), ['/api/mobile/customers']);
});

test('K4 a malformed or indeterminate marker value is treated as UNKNOWN: nothing sent', async () => {
  for (const raw of ['not json', JSON.stringify({ accountId: 'acct-A', at: 1 }), JSON.stringify({ v: 2 }), JSON.stringify({ v: 2, staleRef: 42 }), 'null']) {
    const w = world({ async: { [MARKER]: raw } }); w.signIn('acct-A', 'AT-A1', 'RT-A1');
    await assert.rejects(w.api.request('/mobile/customers'), isCode('CREDENTIAL_PERSISTENCE_UNKNOWN'), raw);
    assert.deepEqual(w.fetchCalls, [], raw);
  }
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.asyncGet = async (k) => (k === MARKER ? 12345 : undefined); // a non-string value from the store
  await assert.rejects(w.api.request('/mobile/customers'), isCode('CREDENTIAL_PERSISTENCE_UNKNOWN'));
});

test('K5 marker write fails: bounded retry, the known-stale stored refresh token is removed instead, sync stays paused, the session is NOT cleared; after a restart the stale token is never sent', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); degrade(w);
  w.hooks.asyncSet = async (k) => { if (k === MARKER) throw new Error('AsyncStorage full'); };
  await w.api.request('/mobile/customers');
  assert.deepEqual(w.sentWith('AT-A2'), ['/api/mobile/customers'], 'the request completes with the in-memory credentials');
  assert.equal(w.asyncLog.filter(([op, k]) => op === 'set' && k === MARKER).length, 2, 'one retry');
  assert.equal(w.tokens.has('refresh_token'), false, 'the rotated (dead) stored refresh token was removed');
  assert.equal(w.tokens.get('auth_token'), 'AT-A1'); assert.equal(w.api.getSessionAccountId(), 'acct-A'); assert.equal(w.expired, 0);
  const before = w.fetchCalls.length; await w.engine.sync(); assert.equal(w.fetchCalls.length, before, 'no pull and no push');
  const r = restartFrom(w); r.api.setSessionAccount('acct-A');
  expireToken(r, 'AT-A1', async () => r.ok({ token: 'X', refreshToken: 'Y' }));
  await assert.rejects(r.api.request('/mobile/customers'), (e) => e.status === 401);
  assert.equal(r.calls('/api/auth/refresh-token').length, 0, 'no refresh with a stale stored refresh token');
});

test('K6 marker deletion fails during a new login: the login succeeds, the marker cannot block the NEW credentials, and it is only cleared after the new credentials are verified', async () => {
  const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' }, async: { [MARKER]: staleMarker('acct-A', 'RT-A1') } });
  w.hooks.asyncRemove = async (k) => { if (k === MARKER) throw new Error('AsyncStorage unavailable'); };
  await w.api.login('l@x.ae', 'pw');
  assert.equal(w.asyncLog.filter(([op, k]) => op === 'remove' && k === MARKER).length, 2, 'bounded retry');
  assert.equal(w.asyncMem.has(MARKER), true);
  w.api.setSessionAccount('acct-L');
  await w.api.request('/mobile/customers');
  assert.deepEqual(w.sentWith('AT-L1'), ['/api/mobile/customers'], 'the marker names the old refresh token, not the new one');
  // a login whose tokens are NOT actually stored (read-back differs) must not clear the marker
  const w2 = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' }, async: { [MARKER]: staleMarker('acct-A', 'RT-A1') } });
  w2.hooks.onSet = async (k) => (k === 'auth_token' || k === 'refresh_token' ? 'drop' : undefined);
  await w2.api.login('l@x.ae', 'pw');
  assert.equal(w2.asyncMem.has(MARKER), true, 'not cleared: the new credentials were not verified in the store');
  assert.equal(w2.asyncLog.filter(([op, k]) => op === 'remove' && k === MARKER).length, 0);
});

test('K7 app restart with the marker present: the identity check and every request are refused before any network use of the stale token', async () => {
  const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' }, async: { [MARKER]: staleMarker('acct-A', 'RT-A1') } });
  await assert.rejects(w.api.getCurrentUser(), isCode('CREDENTIALS_NOT_SAVED'));
  w.api.setSessionAccount('acct-A');
  await assert.rejects(w.api.request('/mobile/customers'), isCode('CREDENTIALS_NOT_SAVED'));
  assert.deepEqual(w.fetchCalls, []);
});

test('K8 app restart with the marker UNAVAILABLE: the identity check is refused without a 401 (so the existing restore keeps the session); nothing sent; it proceeds once the marker can be read', async () => {
  const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' } });
  w.hooks.asyncGet = async (k) => { if (k === MARKER) throw new Error('AsyncStorage unavailable'); };
  await assert.rejects(w.api.getCurrentUser(), (e) => codeOf(e) === 'CREDENTIAL_PERSISTENCE_UNKNOWN' && e.status !== 401);
  assert.deepEqual(w.fetchCalls, []); assert.equal(w.tokens.get('auth_token'), 'AT-A1'); assert.equal(w.tokens.get('refresh_token'), 'RT-A1');
  w.hooks.asyncGet = null;
  await w.api.getCurrentUser();
  assert.deepEqual(w.sentWith('AT-A1'), ['/api/auth/me']);
});

test('K9 background sync while the marker state is UNKNOWN: refused before any pull or push; tokens and session kept', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.asyncGet = async (k) => { if (k === MARKER) throw new Error('AsyncStorage unavailable'); };
  await w.engine.sync();
  assert.deepEqual(w.fetchCalls, []);
  assert.match(w.status.getSyncStatus().error || '', /paused/i);
  assert.equal(w.tokens.get('auth_token'), 'AT-A1'); assert.equal(w.api.getSessionAccountId(), 'acct-A'); assert.equal(w.expired, 0);
  const stale = world({ async: { [MARKER]: staleMarker('acct-A', 'RT-A1') } }); stale.signIn('acct-A', 'AT-A1', 'RT-A1');
  await stale.engine.sync();
  assert.deepEqual(stale.fetchCalls, [], 'a marker naming the stored refresh token also pauses sync');
});

test('K10 successful credential persistence clears the marker safely; if that clearing fails, the marker no longer matches the saved token and does not block', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); degrade(w);
  await w.api.request('/mobile/customers');
  assert.equal(w.asyncMem.has(MARKER), true);
  w.hooks.onSet = null; await w.engine.sync();
  assert.equal(w.tokens.get('refresh_token'), 'RT-A2'); assert.equal(w.asyncMem.has(MARKER), false);
  const r = restartFrom(w); r.api.setSessionAccount('acct-A'); await r.api.request('/mobile/customers');
  assert.deepEqual(r.sentWith('AT-A2'), ['/api/mobile/customers']);
  const w2 = world(); w2.signIn('acct-A', 'AT-A1', 'RT-A1'); degrade(w2);
  await w2.api.request('/mobile/customers');
  w2.hooks.onSet = null; w2.hooks.asyncRemove = async (k) => { if (k === MARKER) throw new Error('AsyncStorage unavailable'); };
  await w2.engine.sync();
  assert.equal(w2.tokens.get('refresh_token'), 'RT-A2'); assert.equal(w2.asyncMem.has(MARKER), true, 'clearing failed');
  const r2 = restartFrom(w2); r2.api.setSessionAccount('acct-A'); await r2.api.request('/mobile/customers');
  assert.deepEqual(r2.sentWith('AT-A2'), ['/api/mobile/customers'], 'an obsolete marker does not block the saved credentials');
});

/* =============================================== corrective: remote configuration request never carries cookies =============================================== */

test('C1 AsyncRemoteConfigurationService: its single request omits cookies, carries X-Mobile-Client and no Authorization', async () => {
  const src = fs.readFileSync(path.join(SRC, 'services', 'ops', 'adapters', 'AsyncRemoteConfigurationService.ts'), 'utf8');
  assert.equal((strip(src).match(/fetch\(/g) || []).length, 1, 'exactly one network request in the service');
  const calls = [];
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
  const mod = { exports: {} };
  const mem = new Map();
  const req = (spec) => {
    if (spec === '@react-native-async-storage/async-storage') return { default: { getItem: async (k) => (mem.has(k) ? mem.get(k) : null), setItem: async (k, v) => { mem.set(k, v); } } };
    if (spec === 'react-native') return { Platform: { OS: 'android' } };
    if (spec === '../../apiSecurity') return { API_BASE_URL_VALUE: 'https://api.test' };
    return {};
  };
  vm.runInNewContext(out, { module: mod, exports: mod.exports, require: req, process: { env: {} }, __DEV__: false, setTimeout, clearTimeout, AbortController, console,
    fetch: async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => ({ logLevel: 'warn' }) }; } });
  const service = new mod.exports.AsyncRemoteConfigurationService();
  await service.refresh();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.test/api/mobile/runtime-config');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.headers['X-Mobile-Client'], 'vansales-native');
  assert.equal(calls[0].init.headers.Authorization, undefined);
});

/* =============================================== C1-Safe: strict storage errors reaching the API client =============================================== */

const storageError = (operation, key) => Object.assign(new Error(`Secure storage on this device could not ${operation} "${key}".`), { code: 'CREDENTIAL_STORAGE_UNAVAILABLE', operation, key });
const logoutBody = (w) => JSON.parse(w.calls('/api/auth/logout')[0].body);

test('L1 logout: an unreadable refresh token does not abort logout: the server is asked without one, both removals are attempted, the session is invalidated, no revocation is claimed', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.onRead = async (k) => { if (k === 'refresh_token') throw storageError('read', k); };
  const r = await w.api.logout();
  assert.equal(w.calls('/api/auth/logout').length, 1); assert.equal(logoutBody(w).refreshToken, null);
  assert.deepEqual(w.storeLog.filter(([op]) => op === 'del').map(([, k]) => k), ['auth_token', 'refresh_token']);
  assert.equal(w.api.getSessionAccountId(), null);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true });
});

test('L2 logout: when removing the access token fails, the refresh token is still removed, the session is still invalidated, and the storage failure is surfaced afterwards', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.onDelete = async (k) => { if (k === 'auth_token') throw storageError('delete', k); };
  await assert.rejects(w.api.logout(), (e) => e.code === 'CREDENTIAL_STORAGE_UNAVAILABLE'
    && JSON.stringify(e.logoutResult) === JSON.stringify({ serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: false, notCleared: ['auth_token'] }));
  assert.equal(w.tokens.has('refresh_token'), false); assert.equal(w.tokens.has('auth_token'), true);
  assert.equal(w.api.getSessionAccountId(), null);
  const w2 = world(); w2.signIn('acct-A', 'AT-A1', 'RT-A1');
  w2.hooks.onDelete = async (k) => { if (k === 'refresh_token') throw storageError('delete', k); };
  await assert.rejects(w2.api.logout(), (e) => JSON.stringify(e.logoutResult.notCleared) === JSON.stringify(['refresh_token']));
  assert.equal(w2.tokens.has('auth_token'), false, 'both removals are attempted independently');
});

test('L3 logout: a failed server call is never reported as revocation; the local clearing still happens and the server error is surfaced', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/auth/logout')) throw new Error('Network request failed'); return null; };
  await assert.rejects(w.api.logout(), (e) => e.logoutResult && e.logoutResult.serverLogoutAccepted === false && e.logoutResult.serverRevoked === false && e.logoutResult.credentialsCleared === true);
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.tokens.has('refresh_token'), false); assert.equal(w.api.getSessionAccountId(), null);
});

test('L4 logout success with a refresh token: the server ACCEPTED the logout, but its 200 does not confirm revocation (Option A); credentials cleared', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  const r = await w.api.logout();
  assert.equal(logoutBody(w).refreshToken, 'RT-A1');
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true });
});

test('L5 a request whose stored credentials cannot be read fails with CREDENTIAL_STORAGE_UNAVAILABLE and no status; nothing sent, nothing removed, the session kept', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.onRead = async (k) => { if (k === 'auth_token') throw storageError('read', k); };
  await assert.rejects(w.api.request('/mobile/customers'), (e) => (e.details && e.details.code) === 'CREDENTIAL_STORAGE_UNAVAILABLE' && e.status === undefined);
  assert.deepEqual(w.fetchCalls, []); assert.deepEqual(w.storeLog.filter(([op]) => op === 'del'), []);
  assert.equal(w.api.getSessionAccountId(), 'acct-A'); assert.equal(w.expired, 0);
});

/* =============================================== C1-Safe D-1 and Option A: truthful logout reporting =============================================== */
// serverLogoutAccepted: the logout request got a successful reply. serverRevoked: the server EXPLICITLY confirmed the revocation of the
// current session's refresh token. The current /api/auth/logout reply never confirms it (it answers 200 even when deleteMany matches
// nothing, server/index.js:781-805), so serverRevoked is false today. false means "not confirmed", not "the server revoked nothing".

const plainResult = (r) => JSON.parse(JSON.stringify(r));

test('R1 normal persisted session, server 200: accepted, but revocation NOT confirmed (the reply carries no confirmation)', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await w.api.request('/mobile/customers'); // the session is adopted and persisted (store and memory agree)
  const r = await w.api.logout();
  assert.equal(logoutBody(w).refreshToken, 'RT-A1');
  assert.deepEqual(plainResult(r), { serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true });
});

test('R2 persist-degraded: the stored refresh token is stale (the live one is only in memory); a 200 does NOT confirm revocation: serverRevoked false', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); degrade(w);
  await w.api.request('/mobile/customers');
  assert.equal(w.api.credentialHealth().state, 'persist-degraded');
  const r = await w.api.logout();
  assert.equal(logoutBody(w).refreshToken, 'RT-A2', 'C3.1: the live in-memory refresh token is sent, not the stale stored one');
  assert.deepEqual(plainResult(r), { serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true });
  assert.equal(w.api.getSessionAccountId(), null);
});

test('R3 credential-unknown: whether the stored refresh token is the live one cannot be known; a 200 does NOT confirm revocation: serverRevoked false', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  expireToken(w, 'AT-A1', async () => w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  let breakNextRead = false;
  w.hooks.onSet = async (k, v) => { if (k === 'refresh_token' && v === 'RT-A2') breakNextRead = true; };
  w.hooks.onRead = async (k) => { if (breakNextRead && k === 'auth_token') { breakNextRead = false; throw storageError('read', k); } };
  await assert.rejects(w.api.request('/mobile/customers'), (e) => codeOf(e) === 'CREDENTIAL_STATE_UNKNOWN');
  assert.equal(w.api.credentialHealth().state, 'credential-unknown');
  w.hooks.onSet = null; w.hooks.onRead = null;
  const r = await w.api.logout();
  assert.equal(w.calls('/api/auth/logout').length, 1);
  assert.deepEqual(plainResult(r), { serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true });
});

test('R4 no refresh token sent: serverRevoked false', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.tokens.delete('refresh_token');
  const r = await w.api.logout();
  assert.equal(logoutBody(w).refreshToken, null);
  assert.deepEqual(plainResult(r), { serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true });
});

test('R5 server failure (HTTP 500) for a normal persisted session: serverRevoked false; credentials still cleared; the error is surfaced', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await w.api.request('/mobile/customers');
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/logout') ? { ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => ({ error: 'down' }), text: async () => '' } : null);
  await assert.rejects(w.api.logout(), (e) => e.status === 500 && JSON.stringify(e.logoutResult) === JSON.stringify({ serverLogoutAccepted: false, serverRevoked: false, credentialsCleared: true }));
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.tokens.has('refresh_token'), false);
});

test('R6 local deletion failure in persist-degraded: logoutResult reports serverRevoked false, credentialsCleared false and exactly which item remains', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); degrade(w);
  await w.api.request('/mobile/customers');
  w.hooks.onDelete = async (k) => { if (k === 'auth_token') throw storageError('delete', k); };
  await assert.rejects(w.api.logout(), (e) => e.code === 'CREDENTIAL_STORAGE_UNAVAILABLE'
    && JSON.stringify(e.logoutResult) === JSON.stringify({ serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: false, notCleared: ['auth_token'] }));
  assert.equal(w.tokens.has('auth_token'), true); assert.equal(w.tokens.has('refresh_token'), false);
  assert.equal(w.api.getSessionAccountId(), null);
});

test('R7 after a restart (no session in memory), whatever the marker says, a 200 is accepted but never reported as revocation; the marker is only read', async () => {
  for (const [label, async, hook] of [
    ['stale', { [MARKER]: staleMarker('acct-A', 'RT-A1') }, null],
    ['unreadable', {}, async (k) => { if (k === MARKER) throw new Error('AsyncStorage unavailable'); }],
    ['obsolete', { [MARKER]: staleMarker('acct-A', 'RT-OLDER') }, null],
  ]) {
    const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' }, async });
    w.api.setSessionAccount('acct-A');
    if (hook) w.hooks.asyncGet = hook;
    const r = await w.api.logout();
    assert.deepEqual(plainResult(r), { serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true }, label);
    // C3.1 (D-C3-3): the stored token is sent only when the marker proves it current (obsolete); stale or unreadable -> null
    assert.equal(logoutBody(w).refreshToken, label === 'obsolete' ? 'RT-A1' : null, label);
    if (label !== 'unreadable') assert.equal(w.asyncMem.has(MARKER), true, `${label}: logout never changes the marker`);
  }
});

test('R8 D-1 gate (the precondition a future explicit server confirmation will need): the stored refresh token counts as the current session\'s token only when that is confirmable', async () => {
  const gate = (w, t) => w.api['storedRefreshTokenIsCurrent'](t);
  const adopted = world(); adopted.signIn('acct-A', 'AT-A1', 'RT-A1'); await adopted.api.request('/mobile/customers');
  assert.equal(await gate(adopted, 'RT-A1'), true, 'a session adopted and saved in this process');
  const degraded = world(); degraded.signIn('acct-A', 'AT-A1', 'RT-A1'); degrade(degraded); await degraded.api.request('/mobile/customers');
  assert.equal(await gate(degraded, 'RT-A1'), false, 'persist-degraded');
  const unknown = world(); unknown.signIn('acct-A', 'AT-A1', 'RT-A1');
  expireToken(unknown, 'AT-A1', async () => unknown.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }));
  let breakNextRead = false;
  unknown.hooks.onSet = async (k, v) => { if (k === 'refresh_token' && v === 'RT-A2') breakNextRead = true; };
  unknown.hooks.onRead = async (k) => { if (breakNextRead && k === 'auth_token') { breakNextRead = false; throw storageError('read', k); } };
  await assert.rejects(unknown.api.request('/mobile/customers'));
  assert.equal(await gate(unknown, 'RT-A2'), false, 'credential-unknown');
  const stale = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' }, async: { [MARKER]: staleMarker('acct-A', 'RT-A1') } });
  assert.equal(await gate(stale, 'RT-A1'), false, 'restart: marker names the stored token');
  const unreadable = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' } });
  unreadable.hooks.asyncGet = async (k) => { if (k === MARKER) throw new Error('AsyncStorage unavailable'); };
  assert.equal(await gate(unreadable, 'RT-A1'), false, 'restart: marker unreadable');
  const obsolete = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1' }, async: { [MARKER]: staleMarker('acct-A', 'RT-OLDER') } });
  assert.equal(await gate(obsolete, 'RT-A1'), true, 'restart: marker names an older token');
});

test('O3 logout: the server call fails AND removing the access token fails: never reported as accepted or revoked; the refresh token removal is still attempted independently; the session is invalidated; exactly the failed item(s) are listed; no credential is logged or exposed', async () => {
  const http500 = async (call) => (call.url.startsWith('/api/auth/logout') ? { ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => ({ error: 'down' }), text: async () => '' } : null);
  const network = async (call) => { if (call.url.startsWith('/api/auth/logout')) throw new Error('Network request failed'); return null; };
  for (const [serverFailure, response] of [['HTTP 500', http500], ['network failure', network]]) {
    for (const failing of [['auth_token'], ['auth_token', 'refresh_token']]) {
      const label = `${serverFailure}, failed removal of ${failing.join(' + ')}`;
      const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
      w.hooks.response = response;
      w.hooks.onDelete = async (k) => { if (failing.includes(k)) throw storageError('delete', k); };
      let caught = null;
      await w.api.logout().then((r) => assert.fail(`${label}: logout resolved as a success: ${JSON.stringify(r)}`), (e) => { caught = e; });
      assert.equal(w.calls('/api/auth/logout').length, 1, `${label}: the server was asked once`);
      assert.equal(caught.code, 'CREDENTIAL_STORAGE_UNAVAILABLE', `${label}: the storage failure is what is surfaced`);
      assert.deepEqual(JSON.parse(JSON.stringify(caught.logoutResult)), { serverLogoutAccepted: false, serverRevoked: false, credentialsCleared: false, notCleared: failing }, label);
      assert.deepEqual(w.storeLog.filter(([op]) => op === 'del').map(([, k]) => k), ['auth_token', 'refresh_token'], `${label}: both removals attempted`);
      assert.equal(w.tokens.has('auth_token'), true, `${label}: the access token really remains`);
      assert.equal(w.tokens.has('refresh_token'), failing.includes('refresh_token'), `${label}: the refresh token removal was independent`);
      assert.equal(w.api.getSessionAccountId(), null, `${label}: the local session is invalidated`);
      const exposed = [caught.message, JSON.stringify(caught.logoutResult), JSON.stringify(caught), ...w.consoleLog].join(String.fromCharCode(10));
      for (const secret of ['AT-A1', 'RT-A1']) assert.equal(exposed.includes(secret), false, `${label}: a credential appears in the error or the log`);
    }
  }
});
