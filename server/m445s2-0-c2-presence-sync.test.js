/**
 * M4.4.5B-S2.0 C2: credential presence and synchronisation fail-closed (test-first).
 * STATIC FILE: imports no database code (fs, path, vm, node:test, assert, typescript only).
 *
 * The tests EXECUTE the real mobile modules api.ts, syncEngine.ts, syncStatus.ts, stockOps.ts, credentialManager.ts,
 * credentialAvailability.ts and sessionBinding.ts in a vm (the S2.0b harness technique), and AuthContext.tsx with a minimal hook runtime
 * (the C1-Safe technique). Only the platform edges are faked: the secure store (access log, controllable failures), AsyncStorage,
 * WatermelonDB (a filtered in-memory sync queue), the repositories and the network (every request recorded).
 *
 * Scenarios T1-T19 follow the approved C2 proposal. "No change" means: no secure-store write or delete, no marker or ownership-stamp
 * write or removal, no session-expired event, no refresh, and queue rows identical in every field.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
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
const MARKER = 'credentialPersistDegraded:v1';
const OWNER = (id) => `queueOwner:v1:${id}`;
const storageError = (operation, key) => Object.assign(new Error(`Secure storage on this device could not ${operation} "${key}".`), { code: 'CREDENTIAL_STORAGE_UNAVAILABLE', operation, key });
const fingerprint = (value) => { let h = 0x811c9dc5; for (let i = 0; i < value.length; i += 1) { h ^= value.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
const staleMarker = (accountId, staleRefreshToken) => JSON.stringify({ v: 2, accountId, staleRef: fingerprint(staleRefreshToken), at: 1 });
const SIGN_IN_TEXT = 'Sign-in required. Your offline work is safe and will sync after you sign in.';

/** A fake device (secure store, AsyncStorage, database, network) with the real mobile modules on top. */
function world(initial = {}) {
  const w = { fetchCalls: [], statuses: [], queue: [], tokens: new Map(Object.entries(initial.tokens || {})), asyncMem: new Map(Object.entries(initial.async || {})), storeLog: [], asyncLog: [], hooks: {}, expired: 0, consoleLog: [], refreshBodies: [] };
  const record = (...args) => { w.consoleLog.push(args.map((x) => { try { return typeof x === 'string' ? x : `${x && x.message ? x.message : ''} ${JSON.stringify(x)}`; } catch { return String(x); } }).join(' ')); };
  const silent = { log: record, warn: record, error: record, info: record };
  const storage = {
    getItemAsync: async (k) => { w.storeLog.push(['get', k]); if (w.hooks.onRead) await w.hooks.onRead(k); return w.tokens.has(k) ? w.tokens.get(k) : null; },
    setItemAsync: async (k, v) => { w.storeLog.push(['set', k]); if (w.hooks.onSet && (await w.hooks.onSet(k, v)) === 'drop') return; w.tokens.set(k, v); },
    deleteItemAsync: async (k) => { w.storeLog.push(['del', k]); if (w.hooks.onDelete) await w.hooks.onDelete(k); w.tokens.delete(k); },
  };
  const asyncStorage = {
    getItem: async (k) => { w.asyncLog.push(['get', k]); if (w.hooks.asyncGet) { const r = await w.hooks.asyncGet(k); if (r !== undefined) return r; } return w.asyncMem.has(k) ? w.asyncMem.get(k) : null; },
    setItem: async (k, v) => { w.asyncLog.push(['set', k]); if (w.hooks.asyncSet) await w.hooks.asyncSet(k, v); w.asyncMem.set(k, String(v)); },
    removeItem: async (k) => { w.asyncLog.push(['remove', k]); if (w.hooks.asyncRemove) await w.hooks.asyncRemove(k); w.asyncMem.delete(k); },
    getAllKeys: async () => [...w.asyncMem.keys()],
  };
  // the sync queue honours Q.where(col, val) clauses (the engine queries 'pending', 'failed' and 'syncing' separately)
  const addRow = (fields) => { const row = { ...fields }; row.update = async (fn) => { fn(row); }; w.queue.push(row); return row; };
  const collection = (name) => ({
    query: (...clauses) => ({ fetch: async () => (name === 'sync_queue' ? w.queue.filter((r) => clauses.every((c) => r[c.col] === c.val)) : []), fetchCount: async () => 0 }),
    find: async (id) => { const r = w.queue.find((x) => x.id === id); if (!r) throw new Error('not found'); return r; },
    create: async (fn) => { const row = addRow({ id: `row-${w.queue.length + 1}`, createdAt: new Date(5000 + w.queue.length) }); fn(row); return row; },
    prepareCreate: () => ({}),
  });
  const database = { get: collection, write: async (fn) => fn(), batch: async () => undefined };
  const repo = () => class { async syncFromServer() {} async pruneNotIn() { return 0; } async getById() { return null; } };
  const ok = (payload) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload, text: async () => JSON.stringify(payload) });
  const unauthorized = () => ({ ok: false, status: 401, headers: { get: () => 'application/json' }, json: async () => ({ error: 'expired' }), text: async () => '' });
  w.ok = ok; w.unauthorized = unauthorized;
  const defaultBody = (url) => {
    if (url.includes('/api/sync/bootstrap')) return { entities: { products: [], customers: [], orders: [], prices: { customerPrices: [] }, promotions: [] }, hasMore: false, pagination: {} };
    if (url.includes('/api/mobile/van-stock')) return { data: [{ productId: 'P1', quantity: 5, product: { name: 'Water' } }] };
    if (url.includes('/api/mobile/route/today')) return { data: [] };
    if (url.includes('/api/sync/push')) return { results: [{ status: 'synced', resource: null }] };
    return { data: [] };
  };
  const fetch = async (url, init = {}) => {
    const h = init.headers || {};
    const call = { url: url.replace('https://api.test', ''), auth: h.Authorization, credentials: init.credentials, body: init.body };
    w.fetchCalls.push(call);
    if (call.url.startsWith('/api/auth/refresh-token')) { try { w.refreshBodies.push(JSON.parse(call.body).refreshToken); } catch { w.refreshBodies.push(null); } }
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
  w.status.subscribeSyncStatus((s) => w.statuses.push({ ...s }));
  w.api = loader.load('services/api.ts').apiClient;
  w.engine = loader.load('services/syncEngine.ts').syncEngine;
  w.loader = loader;
  // the existing sign-in / restore effect: tokens and profile stored, account set in memory (no ticket adopted yet)
  w.signIn = (id, at, rt) => { w.api.invalidateSessionAccount(); w.tokens.set('auth_token', at); w.tokens.set('refresh_token', rt); w.tokens.set('auth_user', JSON.stringify({ id })); w.api.setSessionAccount(id); };
  w.sentWith = (token) => w.fetchCalls.filter((c) => c.auth === `Bearer ${token}`).map((c) => c.url);
  w.calls = (part) => w.fetchCalls.filter((c) => c.url.includes(part));
  w.last = () => w.status.getSyncStatus();
  w.item = (id, fields = {}) => {
    const { owner = 'acct-A', ...rest } = fields;
    const row = addRow({ id, tableName: 'expenses', recordId: `rec-${id}`, clientRequestId: id, action: 'create', payload: JSON.stringify({ amount: 1, clientRequestId: id }), status: 'pending', retryCount: 0, nextRetryAt: undefined, lastAttemptAt: undefined, errorMessage: undefined, createdAt: new Date(1000 + w.queue.length), ...rest });
    if (owner) w.asyncMem.set(OWNER(id), owner);
    return row;
  };
  w.mark = () => ({ s: w.storeLog.length, a: w.asyncLog.length, r: w.refreshBodies.length, f: w.fetchCalls.length });
  return w;
}

const FIELDS = ['id', 'tableName', 'recordId', 'clientRequestId', 'action', 'payload', 'status', 'retryCount', 'nextRetryAt', 'lastAttemptAt', 'errorMessage'];
const snapshot = (w) => JSON.stringify(w.queue.map((r) => FIELDS.map((f) => (r[f] === undefined ? '<undef>' : r[f]))));
const ownerStamps = (w) => JSON.stringify([...w.asyncMem.entries()].filter(([k]) => k.startsWith('queueOwner:v1:')).sort());
const allReadsFail = (w) => { w.hooks.onRead = async (k) => { throw storageError('read', k); }; };

/** Nothing credential-related changed since `m`: no secure-store write/delete, no marker or stamp change, no refresh, no expiry. */
function assertNoCredentialChange(w, m, label = '') {
  assert.deepEqual(w.storeLog.slice(m.s).filter(([op]) => op !== 'get'), [], `${label} secure store written or deleted`);
  assert.deepEqual(w.asyncLog.slice(m.a).filter(([op, k]) => op !== 'get' && (k === MARKER || k.startsWith('queueOwner:v1:'))), [], `${label} marker or ownership stamp changed`);
  assert.equal(w.refreshBodies.length, m.r, `${label} a refresh was attempted`);
  assert.equal(w.expired, 0, `${label} a session-expired event was raised`);
}
function assertNoTokensExposed(w, tokens = ['AT-A1', 'RT-A1', 'AT-A2', 'RT-A2']) {
  const exposed = [JSON.stringify(w.statuses), ...w.consoleLog].join(String.fromCharCode(10));
  for (const t of tokens) assert.equal(exposed.includes(t), false, `token ${t} appears in a status or log`);
}

/**
 * A foreground request makes the credential manager 'credential-unknown': the access token is rejected (401), the server rotates
 * the tokens to AT-A2/RT-A2, and reading the save back fails. 'store-new': the writes landed; 'store-old': the writes were dropped.
 */
async function makeUnknown(w, mode) {
  const previous = w.hooks.response;
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' });
    if (call.url.startsWith('/api/mobile/customers') && call.auth === 'Bearer AT-A1') return w.unauthorized();
    return previous ? previous(call) : null;
  };
  let breakRead = false;
  w.hooks.onSet = async (k, v) => {
    if (k === 'refresh_token') breakRead = true;
    if (mode === 'store-old' && (k === 'auth_token' || k === 'refresh_token')) return 'drop';
    return undefined;
  };
  w.hooks.onRead = async (k) => { if (breakRead && k === 'auth_token') { breakRead = false; throw storageError('read', k); } };
  await assert.rejects(w.api.request('/mobile/customers'), (e) => codeOf(e) === 'CREDENTIAL_STATE_UNKNOWN');
  w.hooks.onSet = null; w.hooks.onRead = null; w.hooks.response = previous;
  assert.equal(w.api.credentialHealth().state, 'credential-unknown');
}

/* =============================================== sync fails closed before the run =============================================== */

test('T1 SecureStore read fails before sync begins: sync resolves PAUSED (storage_unavailable); nothing sent, queue and credentials unchanged, session kept', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.item('q1'); w.item('q2', { status: 'failed', retryCount: 2, nextRetryAt: 1, lastAttemptAt: 123, errorMessage: 'HTTP 503' });
  const before = snapshot(w); const stamps = ownerStamps(w); const m = w.mark();
  allReadsFail(w);
  await w.engine.sync();
  assert.deepEqual(w.fetchCalls, []);
  assert.equal(w.last().phase, 'auth_required'); assert.equal(w.last().reason, 'storage_unavailable');
  assert.match(w.last().error, /secure storage/i); assert.match(w.last().error, /paused/i);
  assert.equal(snapshot(w), before); assert.equal(ownerStamps(w), stamps);
  assertNoCredentialChange(w, m, 'T1');
  assert.equal(w.api.getSessionAccountId(), 'acct-A'); assert.equal(w.tokens.get('auth_token'), 'AT-A1');
  assertNoTokensExposed(w);
});

test('T2 SecureStore read fails DURING presence evaluation: the profile read (account unknown in memory) or the refresh-token read (readiness) fails: paused storage_unavailable, never "could not be saved"', async () => {
  const bg = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1', auth_user: JSON.stringify({ id: 'acct-A' }) } }); // background start: no account in memory
  bg.hooks.onRead = async (k) => { if (k === 'auth_user') throw storageError('read', k); };
  const m = bg.mark();
  await bg.engine.sync();
  assert.deepEqual(bg.fetchCalls, []); assert.equal(bg.last().reason, 'storage_unavailable'); assert.equal(bg.api.getSessionAccountId(), null);
  assertNoCredentialChange(bg, m, 'T2a');
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.onRead = async (k) => { if (k === 'refresh_token') throw storageError('read', k); };
  const m2 = w.mark();
  await w.engine.sync();
  assert.deepEqual(w.fetchCalls, []); assert.equal(w.last().reason, 'storage_unavailable');
  assert.doesNotMatch(w.last().error, /could not be saved/i, 'an unreadable store is not reported as an unsaved one');
  assertNoCredentialChange(w, m2, 'T2b');
});

test('T3 storage unavailable but a cached profile gave the account (offline restore): sync paused; offline work can still be queued and is stamped for that account', async () => {
  const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1', auth_user: JSON.stringify({ id: 'acct-A' }) } });
  w.api.setSessionAccount('acct-A'); // what AuthContext does from the cached profile when SecureStore cannot be read
  allReadsFail(w);
  const m = w.mark();
  await w.engine.sync();
  assert.deepEqual(w.fetchCalls, []); assert.equal(w.last().reason, 'storage_unavailable');
  assertNoCredentialChange(w, m, 'T3');
  await w.engine.queueSync('expenses', 'rec-new', 'create', { amount: 2 }, 'req-new');
  assert.equal(w.asyncMem.get(OWNER('req-new')), 'acct-A', 'new offline work is stamped for the signed-in account');
  assert.equal(w.queue.length, 1);
});

test('T4 storage unavailable and no cached profile (no account): paused without reading the profile; nothing sent, queue untouched', async () => {
  const w = world({ tokens: { auth_token: 'AT-A1' } });
  w.item('q1', { owner: 'acct-A' }); const before = snapshot(w);
  allReadsFail(w);
  const m = w.mark();
  await w.engine.sync();
  assert.deepEqual(w.fetchCalls, []); assert.equal(w.last().reason, 'storage_unavailable');
  assert.deepEqual(w.storeLog.slice(m.s).map(([, k]) => k), ['auth_token'], 'only the presence read');
  assert.equal(snapshot(w), before); assertNoCredentialChange(w, m, 'T4');
});

test('T5 credentials genuinely absent: sign_in_required with the existing text; nothing sent', async () => {
  const w = world();
  const m = w.mark();
  await w.engine.sync();
  assert.deepEqual(w.fetchCalls, []);
  assert.equal(w.last().phase, 'auth_required'); assert.equal(w.last().reason, 'sign_in_required'); assert.equal(w.last().error, SIGN_IN_TEXT);
  assertNoCredentialChange(w, m, 'T5');
});

test('T6 credentials readable again after an unavailable state: the next sync runs normally as the same account; the pause reason is cleared', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.item('q1');
  allReadsFail(w); await w.engine.sync();
  assert.equal(w.last().reason, 'storage_unavailable');
  w.hooks.onRead = null;
  await w.engine.sync();
  assert.equal(w.last().phase, 'ok'); assert.equal(w.last().reason, undefined, 'the pause reason does not stick to later statuses');
  assert.ok(w.calls('/api/sync/bootstrap').length >= 1); assert.equal(w.calls('/api/sync/push').length, 1);
  assert.deepEqual(w.fetchCalls.filter((c) => !c.url.startsWith('/api/auth/')).map((c) => c.auth).filter((a) => a !== 'Bearer AT-A1'), []);
  assert.equal(w.queue[0].status, 'synced');
});

/* =============================================== credential manager states and the refresh guard =============================================== */

test('T7 persist-degraded: a refresh uses ONLY the in-memory refresh token (never the stored one); sync stays paused (credentials_not_saved) while the save keeps failing', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) { const rt = JSON.parse(call.body).refreshToken; return rt === 'RT-A1' ? w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }) : w.ok({ token: 'AT-A3', refreshToken: 'RT-A3' }); }
    if (call.url.startsWith('/api/mobile/') && (call.auth === 'Bearer AT-A1' || (call.auth === 'Bearer AT-A2' && w.expireA2))) return w.unauthorized();
    return null;
  };
  w.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain write failed'); };
  await w.api.request('/mobile/customers');
  assert.equal(w.api.credentialHealth().state, 'persist-degraded');
  assert.equal(w.tokens.get('refresh_token') === 'RT-A2', false, 'the rotated refresh token is only in memory');
  w.expireA2 = true;
  await w.api.request('/mobile/customers');
  assert.deepEqual(w.refreshBodies, ['RT-A1', 'RT-A2'], 'the second refresh sent the in-memory token, not the stored one');
  const m = w.mark();
  await w.engine.sync();
  assert.equal(w.last().reason, 'credentials_not_saved'); assert.equal(w.fetchCalls.length, m.f, 'nothing pulled or pushed');
});

test('T8a credential-unknown, stored credentials DIFFER from memory: never adopted; the in-memory credentials continue as persist-degraded once the marker is recorded', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await makeUnknown(w, 'store-old');
  assert.equal(w.tokens.get('auth_token'), 'AT-A1');
  await w.api.request('/mobile/orders');
  assert.equal(w.calls('/api/mobile/orders')[0].auth, 'Bearer AT-A2', 'the stored (older) token is never adopted');
  assert.deepEqual(w.sentWith('AT-A1').filter((u) => u.startsWith('/api/mobile/orders')), []);
  assert.equal(w.api.credentialHealth().state, 'persist-degraded');
  assert.ok(w.asyncMem.has(MARKER), 'the unsaved-credentials marker is recorded');
  assert.equal(w.tokens.get('refresh_token'), 'RT-A1', 'nothing is deleted by reconciliation');
});

test('T8b credential-unknown, stored credentials differ and the marker CANNOT be recorded: stays credential-unknown; refused without a 401; nothing sent, nothing deleted', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await makeUnknown(w, 'store-old');
  w.hooks.asyncSet = async (k) => { if (k === MARKER) throw new Error('AsyncStorage full'); };
  const m = w.mark();
  await assert.rejects(w.api.request('/mobile/orders'), (e) => codeOf(e) === 'CREDENTIAL_PERSISTENCE_UNKNOWN' && e.status === undefined);
  assert.equal(w.fetchCalls.length, m.f); assert.equal(w.api.credentialHealth().state, 'credential-unknown');
  assert.deepEqual(w.storeLog.slice(m.s).filter(([op]) => op === 'del'), [], 'the stored refresh token is not deleted');
  assert.equal(w.tokens.get('refresh_token'), 'RT-A1'); assert.equal(w.expired, 0);
});

test('T8c credential-unknown and the store is UNREADABLE: stays credential-unknown; refused without a 401; nothing sent, adopted, written or deleted', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await makeUnknown(w, 'store-new');
  allReadsFail(w);
  const m = w.mark();
  await assert.rejects(w.api.request('/mobile/orders'), (e) => codeOf(e) === 'CREDENTIAL_STORAGE_UNAVAILABLE' && e.status === undefined);
  assert.equal(w.fetchCalls.length, m.f); assert.equal(w.api.credentialHealth().state, 'credential-unknown');
  assertNoCredentialChange(w, m, 'T8c');
});

test('T8d credential-unknown and the store holds EXACTLY the in-memory credentials: verified recovery; the request goes out with the new token; no marker written', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await makeUnknown(w, 'store-new');
  assert.equal(w.tokens.get('auth_token'), 'AT-A2');
  const m = w.mark();
  await w.api.request('/mobile/orders');
  assert.equal(w.calls('/api/mobile/orders')[0].auth, 'Bearer AT-A2');
  assert.notEqual(w.api.credentialHealth().state, 'credential-unknown'); assert.notEqual(w.api.credentialHealth().state, 'persist-degraded');
  assert.deepEqual(w.asyncLog.slice(m.a).filter(([op, k]) => op === 'set' && k === MARKER), []);
});

test('T8e credential-unknown: a 401 for a request of the SAME session never refreshes, never replays and never clears; it reports CREDENTIAL_STATE_UNKNOWN without a 401', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await w.api.request('/mobile/orders'); // ticket adopted
  const gate = deferred();
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/mobile/slow')) { await gate.promise; return w.unauthorized(); } return null; };
  const slow = w.api.request('/mobile/slow', { retries: 0 });
  await flush();
  await makeUnknown(w, 'store-new');
  const m = w.mark();
  gate.resolve();
  await assert.rejects(slow, (e) => codeOf(e) === 'CREDENTIAL_STATE_UNKNOWN' && e.status === undefined);
  assert.equal(w.refreshBodies.length, m.r, 'no refresh while the credential state is unknown');
  assert.equal(w.fetchCalls.length, m.f, 'no replay');
  assertNoCredentialChange(w, m, 'T8e');
});

test('T8f sync while credential-unknown: unreadable store -> paused credential_state_unknown, nothing sent; store equal to memory -> recovered and the run uses the new token', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await makeUnknown(w, 'store-new');
  allReadsFail(w);
  const m = w.mark();
  await w.engine.sync();
  assert.equal(w.last().reason, 'credential_state_unknown'); assert.equal(w.fetchCalls.length, m.f);
  assertNoCredentialChange(w, m, 'T8f');
  w.hooks.onRead = null;
  await w.engine.sync();
  assert.equal(w.last().phase, 'ok');
  assert.deepEqual(w.fetchCalls.slice(m.f).map((c) => c.auth).filter((a) => a !== 'Bearer AT-A2'), []);
});

test('T9 normal persisted session: a 401 refreshes once with the stored refresh token, the replay carries the new token, the new tokens are saved and read back', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' });
    if (call.url.startsWith('/api/mobile/') && call.auth === 'Bearer AT-A1') return w.unauthorized();
    return null;
  };
  await Promise.all([w.api.request('/mobile/customers'), w.api.request('/mobile/orders')]);
  assert.deepEqual(w.refreshBodies, ['RT-A1'], 'single flight');
  assert.equal(w.tokens.get('auth_token'), 'AT-A2'); assert.equal(w.tokens.get('refresh_token'), 'RT-A2');
  assert.equal(w.api.credentialHealth().persisted, true);
});

/* =============================================== failures inside a run =============================================== */

test('T10 storage fails between the presence check and the run ticket: the run stops before any request; paused storage_unavailable; the gate is released', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.item('q1');
  const before = snapshot(w);
  let reads = 0;
  w.hooks.onRead = async (k) => { reads += 1; if (reads > 2) throw storageError('read', k); }; // presence + readiness succeed, the ticket read fails
  const m = w.mark();
  await w.engine.sync();
  assert.equal(w.fetchCalls.length, m.f); assert.equal(w.last().phase, 'auth_required'); assert.equal(w.last().reason, 'storage_unavailable');
  assert.equal(snapshot(w), before); assertNoCredentialChange(w, m, 'T10');
  w.hooks.onRead = null;
  await w.engine.sync();
  assert.equal(w.last().phase, 'ok', 'the gate was released: a later run starts');
});

test('T11 storage fails before a PUSH (a foreground refresh made the credential state unknown mid-run): the item is restored EXACTLY, nothing is sent, the run pauses', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.item('q1', { status: 'failed', retryCount: 2, nextRetryAt: 1, lastAttemptAt: 123, errorMessage: 'HTTP 503' });
  w.item('q2');
  const before = snapshot(w); const stamps = ownerStamps(w);
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/mobile/route/today') && !w.didUnknown) { w.didUnknown = true; await makeUnknown(w, 'store-new'); allReadsFail(w); }
    return null;
  };
  await w.engine.sync();
  assert.equal(w.calls('/api/sync/push').length, 0, 'nothing was sent for the item');
  assert.equal(snapshot(w), before, 'status, retry count, retry time, last attempt and error message are exactly as before');
  assert.equal(ownerStamps(w), stamps);
  assert.equal(w.last().phase, 'auth_required'); assert.equal(w.last().reason, 'storage_unavailable');
  assert.equal(w.expired, 0); assert.equal(w.tokens.get('auth_token'), 'AT-A2');
  assertNoTokensExposed(w);
});

test('T11b a credential-state failure AFTER a server 401 during a push keeps the existing 401 treatment: item back to pending with no retry count, run paused (not "sign-in required")', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.item('q1', { retryCount: 1 });
  let breakRead = false;
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' });
    if (call.url.startsWith('/api/sync/push') && call.auth === 'Bearer AT-A1') return w.unauthorized();
    return null;
  };
  w.hooks.onSet = async (k) => { if (k === 'refresh_token') breakRead = true; };
  w.hooks.onRead = async (k) => { if (breakRead && k === 'auth_token') { breakRead = false; throw storageError('read', k); } };
  await w.engine.sync();
  assert.equal(w.queue[0].status, 'pending'); assert.equal(w.queue[0].retryCount, 1); assert.equal(w.queue[0].nextRetryAt, undefined);
  assert.equal(w.last().reason, 'credential_state_unknown'); assert.equal(w.expired, 0);
  assert.equal(w.tokens.has('auth_token'), true, 'nothing deleted');
});

test('T12 storage fails before a PULL stage (the credential state became unknown during the van-stock step): the pull stops; the route is never requested; paused credential_state_unknown', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.item('q1');
  const before = snapshot(w);
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/mobile/van-stock') && !w.didUnknown) { w.didUnknown = true; await makeUnknown(w, 'store-new'); allReadsFail(w); }
    return null;
  };
  await w.engine.sync();
  assert.equal(w.calls('/api/mobile/route/today').length, 0); assert.equal(w.calls('/api/sync/push').length, 0);
  assert.equal(w.last().reason, 'credential_state_unknown'); assert.equal(snapshot(w), before);
  assert.doesNotMatch(w.last().message || '', /account changed/i);
});

test('T13 a sync call while a run is active reads nothing and publishes nothing, even when storage is failing; the active run reports its own result', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  const gate = deferred();
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/sync/bootstrap')) await gate.promise; return null; };
  const first = w.engine.sync();
  for (let i = 0; i < 50 && !w.calls('/api/sync/bootstrap').length; i += 1) await flush(2);
  assert.equal(w.last().phase, 'syncing');
  allReadsFail(w);
  const m = w.mark(); const published = w.statuses.length;
  await w.engine.sync();
  assert.equal(w.storeLog.length, m.s, 'the second call read nothing'); assert.equal(w.statuses.length, published, 'and published nothing');
  w.hooks.onRead = null; gate.resolve();
  await first;
  assert.equal(w.last().phase, 'ok');
});

test('T12b storage unavailable at the van-stock request itself (credential state became unknown during the bootstrap): the pull stops at once, paused storage_unavailable; the route is never requested', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.item('q1');
  const before = snapshot(w);
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/sync/bootstrap') && !w.didUnknown) { w.didUnknown = true; await makeUnknown(w, 'store-new'); allReadsFail(w); }
    return null;
  };
  await w.engine.sync();
  assert.equal(w.calls('/api/mobile/van-stock').length, 0, 'refused before dispatch'); assert.equal(w.calls('/api/mobile/route/today').length, 0);
  assert.equal(w.last().reason, 'storage_unavailable'); assert.equal(snapshot(w), before); assert.equal(w.calls('/api/sync/push').length, 0);
});

test('T13b a pause found by a call whose checks were still running when ANOTHER call started a run does not overwrite the active run\'s status', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  const firstRead = deferred(); const gate = deferred();
  let reads = 0;
  w.hooks.onRead = async (k) => { reads += 1; if (reads === 1) { await firstRead.promise; throw storageError('read', k); } };
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/sync/bootstrap')) await gate.promise; return null; };
  const late = w.engine.sync(); // blocked in its presence read
  await flush();
  const running = w.engine.sync(); // passes its checks and starts the run
  for (let i = 0; i < 50 && !w.calls('/api/sync/bootstrap').length; i += 1) await flush(2);
  assert.equal(w.last().phase, 'syncing');
  firstRead.resolve(); await late;
  assert.equal(w.last().phase, 'syncing', 'the late pause did not overwrite the active run');
  gate.resolve(); await running;
  assert.equal(w.last().phase, 'ok');
});

test('T20 only classified failures pause: an unexpected error before the run or during it stays visible as an error (phase error, the call rejects)', async () => {
  const bg = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1', auth_user: JSON.stringify({ id: 'acct-A' }) } });
  bg.hooks.onRead = async (k) => { if (k === 'auth_user') throw new Error('unexpected platform failure'); };
  await assert.rejects(bg.engine.sync(), /unexpected platform failure/);
  assert.equal(bg.last().phase, 'error'); assert.equal(bg.last().reason, undefined);
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.hooks.response = async (call) => (call.url.startsWith('/api/sync/bootstrap') ? { ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => ({ error: 'down' }), text: async () => '' } : null);
  await assert.rejects(w.engine.sync(), /HTTP 500/);
  assert.equal(w.last().phase, 'error'); assert.equal(w.last().reason, undefined);
});

test('T14 retry after storage recovers: a run stopped by an unreadable store at ticket time succeeds on the next trigger; the reason is cleared', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.item('q1');
  let reads = 0;
  w.hooks.onRead = async (k) => { reads += 1; if (reads > 2) throw storageError('read', k); };
  await w.engine.sync();
  assert.equal(w.last().reason, 'storage_unavailable');
  w.hooks.onRead = null;
  await w.engine.sync();
  assert.equal(w.last().phase, 'ok'); assert.equal(w.last().reason, undefined); assert.equal(w.queue[0].status, 'synced');
});

test('T15 account-owned pending and retryable failed work is untouched while storage is unavailable and processed in FIFO order after recovery', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.item('q1'); w.item('q2', { status: 'failed', retryCount: 1, nextRetryAt: 1, lastAttemptAt: 50, errorMessage: 'HTTP 503' });
  const before = snapshot(w);
  allReadsFail(w); await w.engine.sync(); await w.engine.sync();
  assert.equal(snapshot(w), before);
  w.hooks.onRead = null; await w.engine.sync();
  assert.deepEqual(w.queue.map((r) => r.status), ['synced', 'synced']);
  assert.deepEqual(w.calls('/api/sync/push').map((c) => JSON.parse(c.body).operations[0].clientRequestId), ['q1', 'q2']);
});

test('T16 unstamped (unknown-owner) legacy work: untouched while unavailable; after recovery still held: never sent, never stamped or adopted', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  w.item('legacy', { owner: null }); w.item('mine');
  allReadsFail(w); await w.engine.sync();
  w.hooks.onRead = null; await w.engine.sync();
  assert.deepEqual(w.calls('/api/sync/push').map((c) => JSON.parse(c.body).operations[0].clientRequestId), ['mine']);
  assert.equal(w.queue[0].status, 'pending'); assert.equal(w.asyncMem.has(OWNER('legacy')), false);
  assert.match(w.last().message || '', /no known owner/);
});

test('T17a logout and account switch are unchanged: a pending logout stops sync before any read; after a switch only the new account\'s token is used', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  allReadsFail(w);
  assert.equal(await w.engine.stopForLogout(), 'idle');
  const m = w.mark(); const published = w.statuses.length;
  await w.engine.sync();
  assert.equal(w.storeLog.length, m.s); assert.equal(w.statuses.length, published);
  w.engine.endLogout(); w.hooks.onRead = null;
  w.signIn('acct-B', 'AT-B1', 'RT-B1');
  await w.engine.sync();
  assert.deepEqual(w.fetchCalls.map((c) => c.auth).filter((a) => a !== 'Bearer AT-B1'), []);
});

test('T17b a session change while a credential-unknown reconciliation is reading the store: nothing is adopted and nothing leaves with either account\'s token', async () => {
  const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
  await makeUnknown(w, 'store-new');
  w.hooks.onRead = async (k) => { if (k === 'auth_token') { w.hooks.onRead = null; w.api.invalidateSessionAccount(); w.api.setSessionAccount('acct-B'); } };
  const m = w.mark();
  await assert.rejects(w.api.request('/mobile/orders'), (e) => ['ACCOUNT_CHANGED', 'NO_SESSION'].includes(codeOf(e)));
  assert.equal(w.fetchCalls.length, m.f);
  assert.equal(w.api.credentialHealth().state, 'credential-unknown', 'the stale reconciliation resolved nothing: the manager is still credential-unknown');
});

test('T18 no credential deletion, marker removal, expiry, refresh or account adoption happens because storage is unavailable (all pre-run and in-run paths)', async () => {
  for (const setup of ['before-run', 'ticket', 'push']) {
    const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.item('q1');
    w.asyncMem.set(MARKER, staleMarker('acct-A', 'RT-OLDER')); // an obsolete marker must not be removed by a pause either
    let m = w.mark();
    if (setup === 'before-run') allReadsFail(w);
    if (setup === 'ticket') { let reads = 0; w.hooks.onRead = async (k) => { reads += 1; if (reads > 2) throw storageError('read', k); }; }
    if (setup === 'push') w.hooks.response = async (call) => { if (call.url.startsWith('/api/mobile/route/today') && !w.didUnknown) { w.didUnknown = true; await makeUnknown(w, 'store-new'); allReadsFail(w); m = w.mark(); } return null; };
    await w.engine.sync();
    assertNoCredentialChange(w, m, setup);
    // (in the push setup the pull's normal adoption already removed the obsolete marker before the failure: existing behaviour)
    if (setup !== 'push') assert.equal(w.asyncMem.has(MARKER), true, `${setup}: marker kept`);
    assert.equal(w.api.getSessionAccountId(), 'acct-A', `${setup}: no account adopted or cleared`);
  }
});

/* =============================================== F7: CREDENTIAL_STATE_UNKNOWN is not a rejected session =============================================== */

test('T19 cold-start restore: a refresh whose save cannot be read back is reported WITHOUT HTTP 401 (CREDENTIAL_STATE_UNKNOWN), so it is never treated as a rejected session; nothing deleted', async () => {
  const w = world({ tokens: { auth_token: 'AT-A1', refresh_token: 'RT-A1', auth_user: JSON.stringify({ id: 'acct-A' }) } });
  let breakRead = false;
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/refresh-token')) return w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' });
    if (call.url.startsWith('/api/auth/me') && call.auth === 'Bearer AT-A1') return w.unauthorized();
    return null;
  };
  w.hooks.onSet = async (k) => { if (k === 'refresh_token') breakRead = true; };
  w.hooks.onRead = async (k) => { if (breakRead && k === 'auth_token') { breakRead = false; throw storageError('read', k); } };
  await assert.rejects(w.api.getCurrentUser(), (e) => codeOf(e) === 'CREDENTIAL_STATE_UNKNOWN' && e.status === undefined);
  assert.deepEqual(w.storeLog.filter(([op]) => op === 'del'), []); assert.equal(w.expired, 0);
});

/* AuthContext executed with a minimal hook runtime (the C1-Safe technique): how the restore treats that error. */
function runModule(file, req, globals = {}, tsx = false) {
  const mod = { exports: {} };
  const out = ts.transpileModule(fs.readFileSync(path.join(SRC, ...file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, jsx: tsx ? ts.JsxEmit.React : undefined } }).outputText;
  vm.runInNewContext(out, { module: mod, exports: mod.exports, require: req, console: { log() {}, warn() {}, error() {}, info() {} }, Promise, setTimeout: () => 0, clearTimeout() {}, JSON, Error, ...globals });
  return mod.exports;
}
// C4.2 fixture: a realistic JWT-shaped token whose payload carries the account's userId (the app decodes it only for a local ownership check)
const jwtFor = (userId, label) => `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ userId, label })).toString('base64url')}.sig-${label}`;
function restoreWorld(meError) {
  const realStorage = runModule(['utils', 'storage.ts'], (spec) => {
    if (spec === 'react-native') return { Platform: { OS: 'ios' } };
    if (spec === '@react-native-async-storage/async-storage') return { default: {} };
    if (spec === './runtime') return { isExpoGo: false };
    throw new Error(`unexpected import ${spec}`);
  });
  const w = { store: new Map([['auth_token', jwtFor('acct-A', 'AT-A1')], ['refresh_token', jwtFor('acct-A', 'RT-A1')], ['auth_user', JSON.stringify({ profileFormat: 2, ownerUserId: 'acct-A', id: 'acct-A', name: 'A' })]]), deletes: [] }; // C4.2 (A6)
  const storage = { getItemAsync: async (k) => (w.store.has(k) ? w.store.get(k) : null), setItemAsync: async (k, v) => { w.store.set(k, v); }, deleteItemAsync: async (k) => { w.deletes.push(k); w.store.delete(k); } };
  const h = { state: [], i: 0, effects: [], ran: new Set() };
  const React = {
    useState: (init) => { const k = h.i++; if (!(k in h.state)) h.state[k] = typeof init === 'function' ? init() : init; return [h.state[k], (v) => { h.state[k] = typeof v === 'function' ? v(h.state[k]) : v; }]; },
    useRef: (init) => { const k = h.i++; if (!(k in h.state)) h.state[k] = { current: init }; return h.state[k]; },
    useEffect: (fn) => { const k = h.i++; if (!h.ran.has(k)) { h.ran.add(k); h.effects.push(fn); } },
    createContext: () => ({ Provider: 'Provider' }), useContext: () => undefined, createElement: (type, props) => ({ type, props }),
  };
  const fakes = {
    react: { default: React, ...React },
    '../utils/storage': { default: storage, isCredentialStorageError: realStorage.isCredentialStorageError },
    '../services/profileStore': runModule(['services', 'profileStore.ts'], (spec) => { throw new Error(`unexpected import ${spec}`); }), // C4.2 (A6): the real module
    '@react-native-async-storage/async-storage': { default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined, getAllKeys: async () => [] } },
    '../services/statementCache': { activateAccount: async () => undefined, deactivateAccount: async () => undefined },
    '../services/api': { apiClient: { setSessionAccount() {}, invalidateSessionAccount() {}, getSessionState: () => ({ accountId: null, epoch: 0 }), isSessionUnchanged: () => true }, authAPI: { getCurrentUser: async () => { throw meError; }, login: async () => ({}), logout: async () => ({}) } },
    '../services/device': { deviceService: { initializeNotificationListeners() {}, cleanupNotificationListeners() {}, registerPush: async () => ({}), sendPushTokenToServer: async () => undefined, removePushTokenFromServer: async () => undefined } },
    '../services/observability': { setUserContext() {}, trackEvent() {} },
    '../services/syncEngine': { syncEngine: { initialize: async () => ({ recoveredCount: 0 }), stopForLogout: async () => 'idle', endLogout() {}, sync: async () => undefined } },
    '../services/syncStatus': { subscribeSessionExpired: () => () => undefined },
  };
  const mod = runModule(['contexts', 'AuthContext.tsx'], (spec) => { if (spec in fakes) return fakes[spec]; throw new Error(`unexpected import ${spec}`); }, {}, true);
  w.render = () => { h.i = 0; return mod.AuthProvider({ children: null }).props.value; };
  w.start = async () => { w.render(); for (const fn of h.effects) fn(); await flush(30); return w.render(); };
  return w;
}

test('T19b AuthContext restore (unchanged file): the error api.ts now raises keeps the saved sign-in when a cached profile exists; the same code WITH a 401 would have deleted it (the misclassification C2 removes)', async () => {
  const unknownNow = Object.assign(new Error('The saved sign-in details could not be confirmed on this device. Try again shortly.'), { status: undefined, details: { code: 'CREDENTIAL_STATE_UNKNOWN' } });
  const kept = restoreWorld(unknownNow);
  const v = await kept.start();
  assert.deepEqual(kept.deletes, []); assert.equal(v.user && v.user.id, 'acct-A');
  const before = restoreWorld(Object.assign(new Error('x'), { status: 401, details: { code: 'CREDENTIAL_STATE_UNKNOWN' } }));
  await before.start();
  assert.deepEqual(before.deletes, ['auth_token', 'refresh_token', 'auth_user'], 'control: a 401 is a rejected session in AuthContext (unchanged)');
});

/* =============================================== API tables: presence and readiness =============================================== */

test('P1 sessionPresence: present / absent / unavailable; a read failure is NEVER absent; credential-unknown with an unreadable store is unavailable; hasSession() is unchanged', async () => {
  const present = world(); present.signIn('acct-A', 'AT-A1', 'RT-A1');
  assert.equal(await present.api.sessionPresence(), 'present'); assert.equal(await present.api.hasSession(), true);
  const absent = world();
  assert.equal(await absent.api.sessionPresence(), 'absent'); assert.equal(await absent.api.hasSession(), false);
  const broken = world(); broken.signIn('acct-A', 'AT-A1', 'RT-A1'); allReadsFail(broken);
  assert.equal(await broken.api.sessionPresence(), 'unavailable');
  await assert.rejects(broken.api.hasSession(), (e) => codeOf(e) === 'CREDENTIAL_STORAGE_UNAVAILABLE', 'hasSession keeps its existing behaviour (rejects)');
  const unknown = world(); unknown.signIn('acct-A', 'AT-A1', 'RT-A1'); await makeUnknown(unknown, 'store-new'); allReadsFail(unknown);
  assert.equal(await unknown.api.sessionPresence(), 'unavailable');
});

test('P2 syncReadiness names the reason; credentialsReadyForSync() returns exactly (syncReadiness() === "ready") for every state', async () => {
  const cases = {
    adopted: async () => { const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await w.api.request('/mobile/orders'); return [w, 'ready']; },
    'not adopted, marker absent': async () => { const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); return [w, 'ready']; },
    'marker obsolete': async () => { const w = world({ async: { [MARKER]: staleMarker('acct-A', 'RT-OLDER') } }); w.signIn('acct-A', 'AT-A1', 'RT-A1'); return [w, 'ready']; },
    'marker stale': async () => { const w = world({ async: { [MARKER]: staleMarker('acct-A', 'RT-A1') } }); w.signIn('acct-A', 'AT-A1', 'RT-A1'); return [w, 'not-saved']; },
    'marker unreadable': async () => { const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.hooks.asyncGet = async (k) => { if (k === MARKER) throw new Error('x'); }; return [w, 'state-unknown']; },
    'refresh token unreadable': async () => { const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); w.hooks.onRead = async (k) => { if (k === 'refresh_token') throw storageError('read', k); }; return [w, 'unavailable']; },
    'persist-degraded, save still failing': async () => {
      const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
      w.hooks.response = async (call) => (call.url.startsWith('/api/auth/refresh-token') ? w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }) : (call.auth === 'Bearer AT-A1' ? w.unauthorized() : null));
      w.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain'); };
      await w.api.request('/mobile/orders'); return [w, 'not-saved'];
    },
    'persist-degraded, save recovers': async () => {
      const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1');
      w.hooks.response = async (call) => (call.url.startsWith('/api/auth/refresh-token') ? w.ok({ token: 'AT-A2', refreshToken: 'RT-A2' }) : (call.auth === 'Bearer AT-A1' ? w.unauthorized() : null));
      w.hooks.onSet = async (k) => { if (k === 'auth_token' || k === 'refresh_token') throw new Error('keychain'); };
      await w.api.request('/mobile/orders'); w.hooks.onSet = null; return [w, 'ready'];
    },
    'credential-unknown': async () => { const w = world(); w.signIn('acct-A', 'AT-A1', 'RT-A1'); await makeUnknown(w, 'store-new'); return [w, 'state-unknown']; },
  };
  for (const [name, make] of Object.entries(cases)) {
    const [w1, expected] = await make();
    assert.equal(await w1.api.syncReadiness(), expected, name);
    const [w2] = await make();
    assert.equal(await w2.api.credentialsReadyForSync(), expected === 'ready', `${name}: boolean wrapper`);
  }
});

/* =============================================== credential manager (pure) =============================================== */

function managerWorld() {
  const loader = makeLoader({ __console: { log() {}, warn() {}, error() {}, info() {} } });
  const { CredentialManager, CredentialStateUnknownError } = loader.load('services/credentialManager.ts');
  const { SessionBinding } = loader.load('services/sessionBinding.ts');
  const m = { transport: [], commits: 0, failCommit: null, markers: [] };
  m.session = new SessionBinding();
  m.manager = new CredentialManager({
    kv: { getItem: async () => null, setItem: async () => undefined, deleteItem: async () => undefined },
    session: m.session,
    refresh: async (rt) => { m.transport.push(rt); return { kind: 'ok', accessToken: `AT-${m.transport.length + 1}`, refreshToken: `RT-${m.transport.length + 1}` }; },
    store: { commitRefresh: async () => { m.commits += 1; if (m.failCommit === 'unknown') throw new CredentialStateUnknownError(); }, clear: async () => ({ kind: 'ended', tombstoned: false, deleted: true }) },
    marker: { set: async (a) => { m.markers.push(a); }, clear: async () => undefined },
  });
  m.session.setAccount('acct-A');
  m.ticket = m.manager.adoptLive({ accountId: 'acct-A', accessToken: 'AT-1', refreshToken: 'RT-1' }, m.session.state());
  return m;
}

test('CM1 refresh guard: in credential-unknown, a ticket of the same session is classified "unknown-same-session" and refresh() never calls the transport', async () => {
  const m = managerWorld();
  m.failCommit = 'unknown';
  assert.equal((await m.manager.refresh(m.ticket)).kind, 'credential-unknown');
  assert.equal(m.manager.status(), 'credential-unknown'); assert.equal(m.manager.ticket(), null);
  assert.equal(m.manager.classify(m.ticket), 'unknown-same-session');
  const calls = m.transport.length;
  assert.equal((await m.manager.refresh(m.ticket)).kind, 'credential-unknown');
  assert.equal(m.transport.length, calls, 'no transport call while unknown');
  m.session.invalidate(); m.session.setAccount('acct-B');
  assert.equal(m.manager.classify(m.ticket), 'stale', 'another session stays stale (the stale-401 rule)');
});

test('CM2 reconciliation: only an EXACT access+refresh match restores "ok"; a difference never adopts the stored values; any session change in between makes the resolution a no-op', async () => {
  const m = managerWorld(); m.failCommit = 'unknown';
  await m.manager.refresh(m.ticket); // memory now holds AT-2 / RT-2
  const snap = m.manager.unknownState();
  assert.ok(snap);
  assert.equal(m.manager.compareUnknown({ accessToken: 'AT-2', refreshToken: 'RT-2' }), 'match');
  assert.equal(m.manager.compareUnknown({ accessToken: 'AT-2', refreshToken: 'RT-1' }), 'differs');
  assert.equal(m.manager.compareUnknown({ accessToken: 'AT-1', refreshToken: 'RT-1' }), 'differs');
  assert.equal(m.manager.compareUnknown({ accessToken: null, refreshToken: null }), 'differs');
  const degraded = m.manager.resolveUnknown(snap, 'degraded');
  assert.equal(m.manager.status(), 'persist-degraded'); assert.equal(degraded.accessToken, 'AT-2', 'the in-memory credentials continue; the stored ones are not adopted');
  await m.manager.refresh(degraded);
  assert.equal(m.transport[m.transport.length - 1], 'RT-2', 'persist-degraded refreshes with the in-memory refresh token');
  const g = managerWorld(); g.failCommit = 'unknown'; await g.manager.refresh(g.ticket);
  const gs = g.manager.unknownState();
  g.manager.beginSessionChange();
  assert.equal(g.manager.resolveUnknown(gs, 'match'), null); assert.equal(g.manager.status(), 'none');
  const ok = managerWorld(); ok.failCommit = 'unknown'; await ok.manager.refresh(ok.ticket);
  const t = ok.manager.resolveUnknown(ok.manager.unknownState(), 'match');
  assert.equal(t.accessToken, 'AT-2'); assert.equal(ok.manager.status(), 'restored-unverified');
});

/* =============================================== status, classifier and static guarantees =============================================== */

test('ST1 sync status: "reason" is additive; it is cleared by any later non-paused phase, defaults to sign_in_required for an auth_required without one', () => {
  const w = world();
  w.status.setSyncStatus({ phase: 'auth_required', reason: 'storage_unavailable', error: 'x' });
  assert.equal(w.last().reason, 'storage_unavailable');
  w.status.setSyncStatus({ step: 'Downloading' });
  assert.equal(w.last().reason, 'storage_unavailable', 'a patch without a phase leaves it');
  w.status.setSyncStatus({ phase: 'syncing' });
  assert.equal(w.last().reason, undefined);
  w.status.setSyncStatus({ phase: 'auth_required', error: SIGN_IN_TEXT });
  assert.equal(w.last().reason, 'sign_in_required');
});

test('ST2 classifier: only the three credential-availability codes, and never an error that carries an HTTP status', () => {
  const loader = makeLoader({ __console: {} });
  const c = loader.load('services/credentialAvailability.ts');
  assert.equal(c.credentialAvailabilityReason({ code: 'CREDENTIAL_STORAGE_UNAVAILABLE' }), 'storage_unavailable');
  assert.equal(c.credentialAvailabilityReason({ details: { code: 'CREDENTIAL_STORAGE_UNAVAILABLE' } }), 'storage_unavailable');
  assert.equal(c.credentialAvailabilityReason({ details: { code: 'CREDENTIAL_PERSISTENCE_UNKNOWN' } }), 'credential_state_unknown');
  assert.equal(c.credentialAvailabilityReason({ details: { code: 'CREDENTIAL_STATE_UNKNOWN' } }), 'credential_state_unknown');
  for (const e of [null, undefined, new Error('Network request failed'), { status: 401, details: { code: 'CREDENTIAL_STATE_UNKNOWN' } }, { status: 401, details: { code: 'CREDENTIALS_NOT_SAVED' } }, { details: { code: 'NO_SESSION' } }, { code: 'ACCOUNT_CHANGED' }, { details: { code: 'REFRESH_UNAVAILABLE' } }]) {
    assert.equal(c.credentialAvailabilityReason(e), null, JSON.stringify(e));
  }
  for (const reason of ['sign_in_required', 'credentials_not_saved', 'credential_state_unknown', 'storage_unavailable']) {
    assert.equal(typeof c.SYNC_PAUSE_TEXT[reason], 'string'); assert.doesNotMatch(c.SYNC_PAUSE_TEXT[reason], /token|Bearer/i);
  }
  assert.equal(c.SYNC_PAUSE_TEXT.sign_in_required, SIGN_IN_TEXT, 'the existing sign-in text is kept');
});

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const bodyOf = (src, sig) => { const i = src.indexOf(sig); assert.ok(i >= 0, `missing ${sig}`); let d = 0; const j = src.indexOf('{', i + sig.length - 1); for (let k = j; k < src.length; k += 1) { if (src[k] === '{') d += 1; else if (src[k] === '}') { d -= 1; if (!d) return src.slice(i, k + 1); } } throw new Error('unbalanced'); };

test('SC1 unchanged by C2 (fingerprints taken before C2): retry classifiers, hasSession, ensureSessionAccount, the refresh transport, the compare-and-set commit, retryPersist, beginSessionChange and expire', () => {
  const engine = read('services', 'syncEngine.ts'); const api = read('services', 'api.ts'); const cm = read('services', 'credentialManager.ts');
  const expected = [
    [engine, 'private isNetworkOrTransientError(error: any): boolean', '2a1805a42d199725'],
    [engine, 'private isBusinessConflict(error: any): boolean', 'b55a1ec91b60dc33'],
    [api, 'async hasSession(): Promise<boolean>', 'e59000468c33aab8'],
    [api, 'async ensureSessionAccount(): Promise<string | null>', '8a261e9bb8fbc371'], // C4.2 (A1/A2): verified profile owner only
    [api, 'private async refreshTransport(refreshToken: string): Promise<RefreshOutcome>', '675c7273fceb9d82'],
    [cm, 'applyRefreshOutcome(ticket: Ticket, outcome: RefreshOutcome): Promise<RefreshResult>', '86ec384a341b20ab'],
    [cm, 'retryPersist(): Promise<boolean>', '4aa07f8eb20db018'],
    [cm, 'beginSessionChange(): number', '59d26382f25d1bf1'],
    [cm, 'expire(ticket: Ticket): Promise<boolean>', '13a6a3781ae51e47'],
  ];
  for (const [src, sig, hash] of expected) assert.equal(sha(bodyOf(src, sig)), hash, `${sig} changed`);
});

test('SC2 pause paths and the exact-restore branch contain no credential, session or retry mutation; the codes they react to arise only before dispatch', () => {
  const engine = read('services', 'syncEngine.ts'); const api = read('services', 'api.ts');
  for (const sig of ['private pauseBeforeRun(reason: SyncPauseReason)', 'private publishPause(reason: SyncPauseReason)']) {
    const body = bodyOf(engine, sig);
    assert.doesNotMatch(body, /clearSession|deleteItemAsync|removeItem|expire|notifySessionExpired|refresh|setSessionAccount|invalidate|logout/);
    assert.match(body, sig.includes('publishPause') ? /phase: 'auth_required', reason/ : /if \(this\.gate\.isRunning\(\)\) return;\s*this\.publishPause\(reason\);/);
  }
  const restore = engine.slice(engine.indexOf('// C2-B: a credential-availability failure'), engine.indexOf('const isConflict = this.isBusinessConflict(error);'));
  assert.ok(restore.length > 0, 'exact-restore branch present');
  assert.doesNotMatch(restore, /retryCount\s*=|nextRetryAt\s*=|'failed'|'conflict'|stampOwner/);
  const request = bodyOf(api, 'async request(endpoint: string, options: ApiRequestOptions = {})');
  assert.ok(request.indexOf('this.requestTicket(') < request.indexOf('await fetch(url'), 'the ticket (the only credential read) comes before dispatch');
  for (const sig of ['private async requestTicket(allowPreAccount: boolean): Promise<Ticket | null>', 'private async reconcileUnknownCredentials(): Promise<Ticket | null>']) {
    assert.doesNotMatch(bodyOf(api, sig), /fetch\(|this\.request\(/, `${sig} never dispatches`);
  }
});

test('SC3 UI consumers: the banner shows a paused state with the status text and Retry (never the green "Synced"); the Sync Center distinguishes a storage pause from sign-in required', () => {
  const banner = read('components', 'SyncStatusBanner.tsx');
  const paused = banner.indexOf("status.phase === 'auth_required'");
  assert.ok(paused > 0 && paused < banner.indexOf('testID="sync-banner-ok"'), 'auth_required is handled before the success banner');
  assert.match(banner, /testID="sync-banner-paused"/); assert.match(banner, /status\.error/);
  const screen = read('screens', 'sync', 'SyncStatusScreen.tsx');
  assert.match(screen, /st\.reason/); assert.match(screen, /Sign-in required/);
});
