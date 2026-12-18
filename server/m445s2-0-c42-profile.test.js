/**
 * M4.4.5B-S2.0 C4.2: profile persistence and recovery. Run through scripts/run-tests.js.
 * STATIC FILE: imports no database code (fs, path, vm, node:test, assert, typescript only).
 *
 * Part 1 unit-tests services/profileStore.ts (record format, local token-owner consistency check, the serialized writer W1-W9 and the
 * ending-session deletion D1-D4, bounded waits). Part 2 EXECUTES the real AuthContext.tsx on top of the real api.ts, credentialManager.ts and
 * profileStore.ts in a vm (the C4 combined harness, copied verbatim from m445s2-0-c4-restore.test.js). Ordering is decided only by deferred
 * promises and bounded waits (no arbitrary sleeps, no unbounded waits).
 *
 * Approved decisions: D-C4.2-1..6, A1-A8, the final revised coordinator design (W1-W9, D1-D4, sessionEndSeq / stillMine / LOGIN_SUPERSEDED).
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
  w.apiModule = loader.load('services/api.ts'); // C4.2 suite: the module is exposed (creditAPI)
  w.api = w.apiModule.apiClient;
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


/* =============================================== profileStore (pure module) =============================================== */

const PS = (() => {
  const mod = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(SRC, 'services', 'profileStore.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
  vm.runInNewContext(code, { module: mod, exports: mod.exports });
  return mod.exports;
})();
const b64 = (s) => Buffer.from(s).toString('base64url');
const jwtOf = (payloadJson) => `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(payloadJson)}.sig`;
const B = { id: 'acct-B', name: 'B', email: 'B@x' };
const same = (a, b, m) => assert.equal(JSON.stringify(a), JSON.stringify(b), m);

/** An in-memory key-value store with an operation log and controllable failures / pauses. */
function memStore(init = {}) {
  const s = { map: new Map(Object.entries(init)), log: [], hooks: {} };
  s.api = {
    getItemAsync: async (k) => { s.log.push(`get:${k}`); if (s.hooks.get) { const r = await s.hooks.get(k); if (r !== undefined) return r; } return s.map.has(k) ? s.map.get(k) : null; },
    setItemAsync: async (k, v) => { s.log.push(`set:${k}`); if (s.hooks.set) await s.hooks.set(k, v); s.map.set(k, v); },
    deleteItemAsync: async (k) => { s.log.push(`del:${k}`); if (s.hooks.del) await s.hooks.del(k); s.map.delete(k); },
  };
  return s;
}

test('P-01 tokenOwner: the userId claim of a JWT-shaped token (UTF-8 payload too); decoded locally, nothing verified', () => {
  assert.equal(PS.tokenOwner(tk('AT-A1')), 'acct-A');
  assert.equal(PS.tokenOwner(jwtOf(JSON.stringify({ userId: 'u-é-ü', role: 'SALESMAN' }))), 'u-é-ü');
  assert.equal(PS.tokenOwner(jwtOf(JSON.stringify({ userId: 'x', exp: 1 }))), 'x', 'expiry is not checked (offline cold starts carry expired tokens)');
});

test('P-02 tokenOwner: null (never a throw) for anything that is not exactly three non-empty parts with a base64url JSON object carrying a non-empty string userId', () => {
  const bad = [null, undefined, 42, '', 'AT-A1', 'a.b', 'a.b.c.d', `${b64('{}')}..sig`, `.${b64('{"userId":"x"}')}.sig`, `h.${b64('{"userId":"x"}')}.`,
    `h.${b64('{"userId":"x"}')}+/.sig`, 'h.abcde.sig', `h.${Buffer.from([0xc3, 0x28]).toString('base64url')}.sig`, jwtOf('not json'), jwtOf('[1,2]'), jwtOf('null'),
    jwtOf('{}'), jwtOf('{"userId":""}'), jwtOf('{"userId":7}'), jwtOf('{"userId":null}'), jwtOf('"acct-A"')];
  for (const token of bad) assert.equal(PS.tokenOwner(token), null, String(token));
});

test('P-03 parseProfileRecord: none / malformed / legacy (unstamped) / invalid-stamp / stamped (reserved fields removed from the profile)', () => {
  same(PS.parseProfileRecord(null), { kind: 'none' });
  same(PS.parseProfileRecord('{not json'), { kind: 'malformed' });
  same(PS.parseProfileRecord('[1]'), { kind: 'malformed' });
  same(PS.parseProfileRecord(JSON.stringify(A)), { kind: 'legacy' });
  for (const r of [{ profileFormat: 1, ownerUserId: 'acct-A', ...A }, { profileFormat: 2, ownerUserId: '', ...A }, { profileFormat: 2, ownerUserId: 'acct-B', ...A }, { profileFormat: 2, ...A }, { ownerUserId: 'acct-A', ...A }]) {
    same(PS.parseProfileRecord(JSON.stringify(r)), { kind: 'invalid-stamp' }, JSON.stringify(r));
  }
  same(PS.parseProfileRecord(stamp(A)), { kind: 'stamped', ownerUserId: 'acct-A', profile: A });
});

test('P-04 stampProfile: the owner comes only from the server profile id; reserved fields sent by the server are removed first; no id -> null', () => {
  const s = PS.stampProfile({ ...A, ownerUserId: 'acct-EVIL', profileFormat: 9 });
  assert.equal(s.raw, stamp(A)); assert.equal(s.ownerUserId, 'acct-A');
  for (const p of [null, 'x', [], {}, { id: '' }, { id: 5 }]) assert.equal(PS.stampProfile(p), null, JSON.stringify(p));
});

test('P-05 verifiedProfile: only a stamped record whose owner is the owner of the given stored token', () => {
  same(PS.verifiedProfile(stamp(A), tk('AT-A1')), { ownerUserId: 'acct-A', profile: A });
  assert.equal(PS.verifiedProfile(JSON.stringify(A), tk('AT-A1')), null, 'legacy');
  assert.equal(PS.verifiedProfile(stamp(A), tk('AT-B1')), null, 'foreign owner');
  assert.equal(PS.verifiedProfile(stamp(A), 'AT-A1'), null, 'malformed token');
  assert.equal(PS.verifiedProfile(stamp(A), null), null, 'no token');
  assert.equal(PS.verifiedProfile('{bad', tk('AT-A1')), null, 'malformed record');
});

test('P-06 write W1-W9: token owner read, guard, write, read-back, token owner re-read; ok only then', async () => {
  const s = memStore({ auth_token: tk('AT-A1') });
  const c = PS.createProfileCoordinator(s.api);
  assert.equal(await c.write(A, () => true), 'ok');
  assert.equal(s.map.get('auth_user'), stamp(A));
  same(s.log, ['get:auth_token', 'set:auth_user', 'get:auth_user', 'get:auth_token']);
});

test('P-07 write W3: token unreadable / absent / malformed / of another owner -> nothing written', async () => {
  const cases = [
    ['token-unreadable', (s) => { s.hooks.get = async (k) => { if (k === 'auth_token') throw new Error('keystore'); }; }],
    ['no-token', (s) => { s.map.delete('auth_token'); }],
    ['token-malformed', (s) => { s.map.set('auth_token', 'AT-A1'); }],
    ['owner-mismatch', (s) => { s.map.set('auth_token', tk('AT-B1')); }],
  ];
  for (const [want, setup] of cases) {
    const s = memStore({ auth_token: tk('AT-A1') }); setup(s);
    assert.equal(await PS.createProfileCoordinator(s.api).write(A, () => true), want);
    assert.equal(s.log.includes('set:auth_user'), false, `${want}: nothing written`);
  }
});

test('P-08 write W4: a session guard that fails immediately before the write -> stale, nothing written', async () => {
  const s = memStore({ auth_token: tk('AT-A1') });
  assert.equal(await PS.createProfileCoordinator(s.api).write(A, () => false), 'stale');
  assert.equal(s.log.includes('set:auth_user'), false);
});

test('P-09 write W5/W6: write failure, read-back mismatch and unreadable read-back are never ok', async () => {
  const fail = memStore({ auth_token: tk('AT-A1') }); fail.hooks.set = async () => { throw new Error('keystore busy'); };
  assert.equal(await PS.createProfileCoordinator(fail.api).write(A, () => true), 'write-failed');
  const tampered = memStore({ auth_token: tk('AT-A1') }); tampered.hooks.get = async (k) => (k === 'auth_user' ? 'something else' : undefined);
  assert.equal(await PS.createProfileCoordinator(tampered.api).write(A, () => true), 'verify-failed');
  const unreadable = memStore({ auth_token: tk('AT-A1') }); unreadable.hooks.get = async (k) => { if (k === 'auth_user') throw new Error('keystore'); };
  assert.equal(await PS.createProfileCoordinator(unreadable.api).write(A, () => true), 'verify-unreadable');
});

test('P-10 write W7/W8: the token changing owner during the write, or the session guard failing after it, is never reported as success', async () => {
  const swapped = memStore({ auth_token: tk('AT-A1') }); swapped.hooks.set = async () => { swapped.map.set('auth_token', tk('AT-B1')); };
  assert.equal(await PS.createProfileCoordinator(swapped.api).write(A, () => true), 'owner-changed-after-write');
  const gone = memStore({ auth_token: tk('AT-A1') }); gone.hooks.set = async () => { gone.map.delete('auth_token'); };
  assert.equal(await PS.createProfileCoordinator(gone.api).write(A, () => true), 'owner-changed-after-write');
  const rotated = memStore({ auth_token: tk('AT-A1') }); rotated.hooks.set = async () => { rotated.map.set('auth_token', tk('AT-A2')); };
  assert.equal(await PS.createProfileCoordinator(rotated.api).write(A, () => true), 'ok', 'a refresh rotation keeps the same owner');
  let current = true;
  const late = memStore({ auth_token: tk('AT-A1') }); late.hooks.set = async () => { current = false; };
  assert.equal(await PS.createProfileCoordinator(late.api).write(A, () => current), 'stale-after-write');
});

test('P-11 the coordinator is serialized: a second operation starts only after the first has completed', async () => {
  const s = memStore({ auth_token: tk('AT-A1') });
  const gate = deferred(); let held = false;
  s.hooks.set = async (k, v) => { if (!held && v.includes('"old"')) { held = true; await gate.promise; } };
  const c = PS.createProfileCoordinator(s.api);
  const first = c.write({ ...A, name: 'old' }, () => true);
  const second = c.write({ ...A, name: 'new' }, () => true);
  const del = c.deleteForEndingSession({ endingOwner: 'acct-Z', stillEnding: () => true });
  await waitFor(() => held);
  await flush();
  same(s.log, ['get:auth_token', 'set:auth_user'], 'nothing of the queued operations ran while the first is in its write');
  gate.resolve();
  assert.equal(await first, 'ok'); assert.equal(await second, 'ok'); assert.equal(await del, 'kept-other-owner');
  assert.equal(s.map.get('auth_user'), stamp({ ...A, name: 'new' }));
});

test('P-12 repair: an identical verified record is left alone (unchanged); a different one is written through W1-W9', async () => {
  const s = memStore({ auth_token: tk('AT-A1'), auth_user: stamp(A) });
  const c = PS.createProfileCoordinator(s.api);
  assert.equal(await c.repair(A, () => true), 'unchanged');
  assert.equal(s.log.includes('set:auth_user'), false);
  assert.equal(await c.repair({ ...A, name: 'renamed' }, () => true), 'ok');
  assert.equal(s.map.get('auth_user'), stamp({ ...A, name: 'renamed' }));
  const legacy = memStore({ auth_token: tk('AT-A1'), auth_user: JSON.stringify(A) });
  assert.equal(await PS.createProfileCoordinator(legacy.api).repair(A, () => true), 'ok');
  assert.equal(legacy.map.get('auth_user'), stamp(A));
  const foreign = memStore({ auth_token: tk('AT-B1'), auth_user: JSON.stringify(A) });
  assert.equal(await PS.createProfileCoordinator(foreign.api).repair(A, () => true), 'owner-mismatch', 'the stored token must belong to the server profile');
  assert.equal(foreign.map.get('auth_user'), JSON.stringify(A));
});

test('P-13 deleteForEndingSession D1-D4: own / legacy / unreadable deleted; another owner kept; superseded never deletes; a failed delete is reported', async () => {
  const run = async (init, args, hooks = {}) => { const s = memStore(init); Object.assign(s.hooks, hooks); const r = await PS.createProfileCoordinator(s.api).deleteForEndingSession(args); return { r, s }; };
  let x = await run({ auth_user: stamp(A) }, { endingOwner: 'acct-A', stillEnding: () => true });
  assert.equal(x.r, 'deleted'); assert.equal(x.s.map.has('auth_user'), false);
  x = await run({ auth_user: stamp(B) }, { endingOwner: 'acct-A', stillEnding: () => true });
  assert.equal(x.r, 'kept-other-owner'); assert.equal(x.s.log.includes('del:auth_user'), false);
  x = await run({ auth_user: stamp(A) }, { endingOwner: 'acct-A', stillEnding: () => false });
  assert.equal(x.r, 'stale'); assert.equal(x.s.log.includes('del:auth_user'), false);
  x = await run({ auth_user: JSON.stringify(A) }, { endingOwner: 'acct-B', stillEnding: () => true });
  assert.equal(x.r, 'deleted', 'legacy records belong to nobody provable: the ending session removes them');
  x = await run({ auth_user: stamp(B) }, { endingOwner: 'acct-A', stillEnding: () => true }, { get: async (k) => { if (k === 'auth_user') throw new Error('keystore'); } });
  assert.equal(x.r, 'deleted', 'an unreadable record is still deleted (attempted)'); assert.equal(x.s.log.includes('del:auth_user'), true);
  x = await run({ auth_user: stamp(A) }, { endingOwner: 'acct-A', stillEnding: () => true }, { del: async () => { throw new Error('keystore'); } });
  assert.equal(x.r, 'delete-failed');
  x = await run({ auth_user: stamp(B) }, { endingOwner: null, stillEnding: () => true });
  assert.equal(x.r, 'kept-owner-unknown', 'C4.2-F1: an unknown ending owner never removes a stamped profile'); assert.equal(x.s.map.get('auth_user'), stamp(B));
});

test('P-14 bounded waits: a caller stops waiting after limitMs (timeout, never ok) while the queued operation still runs later under its own checks', async () => {
  const pending = []; const timers = { setTimeout: (fn) => { pending.push(fn); return pending.length; }, clearTimeout() {} };
  const s = memStore({ auth_token: tk('AT-A1') });
  const gate = deferred(); let held = false;
  s.hooks.set = async () => { if (!held) { held = true; await gate.promise; } };
  const c = PS.createProfileCoordinator(s.api, timers);
  let current = true;
  const first = c.write(A, () => true, 5000);
  const second = c.write({ ...A, name: 'second' }, () => current, 5000);
  await waitFor(() => held);
  pending[0](); pending[1]();
  assert.equal(await first, 'timeout'); assert.equal(await second, 'timeout');
  current = false; // the second operation's session ends before its turn
  gate.resolve(); await flush(30);
  assert.equal(s.log.filter((op) => op === 'set:auth_user').length, 1, 'the late second operation obeyed its guard: nothing written');
  assert.equal(s.map.get('auth_user'), stamp(A), 'the first (timed-out) write still completed');
});

/* =============================================== sign-in =============================================== */

test('P-15 login: a profile that cannot be saved does not undo the sign-in: signed in, tokens kept, profilePersistenceUnavailable (not credentialStorageUnavailable)', async () => {
  const w = world({});
  await w.start();
  w.hooks.onSet = async (k) => { if (k === 'auth_user') throw new Error('keystore busy'); };
  await w.render().login('b@x', 'pw');
  const v = w.render();
  assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B');
  assert.equal(v.profilePersistenceUnavailable, true); assert.equal(v.credentialStorageUnavailable, false);
  assert.equal(w.tokens.get('auth_token'), tk('AT-B1')); assert.equal(w.tokens.has('auth_user'), false);
});

test('P-16 login: a stored token whose owner differs from the server profile -> no profile written, degraded, still signed in', async () => {
  const w = world({});
  await w.start();
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/login') ? w.ok({ token: tk('AT-X1'), refreshToken: tk('RT-X1'), user: B }) : null);
  await w.render().login('b@x', 'pw');
  const v = w.render();
  assert.equal(v.user.id, 'acct-B'); assert.equal(v.profilePersistenceUnavailable, true);
  assert.equal(w.storeLog.some(([op, k]) => op === 'set' && k === 'auth_user'), false);
});

test('P-17 login stores the stamped server profile and clears restoreUnavailable and credentialStorageUnavailable', async () => {
  const w = world({ tokens: storedA() });
  w.hooks.onRead = async (k) => { throw storageError('read', k); };
  let v = await w.start();
  v = w.render(); assert.equal(v.credentialStorageUnavailable, true); assert.equal(v.restoreUnavailable, true);
  w.hooks.onRead = null;
  await v.login('b@x', 'pw');
  v = w.render();
  assert.equal(v.credentialStorageUnavailable, false); assert.equal(v.restoreUnavailable, false); assert.equal(v.profilePersistenceUnavailable, false);
  assert.equal(w.tokens.get('auth_user'), stamp(B));
});

test('P-18 a logout requested while the sign-in writes its profile voids the sign-in: LOGIN_SUPERSEDED, no user, no binding, no profile, no activation, no sync', async () => {
  const w = world({ fakeTimers: true });
  await w.start();
  const gate = deferred(); let held = false;
  w.hooks.onSet = async (k, v) => { if (k === 'auth_user' && String(v).includes('"acct-B"') && !held) { held = true; await gate.promise; } };
  const loginB = w.render().login('b@x', 'pw').then(() => 'resolved', (e) => e);
  await waitFor(() => held);
  const out = w.render().logout();
  await waitFor(() => w.calls('/api/auth/logout').length === 1);
  gate.resolve();
  await out; const outcome = await loginB; await flush();
  const v = w.render();
  assert.equal(outcome && outcome.code, 'LOGIN_SUPERSEDED');
  assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null);
  for (const k of ['auth_token', 'refresh_token', 'auth_user']) assert.equal(w.tokens.has(k), false, `${k} absent`);
  assert.equal(w.asyncMem.has(ACTIVE), false, 'the account was not activated'); assert.equal(w.syncs || 0, 0, 'no background sync');
});

test('P-19 a logout that ran while the sign-in request was in flight stood down; the sign-in completes the requested sign-out itself: LOGIN_SUPERSEDED, nothing restorable', async () => {
  const w = world({ fakeTimers: true });
  await w.start();
  const gate = deferred();
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/auth/login')) { await gate.promise; } return null; };
  const loginB = w.render().login('b@x', 'pw').then(() => 'resolved', (e) => e);
  await waitFor(() => w.calls('/api/auth/login').length === 1);
  await w.render().logout(); // nothing to clean yet
  gate.resolve();
  const outcome = await loginB; await flush();
  const v = w.render();
  assert.equal(outcome && outcome.code, 'LOGIN_SUPERSEDED');
  assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null);
  for (const k of ['auth_token', 'refresh_token', 'auth_user']) assert.equal(w.tokens.has(k), false, `${k} absent: the ended sign-in cannot be restored`);
  assert.equal(w.syncs || 0, 0);
});

/* =============================================== restore: adoption and repair =============================================== */

test('P-20 control: offline cold start with a stamped profile whose owner is the stored token owner -> continues offline as that account', async () => {
  const w = world({ tokens: storedA() });
  meHook(w, async () => { throw new Error('Network request failed'); });
  await w.start();
  const v = w.render();
  assert.equal(v.user && v.user.id, 'acct-A'); assert.equal(w.api.getSessionAccountId(), 'acct-A'); assert.equal(v.restoreUnavailable, false);
});

test('P-21 offline cold start with a LEGACY (unstamped) profile: never adopted; retry state; credentials and profile kept', async () => {
  const w = world({ tokens: storedA(JSON.stringify(A)) });
  meHook(w, async () => { throw new Error('Network request failed'); });
  await w.start();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null); assert.equal(v.restoreUnavailable, true);
  assert.deepEqual(w.dels(), []); assert.equal(w.tokens.get('auth_user'), JSON.stringify(A));
});

test('P-22 offline cold start with A\'s stamped profile beside B\'s token: no A user, no A binding, nothing deleted', async () => {
  const w = world({ tokens: { auth_token: tk('AT-B1'), refresh_token: tk('RT-B1'), auth_user: stamp(A) } });
  meHook(w, async () => { throw new Error('Network request failed'); });
  await w.start();
  const v = w.render();
  assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null); assert.equal(v.restoreUnavailable, true);
  assert.deepEqual(w.dels(), []);
});

test('P-23 restore success repairs a legacy profile from the fresh server answer (stamped, verified)', async () => {
  const w = world({ tokens: storedA(JSON.stringify(A)) });
  meHook(w, async () => w.ok({ user: A }));
  await w.start(); await flush();
  const v = w.render();
  assert.equal(v.user.id, 'acct-A'); assert.equal(w.tokens.get('auth_user'), stamp(A)); assert.equal(v.profilePersistenceUnavailable, false);
});

test('P-24 restore success with an identical verified record writes nothing', async () => {
  const w = world({ tokens: storedA() });
  meHook(w, async () => w.ok({ user: A }));
  await w.start(); await flush();
  assert.equal(w.storeLog.some(([op, k]) => op === 'set' && k === 'auth_user'), false);
  assert.equal(w.render().profilePersistenceUnavailable, false);
});

test('P-25 a failed repair keeps the online session and reports profilePersistenceUnavailable', async () => {
  const w = world({ tokens: storedA(JSON.stringify(A)) });
  meHook(w, async () => w.ok({ user: A }));
  w.hooks.onSet = async (k) => { if (k === 'auth_user') throw new Error('keystore busy'); };
  await w.start(); await flush();
  const v = w.render();
  assert.equal(v.user.id, 'acct-A'); assert.equal(v.profilePersistenceUnavailable, true); assert.equal(v.credentialStorageUnavailable, false);
});

test('P-26 a repair still writing when B signs in: never reported ok, B\'s record wins, B unaffected', async () => {
  const w = world({ tokens: storedA(JSON.stringify(A)) });
  meHook(w, async () => w.ok({ user: A }));
  const gate = deferred(); let held = false;
  w.hooks.onSet = async (k, v) => { if (k === 'auth_user' && String(v).includes('"acct-A"') && !held) { held = true; await gate.promise; } };
  await w.start();
  await waitFor(() => held);
  w.hooks.response = null;
  const loginB = w.render().login('b@x', 'pw');
  await waitFor(() => w.tokens.get('auth_token') === tk('AT-B1'));
  gate.resolve();
  await loginB; await flush();
  const v = w.render();
  assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B');
  assert.equal(w.tokens.get('auth_user'), stamp(B)); assert.equal(v.profilePersistenceUnavailable, false);
});

test('P-27 a repair still writing when logout starts: the logout\'s profile removal runs after it; nothing survives; the logout completes', async () => {
  const w = world({ tokens: storedA(JSON.stringify(A)), fakeTimers: true });
  meHook(w, async () => w.ok({ user: A }));
  const gate = deferred(); let held = false;
  w.hooks.onSet = async (k, v) => { if (k === 'auth_user' && String(v).includes('"acct-A"') && !held) { held = true; await gate.promise; } };
  await w.start();
  await waitFor(() => held);
  const out = w.render().logout();
  await waitFor(() => w.calls('/api/auth/logout').length === 1);
  gate.resolve(); await out; await flush();
  const v = w.render();
  assert.equal(v.user, null); for (const k of ['auth_token', 'refresh_token', 'auth_user']) assert.equal(w.tokens.has(k), false, k);
  assert.equal(v.lastSignOut.credentialsCleared, true);
});

/* =============================================== deletion =============================================== */

test('P-28 rejected restore (CREDENTIALS_NOT_SAVED): the rejected tokens are removed, but a stamped profile of ANOTHER owner is kept', async () => {
  const w = world({ tokens: { ...storedA(), auth_user: stamp(B) }, async: { [MARKER]: staleMarker('acct-A', tk('RT-A1')) } });
  await w.start();
  const v = w.render();
  assert.equal(v.sessionExpired, true);
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.tokens.has('refresh_token'), false);
  assert.equal(w.tokens.get('auth_user'), stamp(B), 'kept-other-owner');
});

test('P-29 genuine rejected session whose own token deletion FAILS: the rejected session\'s profile is still removed (no readable-token liveness rule)', async () => {
  const w = world({ tokens: storedA(), async: { [MARKER]: staleMarker('acct-A', tk('RT-A1')) } });
  w.hooks.onDelete = async (k) => { if (k === 'auth_token') throw new Error('keystore busy'); };
  await w.start();
  assert.deepEqual(w.dels(), ['auth_token', 'refresh_token', 'auth_user']);
  assert.equal(w.tokens.get('auth_token'), tk('AT-A1'), 'the failed removal is real'); assert.equal(w.tokens.has('auth_user'), false);
});

test('P-30 session-expired handler: removes the ended session\'s profile; keeps a stamped profile of another owner', async () => {
  for (const foreign of [false, true]) {
    const w = world({ tokens: storedA() });
    meHook(w, async () => w.ok({ user: A }));
    await w.start(); await flush();
    if (foreign) w.tokens.set('auth_user', stamp(B));
    w.hooks.response = async (call) => (call.url.startsWith('/api/auth/refresh-token') || !call.url.startsWith('/api/auth/') ? w.unauthorized() : null);
    await w.api.request('/mobile/customers').catch(() => undefined); await flush();
    const v = w.render();
    assert.equal(w.expired, 1, `foreign=${foreign}: session expired`); assert.equal(v.user, null);
    if (foreign) assert.equal(w.tokens.get('auth_user'), stamp(B)); else assert.equal(w.tokens.has('auth_user'), false);
  }
});

test('P-31 logout with unreadable and undeletable credentials: the profile removal is attempted and reported as not cleared', async () => {
  const w = world({ tokens: storedA(), fakeTimers: true });
  meHook(w, async () => w.ok({ user: A }));
  await w.start(); await flush();
  w.hooks.onRead = async (k) => { throw storageError('read', k); };
  w.hooks.onDelete = async (k) => { throw storageError('delete', k); };
  await w.render().logout(); await flush();
  const v = w.render();
  assert.ok(w.dels().includes('auth_user'), 'attempted'); assert.ok(v.lastSignOut.notCleared.includes('auth_user'), 'reported');
  assert.equal(v.user, null);
});

/* =============================================== API client identity paths =============================================== */

test('P-32 ensureSessionAccount binds only a verified owner: legacy and foreign profiles leave the account unknown; read errors still propagate', async () => {
  let w = world({ tokens: storedA(JSON.stringify(A)) });
  assert.equal(await w.api.ensureSessionAccount(), null); assert.equal(w.api.getSessionAccountId(), null);
  w = world({ tokens: { auth_token: tk('AT-B1'), refresh_token: tk('RT-B1'), auth_user: stamp(A) } });
  assert.equal(await w.api.ensureSessionAccount(), null, 'A\'s profile beside B\'s token never binds A');
  w = world({ tokens: storedA() });
  assert.equal(await w.api.ensureSessionAccount(), 'acct-A'); assert.equal(w.api.getSessionAccountId(), 'acct-A');
  w = world({ tokens: storedA() });
  w.hooks.onRead = async (k) => { if (k === 'auth_user') throw storageError('read', k); };
  await assert.rejects(w.api.ensureSessionAccount(), (e) => e.code === 'CREDENTIAL_STORAGE_UNAVAILABLE');
});

test('P-33 the offline statement cache is keyed by the account bound to the session, never by the cached profile', async () => {
  const w = world({ tokens: { ...storedA(), auth_user: stamp(B) } });
  w.api.setSessionAccount('acct-A');
  w.hooks.response = async (call) => (call.url.includes('/mobile/customers/c1/statement') ? w.ok({ asOf: 't', lines: [] }) : null);
  await w.apiModule.creditAPI.getStatement('c1');
  const keys = [...w.asyncMem.keys()].filter((k) => k.startsWith('customerStatement:v2:'));
  assert.deepEqual(keys, ['customerStatement:v2:acct-A:c1']);
});

/* =============================================== static guarantees =============================================== */

test('P-34 static: in live code only profileStore writes or deletes auth_user; the dormant record code stays unreachable', () => {
  const auth = read('contexts', 'AuthContext.tsx'); const api = read('services', 'api.ts');
  assert.doesNotMatch(auth, /setItemAsync\(\s*(AUTH_USER_KEY|'auth_user')/); assert.doesNotMatch(auth, /deleteItemAsync\(\s*(AUTH_USER_KEY|'auth_user')/);
  assert.doesNotMatch(api, /(setItemAsync|deleteItemAsync)\(\s*'auth_user'/);
  assert.match(auth, /profiles\.write\(/); assert.match(auth, /profiles\.repair\(/); assert.equal((auth.match(/profiles\.deleteForEndingSession\(/g) || []).length, 3);
  assert.match(api, /store: \{ commitRefresh: /, 'the live client supplies its own store, so the manager\'s legacy mirror and clearStorage paths never run');
  assert.doesNotMatch(api, /commitLogin\(|credentials\.load\(/);
  for (const f of ['contexts/AuthContext.tsx', 'services/api.ts', 'services/syncEngine.ts']) assert.doesNotMatch(read(...f.split('/')), /authFlow/, `${f} does not import authFlow`);
});

test('P-35 static: identity paths never parse the cached profile themselves (only profileStore does)', () => {
  const auth = read('contexts', 'AuthContext.tsx'); const api = read('services', 'api.ts');
  assert.doesNotMatch(auth, /JSON\.parse\(/);
  const ensure = api.slice(api.indexOf('async ensureSessionAccount('), api.indexOf('async ensureSessionAccount(') + 900);
  assert.doesNotMatch(ensure, /JSON\.parse/); assert.match(ensure, /verifiedProfile\(raw, token\)/);
  const statement = api.slice(api.indexOf('getStatement: async'), api.indexOf('getLedger:'));
  assert.doesNotMatch(statement, /auth_user|JSON\.parse/); assert.match(statement, /apiClient\.getSessionAccountId\(\)/);
});

test('P-36 a restore repair whose session already ended (B\'s sign-in invalidated it) is refused by its session guard although A\'s token is still stored; B then completes with its own profile', async () => {
  // N16 window: the W7 token-owner check cannot help here (the stored token is still A's) and the queue cannot either (B's profile write is not
  // queued yet). Only the repair's session guard (W4/W8) stops a write for the ended session.
  const w = world({ tokens: storedA(JSON.stringify(A)) });
  const gateMe = deferred(); const gateRead = deferred(); const gateBToken = deferred();
  let armRead = false; let readHeld = false; let bTokenHeld = false;
  meHook(w, async () => { await gateMe.promise; return w.ok({ user: A }); });
  w.hooks.onRead = async (k) => { if (armRead && k === 'auth_token') { armRead = false; readHeld = true; await gateRead.promise; } };
  w.hooks.onSet = async (k, v) => { if (k === 'auth_token' && v === tk('AT-B1') && !bTokenHeld) { bTokenHeld = true; await gateBToken.promise; } };
  const reach = async (cond, what) => { try { await waitFor(cond); } catch { assert.fail(`expected step never happened: ${what}`); } };
  await w.start();
  await reach(() => w.calls('/api/auth/me').length === 1, 'the restore\'s identity request');
  armRead = true; // the next access-token read after the identity answer is the repair's W3
  gateMe.resolve();
  await reach(() => readHeld, 'the repair\'s W3 token read');
  assert.equal(w.render().user.id, 'acct-A', 'the restore applied before B signs in');
  const loginB = w.render().login('b@x', 'pw');
  await reach(() => bTokenHeld, 'B\'s access-token write (after api.login invalidated the session)');
  const mark = w.storeLog.length; // B's sign-in has begun and invalidated A's session; A's token is still the stored one
  assert.equal(w.tokens.get('auth_token'), tk('AT-A1'), 'the stored token is still A\'s');
  gateRead.resolve(); await flush(30); // the repair continues: W3 sees A's token (owner A) -> W4 must refuse
  assert.deepEqual(w.storeLog.slice(mark).filter(([op, k]) => op === 'set' && k === 'auth_user').map(([, , v]) => v), [], 'no profile write for the ended session (the session guard refused the repair)');
  assert.equal(w.tokens.get('auth_user'), JSON.stringify(A), 'the stored profile is untouched at this point');
  gateBToken.resolve(); await loginB; await flush();
  const v = w.render();
  assert.equal(v.user.id, 'acct-B'); assert.equal(w.api.getSessionAccountId(), 'acct-B');
  assert.equal(w.tokens.get('auth_user'), stamp(B), 'B completes with its own correctly stamped profile');
  assert.equal(v.profilePersistenceUnavailable, false);
  assert.equal(w.storeLog.filter(([op, k, val]) => op === 'set' && k === 'auth_user' && String(val).includes('"acct-A"')).length, 0, 'the repair never wrote A\'s profile at all');
});

/* =============================================== C4.2-F1: a rejected session never deletes another account's profile =============================================== */

/** Cold start of the stored sign-in `tokens` beside a stamped profile of account A; the server refuses the identity request AND the refresh. */
async function refusedColdStart(tokens) {
  const w = world({ tokens: { ...tokens, auth_user: stamp(A) } });
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/refresh-token') || call.url.startsWith('/api/auth/me') ? w.unauthorized() : null);
  await w.start(); await flush();
  return w;
}
const profileChanges = (w) => w.storeLog.filter(([op, k]) => k === 'auth_user' && op !== 'get').map(([op]) => op);

test('P-37 cold start, B\'s tokens beside A\'s stamped profile, refresh refused, nothing bound: A\'s profile stays byte-identical and is not adopted; B\'s tokens are removed', async () => {
  const w = await refusedColdStart({ auth_token: tk('AT-B1'), refresh_token: tk('RT-B1') });
  let v = w.render();
  assert.equal(w.expired, 1, 'a genuine rejection ended the session'); assert.equal(v.sessionExpired, true);
  assert.equal(w.tokens.get('auth_user'), stamp(A), 'A\'s profile is byte-identical'); assert.deepEqual(profileChanges(w), [], 'no write or deletion of the profile was even attempted');
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.tokens.has('refresh_token'), false);
  assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null);
  await v.retryRestore(); await flush();
  v = w.render();
  assert.equal(v.user, null, 'the preserved profile is never adopted'); assert.equal(w.api.getSessionAccountId(), null); assert.equal(w.tokens.get('auth_user'), stamp(A));
});

test('P-38 as P-37, but the rejected token names no readable owner: the ending owner is unknown, so the stamped profile is kept', async () => {
  const w = await refusedColdStart({ auth_token: 'opaque-token', refresh_token: 'opaque-refresh' });
  const v = w.render();
  assert.equal(w.expired, 1); assert.equal(v.sessionExpired, true);
  assert.equal(w.tokens.get('auth_user'), stamp(A), 'kept-owner-unknown'); assert.deepEqual(profileChanges(w), []);
  assert.equal(w.tokens.has('auth_token'), false); assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null);
});

test('P-39 deletion ownership table: a stamped profile is removed only by its exact known owner; unknown ownership keeps a stamped or unreadable record; legacy and malformed records keep their policy', async () => {
  const unreadable = { get: async (k) => { if (k === 'auth_user') throw new Error('keystore'); } };
  const cases = [
    // record, ending owner, hooks, expected result
    [stamp(A), 'acct-A', {}, 'deleted'], [stamp(A), 'acct-B', {}, 'kept-other-owner'], [stamp(A), null, {}, 'kept-owner-unknown'], [stamp(A), '', {}, 'kept-owner-unknown'],
    [stamp(A), null, unreadable, 'kept-owner-unknown'], [stamp(A), 'acct-A', unreadable, 'deleted'],
    [JSON.stringify(A), null, {}, 'deleted'], [JSON.stringify(A), 'acct-B', {}, 'deleted'], ['{bad', null, {}, 'deleted'], ['{bad', 'acct-B', {}, 'deleted'],
    [JSON.stringify({ profileFormat: 2, ownerUserId: 'acct-B', ...A }), null, {}, 'deleted'], [undefined, null, {}, 'deleted'],
  ];
  for (const [record, endingOwner, hooks, want] of cases) {
    const s = memStore(record === undefined ? {} : { auth_user: record }); Object.assign(s.hooks, hooks);
    const label = `${record} / owner ${endingOwner} / ${hooks.get ? 'unreadable' : 'readable'}`;
    assert.equal(await PS.createProfileCoordinator(s.api).deleteForEndingSession({ endingOwner, stillEnding: () => true }), want, label);
    assert.equal(s.map.has('auth_user'), record !== undefined && want !== 'deleted', label);
    assert.equal(s.log.includes('del:auth_user'), want === 'deleted', label);
  }
});

test('P-40 the owner recorded for an OLDER session never authorises a deletion: B\'s session is rejected before it was bound, A\'s recorded ownership is not used', async () => {
  const w = world({ tokens: storedA() });
  meHook(w, async () => w.ok({ user: A }));
  await w.start(); await flush();
  assert.equal(w.render().user.id, 'acct-A', 'A\'s ownership was recorded for A\'s session');
  w.hooks.response = null;
  await w.api.login('b@x', 'pw'); // a DIRECT API sign-in: a newer session whose owner AuthContext has not recorded
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/refresh-token') || call.url.startsWith('/api/auth/me') ? w.unauthorized() : null);
  await w.api.getCurrentUser().catch(() => undefined); await flush();
  assert.equal(w.expired, 1, 'B\'s session was rejected');
  assert.equal(w.tokens.get('auth_user'), stamp(A), 'A\'s profile was not removed on B\'s rejection'); assert.deepEqual(profileChanges(w), []);
  assert.equal(w.render().user, null); assert.equal(w.api.getSessionAccountId(), null);
});

test('P-41 logout reports honestly: an unknown owner keeps the profile and a superseded (stale) removal is not claimed; neither counts as cleared', async () => {
  // (a) the token could not be read at start-up, so the owner of the session is unknown
  {
    const w = world({ tokens: storedA(), fakeTimers: true });
    let failed = false;
    w.hooks.onRead = async (k) => { if (k === 'auth_token' && !failed) { failed = true; throw storageError('read', k); } };
    await w.start();
    await w.render().logout(); await flush();
    let v = w.render();
    assert.equal(w.tokens.get('auth_user'), stamp(A), '(a) kept'); assert.deepEqual(profileChanges(w), []);
    assert.equal(w.tokens.has('auth_token'), false); assert.equal(w.tokens.has('refresh_token'), false);
    assert.deepEqual([...v.lastSignOut.notCleared], ['auth_user'], '(a) reported'); assert.equal(v.lastSignOut.credentialsCleared, false);
    await v.retryRestore(); await flush(); v = w.render();
    assert.equal(v.user, null, '(a) never adopted'); assert.equal(w.api.getSessionAccountId(), null);
  }
  // (b) a newer session starts while the logout's profile removal is between its record read and its guard
  {
    const w = world({ tokens: storedA(), fakeTimers: true });
    meHook(w, async () => w.ok({ user: A }));
    await w.start(); await flush();
    const gate = deferred(); let held = false;
    w.hooks.onRead = async (k) => { if (k === 'auth_user' && !held) { held = true; await gate.promise; } };
    w.hooks.response = null;
    const out = w.render().logout();
    await waitFor(() => held);
    const bLogin = w.api.login('b@x', 'pw'); // a DIRECT API sign-in (AuthContext.login would wait for the logout)
    await waitFor(() => w.calls('/api/auth/login').length === 1); await flush(30);
    gate.resolve(); await out; await bLogin; await flush();
    const v = w.render();
    assert.deepEqual(profileChanges(w), [], '(b) the superseded logout removed nothing');
    assert.ok([...v.lastSignOut.notCleared].includes('auth_user'), '(b) stale is not claimed as cleared'); assert.equal(v.lastSignOut.credentialsCleared, false);
    assert.equal(w.tokens.get('auth_token'), tk('AT-B1'), '(b) B\'s session is untouched');
  }
});

test('P-42 B signs in while the expired session\'s profile removal is in progress: the removal stands down and B\'s own profile is stored', async () => {
  const w = world({ tokens: storedA() });
  meHook(w, async () => w.ok({ user: A }));
  await w.start(); await flush();
  const gate = deferred(); let held = false;
  w.hooks.onRead = async (k) => { if (k === 'auth_user' && !held) { held = true; await gate.promise; } };
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/refresh-token') || !call.url.startsWith('/api/auth/') ? w.unauthorized() : null);
  await w.api.request('/mobile/customers').catch(() => undefined);
  await waitFor(() => held);
  assert.equal(w.expired, 1);
  w.hooks.response = null;
  const loginB = w.render().login('b@x', 'pw');
  await waitFor(() => w.tokens.get('auth_token') === tk('AT-B1'));
  gate.resolve(); await loginB; await flush();
  const v = w.render();
  assert.deepEqual(profileChanges(w), ['set'], 'only B\'s write; the superseded removal deleted nothing');
  assert.equal(w.tokens.get('auth_user'), stamp(B)); assert.equal(v.user.id, 'acct-B'); assert.equal(v.sessionExpired, false);
});

test('P-43 the preserved profile serves its rightful owner only: unusable after B\'s rejection, usable offline once A\'s own token is stored again', async () => {
  const w = await refusedColdStart({ auth_token: tk('AT-B1'), refresh_token: tk('RT-B1') });
  const preserved = w.tokens.get('auth_user');
  for (const [tokens, want] of [[{ auth_token: tk('AT-B1'), refresh_token: tk('RT-B1') }, null], [{ auth_token: tk('AT-A1'), refresh_token: tk('RT-A1') }, 'acct-A']]) {
    const next = world({ tokens: { ...tokens, auth_user: preserved } });
    meHook(next, async () => { throw new Error('Network request failed'); });
    await next.start();
    const v = next.render();
    assert.equal(v.user ? v.user.id : null, want); assert.equal(next.api.getSessionAccountId(), want); assert.deepEqual(next.dels(), []);
  }
});

test('P-44 a retry that reads a stored token naming A while the session being rejected is B\'s: the conflicting ownership is unknown and A\'s stamped profile is kept', async () => {
  const reach = async (cond, what) => { try { await waitFor(cond); } catch { assert.fail(`expected step never happened: ${what}`); } };
  const w = world({ tokens: { auth_token: tk('AT-B1'), refresh_token: tk('RT-B1'), auth_user: stamp(A) } });
  meHook(w, async () => { throw new Error('Network request failed'); });
  await w.start(); await flush(); // B's ticket is now the in-memory session; A's profile was not adopted beside B's token
  let v = w.render();
  assert.equal(w.calls('/api/auth/me').length, 1); assert.equal(w.calls('/api/auth/me')[0].auth, `Bearer ${tk('AT-B1')}`);
  assert.equal(v.user, null); assert.equal(v.restoreUnavailable, true);
  const s0 = w.api.getSessionState();
  w.tokens.set('auth_token', tk('AT-A1')); // the stored token now names A, without any session change
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/refresh-token') || call.url.startsWith('/api/auth/me') ? w.unauthorized() : null);
  const readsBefore = w.storeLog.filter(([op, k]) => op === 'get' && k === 'auth_token').length;
  await v.retryRestore(); await flush();
  await reach(() => w.expired === 1, 'the rejection ended the session');
  // not vacuous: the retry really read the conflicting stored token, and the session that was rejected is B's, unchanged since the cold start
  assert.ok(w.storeLog.filter(([op, k]) => op === 'get' && k === 'auth_token').length > readsBefore, 'the retry read the stored token');
  assert.equal(w.calls('/api/auth/me').length, 2); assert.equal(w.calls('/api/auth/me')[1].auth, `Bearer ${tk('AT-B1')}`, 'B\'s ticket was rejected');
  assert.deepEqual(w.refreshBodies, [tk('RT-B1')], 'B\'s refresh token was refused');
  assert.equal(s0.accountId, null); assert.ok(w.api.getSessionState().epoch > s0.epoch, 'that session ended');
  v = w.render();
  assert.equal(w.tokens.get('auth_user'), stamp(A), 'A\'s profile is byte-identical'); assert.deepEqual(profileChanges(w), [], 'no write or deletion was attempted');
  assert.equal(v.user, null, 'not adopted'); assert.equal(w.api.getSessionAccountId(), null, 'nothing bound'); assert.equal(v.sessionExpired, true);
});

test('P-45 B\'s sign-in overlapped by C\'s: C\'s session, refused before B is bound, is never attributed to B, so B\'s stamped profile is kept', async () => {
  const reach = async (cond, what) => { try { await waitFor(cond); } catch { assert.fail(`expected step never happened: ${what}`); } };
  const w = world({ tokens: { auth_user: stamp(B) } });
  const gateToken = deferred(); const gateActivate = deferred(); let tokenHeld = false; let activateHeld = false;
  w.hooks.onSet = async (k, v) => { if (k === 'auth_token' && v === tk('AT-B1') && !tokenHeld) { tokenHeld = true; await gateToken.promise; } };
  w.hooks.asyncGet = async (k) => { if (k === ACTIVE && !activateHeld) { activateHeld = true; await gateActivate.promise; } return undefined; };
  await w.start();
  const e0 = w.api.getSessionState().epoch;
  const loginB = w.render().login('b@x', 'pw').then(() => 'resolved', (e) => e);
  await reach(() => tokenHeld, 'B\'s access-token write (B\'s session was created)');
  assert.equal(w.api.getSessionState().epoch, e0 + 2, 'one sign-in advances the epoch by exactly two');
  const loginC = w.api.login('c@x', 'pw'); // a DIRECT API sign-in that overlaps B's
  await reach(() => w.api.getSessionState().epoch === e0 + 4, 'C\'s sign-in replaced B\'s session');
  gateToken.resolve(); await loginC;
  await reach(() => activateHeld, 'B\'s sign-in reached its account activation (B is not bound yet)');
  assert.equal(w.tokens.get('auth_token'), tk('AT-C1'), 'the current session is C\'s'); assert.equal(w.api.getSessionAccountId(), null); assert.equal(w.tokens.get('auth_user'), stamp(B));
  w.hooks.response = async (call) => (call.url.startsWith('/api/auth/refresh-token') || call.url.startsWith('/api/auth/me') ? w.unauthorized() : null);
  await w.api.getCurrentUser().catch(() => undefined); await flush();
  assert.equal(w.expired, 1, 'C\'s session was rejected'); assert.equal(w.calls('/api/auth/me').pop().auth, `Bearer ${tk('AT-C1')}`, 'it really was C\'s session');
  assert.deepEqual(w.refreshBodies, [tk('RT-C1')]);
  assert.equal(profileChanges(w).includes('del'), false, 'no deletion was attempted'); assert.equal(w.tokens.get('auth_user'), stamp(B), 'B\'s profile is byte-identical');
  gateActivate.resolve(); const outcome = await loginB; await flush();
  const v = w.render();
  assert.equal(outcome && outcome.code, 'LOGIN_SUPERSEDED', 'the overlapped sign-in does not complete on an ended session');
  assert.equal(v.user, null); assert.equal(w.api.getSessionAccountId(), null); assert.equal(w.tokens.get('auth_user'), stamp(B));
});

/** P-46's schedule and checks, shared by P-46 (the accepted implementation) and P-50 (sensitivity: the same checks run against an in-memory
 * copy of AuthContext.tsx without the login-queue wait). Returns every problem found and the full record; P-46 requires that there are none. */
async function p46Run(makeWorld) {
  // History. Before the F-A fix this schedule reproduced F-C42-3 (2026-12-09, runner run mxfi3wsu, evidence in backups\c42-p46-20261209):
  // interleaving X (the original race). C's sign-in ran inside B's window, after B stored its tokens and before B resumed, up to C's account
  // activation; B then bound and published acct-B and started a sync with C's tokens, profile and active account stored, and C ended
  // LOGIN_SUPERSEDED (10 invariant violations). Fixed behaviour (F-A, AuthContext login queue): interleaving Q. C does not even send its sign-in
  // request until B's whole session transition (binding, published user, sync) has completed; C then completes and is the final session.
  // Controlled schedule (deferred promises only, no timing), unchanged from the failing-first run: B's server answer is held; C's sign-in starts
  // while B is pending; B's answer is released and B is held at its token read-back (after its tokens are stored, outside the credential lock);
  // C's answer is released; C is held at its account activation whenever it gets there; then B is released, then C.
  // Every sync start is recorded at the moment it happens (the counting syncEngine mock writes w.syncs; this test observes those writes).
  const reach = async (cond, what) => { try { await waitFor(cond); } catch { assert.fail(`expected step never happened: ${what}`); } };
  const turns = async (cond) => { for (let i = 0; i < 200 && !cond(); i += 1) await flush(1); }; // bounded; never fails by itself
  const within = (p, what) => { let t; return Promise.race([p, new Promise((r) => { t = setTimeout(() => r(`NOT SETTLED within 5 s: ${what}`), 5000); })]).finally(() => clearTimeout(t)); };
  const outcome = (p) => p.then(() => 'resolved', (e) => (e && e.code) || String(e && e.message));
  const label = (t) => (typeof t === 'string' && t.includes('.sig-') ? t.split('.sig-')[1] : (t === undefined ? null : t));
  const snapOf = (w, step) => {
    const p = PS.parseProfileRecord(w.tokens.has('auth_user') ? w.tokens.get('auth_user') : null); const v = w.render();
    return { step, epoch: w.api.getSessionState().epoch, bound: w.api.getSessionAccountId(), accessToken: label(w.tokens.get('auth_token')), accessOwner: PS.tokenOwner(w.tokens.get('auth_token')),
      refreshToken: label(w.tokens.get('refresh_token')), refreshOwner: PS.tokenOwner(w.tokens.get('refresh_token')), profileOwner: p.kind === 'stamped' ? p.ownerUserId : p.kind,
      active: w.asyncMem.has(ACTIVE) ? w.asyncMem.get(ACTIVE) : null, user: v.user ? v.user.id : null, syncs: w.syncs || 0, loginRequests: w.calls('/api/auth/login').length };
  };
  const watchSyncs = (w) => { const starts = []; let n = 0; Object.defineProperty(w, 'syncs', { configurable: true, get: () => n, set: (value) => { n = value; starts.push(snapOf(w, `sync start ${value}`)); } }); return starts; };
  const problems = []; const check = (part) => (ok, what) => { if (!ok) problems.push(`${part} ${what}`); };
  const syncChecks = (chk, starts, finalAccount) => {
    for (const s of starts) chk(s.bound !== null && s.accessOwner === s.bound && s.refreshOwner === s.bound && s.user === s.bound, `a background sync was started (${s.step}) while bound to ${s.bound}, user ${s.user}, with ${s.accessOwner}'s access token ${s.accessToken} and ${s.refreshOwner}'s refresh token ${s.refreshToken} stored`);
    chk(starts.length > 0 && starts[starts.length - 1].bound === finalAccount, `the last background sync start was not for the final account ${finalAccount}: ${JSON.stringify(starts[starts.length - 1] || null)}`);
  };

  // (a) the original race schedule
  const checkA = check('(a)');
  const w = makeWorld(); await w.start();
  const syncStarts = watchSyncs(w);
  const gateB = deferred(); const gateC = deferred(); const gateRead = deferred(); const gateActC = deferred();
  let armRead = false; let readHeld = false; let actHeld = false; let cRequestState = null;
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/login')) {
      const email = JSON.parse(call.body).email;
      if (email === 'c@x' && !cRequestState) cRequestState = snapOf(w, 'C request sent');
      await (email === 'b@x' ? gateB : gateC).promise;
    }
    return null; // default answers (loginReply for sign-ins)
  };
  w.hooks.onSet = async (k, v) => { if (k === 'refresh_token' && v === tk('RT-B1')) armRead = true; };
  w.hooks.onRead = async (k) => { if (armRead && k === 'auth_token') { armRead = false; readHeld = true; await gateRead.promise; } };
  w.hooks.asyncGet = async (k) => { if (k === ACTIVE && !actHeld && w.tokens.get('auth_token') === tk('AT-C1')) { actHeld = true; await gateActC.promise; } return undefined; };
  const trace = [];
  const loginB = outcome(w.render().login('b@x', 'pw'));
  await reach(() => w.calls('/api/auth/login').length === 1, 'B\'s sign-in request');
  trace.push(snapOf(w, '1 B request sent; B answer held'));
  const loginC = outcome(w.render().login('c@x', 'pw'));
  await turns(() => w.calls('/api/auth/login').length === 2);
  trace.push(snapOf(w, '2 C sign-in started'));
  gateB.resolve();
  await reach(() => readHeld, 'B\'s token read-back after its tokens were stored');
  trace.push(snapOf(w, '3 B answer released; B tokens stored; B held at its token read-back'));
  gateC.resolve();
  await turns(() => actHeld);
  const cRequestInsideB = w.calls('/api/auth/login').length === 2; // B is still held here
  const interleaving = cRequestInsideB
    ? (actHeld ? 'X (the original F-C42-3 race): C ran inside B\'s window (after B stored its tokens, before B resumed) up to C\'s account activation' : 'INVALID: C\'s request was sent inside B\'s window but C never reached its account activation')
    : 'Q (queued, the fixed behaviour): C\'s sign-in request was not sent while B was pending';
  trace.push(snapOf(w, `4 C answer released; ${interleaving.split(' ')[0]}`));
  assert.ok(!interleaving.startsWith('INVALID'), `controlled interleaving not reached: ${interleaving}\n${trace.map((s) => JSON.stringify(s)).join('\n')}`);
  gateRead.resolve(); const rB = await within(loginB, 'B\'s sign-in');
  await turns(() => actHeld); // Q: the queued C runs once B has settled, and is held at its account activation
  trace.push(snapOf(w, `5 B released and settled: ${rB}; C ${actHeld ? 'held at its account activation' : 'not at its account activation'}`));
  gateActC.resolve(); const rC = await within(loginC, 'C\'s sign-in'); await flush();
  trace.push(snapOf(w, `6 C released and settled: ${rC}`));
  await within(w.api.request('/mobile/customers').catch(() => undefined), 'the follow-up request');
  const req = w.calls('/api/mobile/customers').pop(); const reqToken = req && req.auth ? req.auth.replace(/^Bearer /, '') : null;
  const f = trace[trace.length - 1]; const v = w.render();
  // queued, not concurrent: C sends nothing and changes nothing while B is pending, and starts only after B's whole session transition
  checkA(interleaving.startsWith('Q'), `the second sign-in was not queued: ${interleaving}`);
  for (const s of trace.slice(1, 4)) checkA(s.loginRequests === 1, `C's sign-in request had already been sent at step "${s.step}" while B was pending`);
  checkA(trace[3].epoch === trace[2].epoch && trace[3].accessToken === 'AT-B1' && trace[3].refreshToken === 'RT-B1' && trace[3].bound === null, `the session changed while B was pending (steps 3 -> 4: epoch ${trace[2].epoch} -> ${trace[3].epoch}, tokens ${trace[3].accessToken}/${trace[3].refreshToken}, bound ${trace[3].bound})`);
  checkA(!!cRequestState && cRequestState.bound === 'acct-B' && cRequestState.user === 'acct-B' && cRequestState.accessOwner === 'acct-B' && cRequestState.syncs >= 1, `C's sign-in request was sent before B's session transition (binding, user, sync) had completed: ${JSON.stringify(cRequestState)}`);
  // one owner everywhere
  checkA(f.accessOwner === f.bound, `stored access token ${f.accessToken} belongs to ${f.accessOwner}, the bound account is ${f.bound}`);
  checkA(f.refreshOwner === f.bound, `stored refresh token ${f.refreshToken} belongs to ${f.refreshOwner}, the bound account is ${f.bound}`);
  checkA(f.profileOwner === f.bound, `stored profile belongs to ${f.profileOwner}, the bound account is ${f.bound}`);
  checkA(f.active === f.bound, `active financial-cache account is ${f.active}, the bound account is ${f.bound}`);
  checkA(f.user === f.bound, `published user is ${f.user}, the bound account is ${f.bound}`);
  // the later sign-in wins; the earlier one cannot bind, overwrite credentials, activate, publish or leave a half-done sign-in
  checkA(f.bound === 'acct-C', `bound account is ${f.bound}, expected acct-C (the later sign-in)`);
  checkA(f.accessToken === 'AT-C1' && f.refreshToken === 'RT-C1', `stored tokens are ${f.accessToken}/${f.refreshToken}, expected AT-C1/RT-C1`);
  checkA(f.active === 'acct-C', `active account is ${f.active}, expected acct-C`);
  checkA(f.user === 'acct-C', `published user is ${f.user}, expected acct-C`);
  checkA(rC === 'resolved', `the later sign-in (C) ended with ${rC}, expected it to complete`);
  checkA(v.profilePersistenceUnavailable === false, `profilePersistenceUnavailable is ${v.profilePersistenceUnavailable} after the final sign-in`);
  // every sync start, and a later request, runs on the bound account's own credentials
  syncChecks(checkA, syncStarts, 'acct-C');
  checkA(PS.tokenOwner(reqToken) === f.bound, `a request after both sign-ins carried ${label(reqToken)} (owner ${PS.tokenOwner(reqToken)}) while bound to ${f.bound}`);

  // (b) a failed first sign-in releases the queue: B is refused by the server (wrong password) while C waits; C then signs in normally
  const checkB = check('(b)');
  const w2 = makeWorld(); await w2.start();
  const syncStarts2 = watchSyncs(w2);
  const gateB2 = deferred(); let bAnswered2 = false; let cRequestState2 = null;
  w2.hooks.response = async (call) => {
    if (!call.url.startsWith('/api/auth/login')) return null;
    if (JSON.parse(call.body).email === 'b@x') { await gateB2.promise; bAnswered2 = true; return w2.unauthorized(); }
    if (!cRequestState2) cRequestState2 = { ...snapOf(w2, 'C request sent'), bAnswered: bAnswered2 };
    return null;
  };
  const loginB2 = outcome(w2.render().login('b@x', 'wrong'));
  await reach(() => w2.calls('/api/auth/login').length === 1, 'B\'s sign-in request (part b)');
  const loginC2 = outcome(w2.render().login('c@x', 'pw'));
  await turns(() => w2.calls('/api/auth/login').length === 2);
  const requestsWhileBPending = w2.calls('/api/auth/login').length;
  gateB2.resolve();
  const rB2 = await within(loginB2, 'B\'s refused sign-in (part b)');
  const rC2 = await within(loginC2, 'C\'s sign-in after the refused one (part b)'); await flush();
  const g = snapOf(w2, 'part b final'); const v2 = w2.render();
  checkB(requestsWhileBPending === 1, `C's sign-in request was sent while B was pending (${requestsWhileBPending} sign-in requests)`);
  checkB(rB2 !== 'resolved', 'the refused sign-in (B) resolved');
  checkB(!!cRequestState2 && cRequestState2.bAnswered === true, `C's sign-in request was not sent after B's refusal: ${JSON.stringify(cRequestState2)}`);
  checkB(rC2 === 'resolved', `the sign-in after the refused one (C) ended with ${rC2}, expected it to complete`);
  checkB(g.bound === 'acct-C' && g.accessToken === 'AT-C1' && g.refreshToken === 'RT-C1' && g.accessOwner === 'acct-C' && g.refreshOwner === 'acct-C' && g.profileOwner === 'acct-C' && g.active === 'acct-C' && g.user === 'acct-C', `final state is not acct-C everywhere: ${JSON.stringify(g)}`);
  checkB(v2.profilePersistenceUnavailable === false, `profilePersistenceUnavailable is ${v2.profilePersistenceUnavailable} after C's sign-in`);
  checkB(!w2.storeLog.some(([op, , val]) => op === 'set' && (val === tk('AT-B1') || val === tk('RT-B1'))), 'the refused sign-in stored B\'s tokens');
  syncChecks(checkB, syncStarts2, 'acct-C');

  return { problems, message: `F-C42-3 problems (${problems.length}):\n - ${problems.join('\n - ')}\n(a) interleaving ${interleaving}; B ${rB}; C ${rC}\n(a) C request at: ${JSON.stringify(cRequestState)}\n(a) trace:\n${trace.map((s) => JSON.stringify(s)).join('\n')}\n(a) sync starts:\n${syncStarts.map((s) => JSON.stringify(s)).join('\n')}\n(b) B ${rB2}; C ${rC2}; C request at: ${JSON.stringify(cRequestState2)}\n(b) final: ${JSON.stringify(g)}\n(b) sync starts:\n${syncStarts2.map((s) => JSON.stringify(s)).join('\n')}` };
}

test('P-46 overlapping AuthContext sign-ins are serialized (F-C42-3): the later sign-in waits for the earlier one, then completes; bound account, both stored tokens, stored profile, active account and user name one owner; no sync starts on another account\'s credentials; a failed first sign-in does not block the next', async () => {
  const r = await p46Run(() => world({}));
  assert.deepEqual(r.problems, [], r.message);
});

/* ============================ F-A follow-up (2026-12-09): logout and queued sign-ins; P-46 sensitivity ============================
 * P-47..P-49 drive logout against pending and queued sign-ins with deferred promises only. Each records what reached the server, which
 * credentials were stored, and the bound account, active account, profile owner, published user and every sync start (with the owners of
 * the stored tokens at that moment), and compares the WHOLE record with the expected one. They characterise the current behaviour; they do
 * not decide whether that behaviour is the wanted product semantics. P-50 runs P-46's own checks against an in-memory copy of
 * AuthContext.tsx with the login-queue wait removed (the file on disk is never changed). */
const tokenLabel = (t) => (typeof t === 'string' && t.includes('.sig-') ? t.split('.sig-')[1] : (t === undefined ? null : t));
const reachStep = async (cond, what) => { try { await waitFor(cond); } catch { assert.fail(`expected step never happened: ${what}`); } };
const settleTurns = async (cond) => { for (let i = 0; i < 200 && !cond(); i += 1) await flush(1); }; // bounded; never fails by itself
const settled = (p) => p.then(() => 'resolved', (e) => (e && e.code) || String(e && e.message));
const settledWithin = (p, what) => { let t; return Promise.race([p, new Promise((r) => { t = setTimeout(() => r(`NOT SETTLED within 5 s: ${what}`), 5000); })]).finally(() => clearTimeout(t)); };
function identityOf(w) {
  const p = PS.parseProfileRecord(w.tokens.has('auth_user') ? w.tokens.get('auth_user') : null); const v = w.render();
  return { bound: w.api.getSessionAccountId(), accessToken: tokenLabel(w.tokens.get('auth_token')), refreshToken: tokenLabel(w.tokens.get('refresh_token')),
    profileOwner: p.kind === 'stamped' ? p.ownerUserId : p.kind, active: w.asyncMem.has(ACTIVE) ? w.asyncMem.get(ACTIVE) : null, user: v.user ? v.user.id : null, loggingOut: v.loggingOut };
}
/** records the state at the exact moment of every sync start (the counting syncEngine mock writes w.syncs) */
function watchSyncStarts(w) {
  const starts = []; let n = w.syncs || 0;
  Object.defineProperty(w, 'syncs', { configurable: true, get: () => n, set: (value) => { n = value; const s = identityOf(w); starts.push({ bound: s.bound, user: s.user, accessOwner: PS.tokenOwner(w.tokens.get('auth_token')), refreshOwner: PS.tokenOwner(w.tokens.get('refresh_token')) }); } });
  return starts;
}
/** what reached the server: sign-in requests by account, and the refresh token each sign-out request carried */
const serverLog = (w) => ({ signIns: w.calls('/api/auth/login').map((c) => JSON.parse(c.body).email), signOuts: w.calls('/api/auth/logout').map((c) => tokenLabel(JSON.parse(c.body || '{}').refreshToken)) });
const accessTokensStored = (w) => w.storeLog.filter(([op, k]) => op === 'set' && k === 'auth_token').map(([, , v]) => tokenLabel(v));
const signedOut = { bound: null, accessToken: null, refreshToken: null, profileOwner: 'none', active: null, user: null, loggingOut: false };

// A1 (owner decision, 2026-12-09): since the A1 implementation stage P-47 asserts the REQUIRED behaviour; it previously recorded the F-A
// behaviour, in which C signed in after the logout. The schedule is unchanged: the logout runs to completion while B's server answer is held
// and C waits in the login queue; then B is released (the second A1 schedule; P-51 (a) is the first).
test('P-47 (A1, logout finishes before the active sign-in is released) logout requested while sign-in C is queued behind pending sign-in B: B is voided and its stored credentials removed and sent for revocation; C, queued before the logout, is cancelled (LOGIN_SUPERSEDED): no sign-in request, credentials, profile, activation, binding, user or sync; signed out', async () => {
  const w = world({ fakeTimers: true }); const syncs = watchSyncStarts(w); await w.start();
  const gateB = deferred(); let atCRequest = null; let cSettled = false;
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/login')) {
      if (JSON.parse(call.body).email === 'b@x') await gateB.promise;
      else if (!atCRequest) atCRequest = { ...serverLog(w), identity: identityOf(w) };
    }
    return null;
  };
  const loginB = settled(w.render().login('b@x', 'pw'));
  await reachStep(() => w.calls('/api/auth/login').length === 1, 'B\'s sign-in request (answer held)');
  const loginC = settled(w.render().login('c@x', 'pw')).then((r) => { cSettled = true; return r; });
  await settleTurns(() => w.calls('/api/auth/login').length === 2 || cSettled);
  const whileQueued = { ...serverLog(w), cSettled };
  const rLogout = await settledWithin(settled(w.render().logout()), 'the logout'); // runs to the end while B's answer is held and C waits
  const afterLogout = { ...serverLog(w), identity: identityOf(w), accessTokensStored: accessTokensStored(w) };
  gateB.resolve();
  const rB = await settledWithin(loginB, 'B\'s sign-in'); const rC = await settledWithin(loginC, 'C\'s sign-in'); await flush();
  const record = { whileQueued, rLogout, afterLogout, rB, atCRequest, rC,
    final: { ...serverLog(w), identity: identityOf(w), accessTokensStored: accessTokensStored(w), profileWritesB: w.profileWritesOf('acct-B').length,
      cCredentialWrites: w.storeLog.filter(([op, , v]) => op === 'set' && (v === tk('AT-C1') || v === tk('RT-C1'))).length, cProfileWrites: w.profileWritesOf('acct-C').length,
      activeSets: w.asyncLog.filter(([op, k]) => op === 'set' && k === ACTIVE).length }, syncs };
  assert.deepEqual(record, {
    whileQueued: { signIns: ['b@x'], signOuts: [], cSettled: false },
    rLogout: 'resolved',
    afterLogout: { signIns: ['b@x'], signOuts: [null], identity: signedOut, accessTokensStored: [] },
    rB: 'LOGIN_SUPERSEDED',
    atCRequest: null,
    rC: 'LOGIN_SUPERSEDED',
    final: { signIns: ['b@x'], signOuts: [null, 'RT-B1'], identity: signedOut, accessTokensStored: ['AT-B1'], profileWritesB: 0, cCredentialWrites: 0, cProfileWrites: 0, activeSets: 0 },
    syncs: [],
  }, `case A1 (logout finishes before B is released) record:\n${JSON.stringify(record)}`);
});

test('P-48 (F-A follow-up, case A2) sign-in C requested while A\'s logout is held at its server call: C sends nothing until the logout has finished (A\'s credentials and profile removed, user cleared), then signs in its own account (current behaviour, recorded)', async () => {
  const w = world({ tokens: storedA(), fakeTimers: true }); const syncs = watchSyncStarts(w);
  const gateLogout = deferred(); let holdLogout = false; let atCRequest = null;
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/me')) return w.ok({ user: A });
    if (call.url.startsWith('/api/auth/logout') && holdLogout) await gateLogout.promise;
    if (call.url.startsWith('/api/auth/login') && !atCRequest) atCRequest = { ...serverLog(w), identity: identityOf(w) };
    return null;
  };
  await w.start();
  await reachStep(() => { const v = w.render(); return !!v.user && v.user.id === 'acct-A'; }, 'A restored'); await flush();
  const before = identityOf(w);
  holdLogout = true;
  const out = settled(w.render().logout());
  await reachStep(() => w.calls('/api/auth/logout').length === 1, 'A\'s logout server call (held)');
  const loginC = settled(w.render().login('c@x', 'pw'));
  await settleTurns(() => w.calls('/api/auth/login').length === 1);
  const duringLogout = { ...serverLog(w), identity: identityOf(w) };
  gateLogout.resolve();
  const rLogout = await settledWithin(out, 'the logout'); const rC = await settledWithin(loginC, 'C\'s sign-in'); await flush();
  const record = { before, duringLogout, rLogout, atCRequest, rC, final: { ...serverLog(w), identity: identityOf(w), accessTokensStored: accessTokensStored(w) }, syncs };
  assert.deepEqual(record, {
    before: { bound: 'acct-A', accessToken: 'AT-A1', refreshToken: 'RT-A1', profileOwner: 'acct-A', active: null, user: 'acct-A', loggingOut: false },
    duringLogout: { signIns: [], signOuts: ['RT-A1'], identity: { bound: null, accessToken: null, refreshToken: null, profileOwner: 'acct-A', active: null, user: 'acct-A', loggingOut: true } },
    rLogout: 'resolved',
    atCRequest: { signIns: ['c@x'], signOuts: ['RT-A1'], identity: signedOut },
    rC: 'resolved',
    final: { signIns: ['c@x'], signOuts: ['RT-A1'], identity: { bound: 'acct-C', accessToken: 'AT-C1', refreshToken: 'RT-C1', profileOwner: 'acct-C', active: 'acct-C', user: 'acct-C', loggingOut: false }, accessTokensStored: ['AT-C1'] },
    syncs: [{ bound: 'acct-A', user: 'acct-A', accessOwner: 'acct-A', refreshOwner: 'acct-A' }, { bound: 'acct-C', user: 'acct-C', accessOwner: 'acct-C', refreshOwner: 'acct-C' }],
  }, `case A2 record:\n${JSON.stringify(record)}`);
});

test('P-49 (F-A follow-up, case A3) logout during an active sign-in: B is held after storing its tokens, the logout is held at its server call, B is released while the logout is pending, then the logout: B never binds, publishes, activates, stores a profile or syncs; its credentials are removed and sent for revocation; LOGIN_SUPERSEDED', async () => {
  const w = world({ fakeTimers: true }); const syncs = watchSyncStarts(w); await w.start();
  const gateRead = deferred(); const gateLogout = deferred(); let armRead = false; let readHeld = false; let holdLogout = false;
  w.hooks.onSet = async (k, v) => { if (k === 'refresh_token' && v === tk('RT-B1')) armRead = true; };
  w.hooks.onRead = async (k) => { if (armRead && k === 'auth_token') { armRead = false; readHeld = true; await gateRead.promise; } };
  w.hooks.response = async (call) => { if (call.url.startsWith('/api/auth/logout') && holdLogout) await gateLogout.promise; return null; };
  let bSettled = false;
  const loginB = settled(w.render().login('b@x', 'pw')).then((r) => { bSettled = true; return r; });
  await reachStep(() => readHeld, 'B held at its token read-back (its tokens are stored)');
  const atHold = { ...serverLog(w), identity: identityOf(w) };
  holdLogout = true;
  const out = settled(w.render().logout());
  await reachStep(() => w.calls('/api/auth/logout').length === 1, 'the logout server call (held)');
  const logoutPending = { ...serverLog(w), identity: identityOf(w) };
  gateRead.resolve(); await flush(60); // B resumes while the logout is still pending
  const bWhileLogoutPending = { settled: bSettled, identity: identityOf(w) };
  gateLogout.resolve();
  const rLogout = await settledWithin(out, 'the logout'); const rB = await settledWithin(loginB, 'B\'s sign-in'); await flush();
  const record = { atHold, logoutPending, bWhileLogoutPending, rLogout, rB,
    final: { ...serverLog(w), identity: identityOf(w), accessTokensStored: accessTokensStored(w), profileWrites: w.storeLog.filter(([op, k]) => op === 'set' && k === 'auth_user').length, activeSets: w.asyncLog.filter(([op, k]) => op === 'set' && k === ACTIVE).length }, syncs };
  assert.deepEqual(record, {
    atHold: { signIns: ['b@x'], signOuts: [], identity: { bound: null, accessToken: 'AT-B1', refreshToken: 'RT-B1', profileOwner: 'none', active: null, user: null, loggingOut: false } },
    logoutPending: { signIns: ['b@x'], signOuts: ['RT-B1'], identity: { ...signedOut, loggingOut: true } },
    bWhileLogoutPending: { settled: false, identity: { ...signedOut, loggingOut: true } },
    rLogout: 'resolved',
    rB: 'LOGIN_SUPERSEDED',
    final: { signIns: ['b@x'], signOuts: ['RT-B1'], identity: signedOut, accessTokensStored: ['AT-B1'], profileWrites: 0, activeSets: 0 },
    syncs: [],
  }, `case A3 record:\n${JSON.stringify(record)}`);
});

test('P-50 (F-A follow-up) P-46 sensitivity: P-46\'s own checks, run against an in-memory copy of AuthContext.tsx with the login-queue wait removed, report the original cross-account race; AuthContext.tsx on disk is unchanged', async () => {
  const file = path.resolve(SRC, 'contexts', 'AuthContext.tsx');
  const bytesBefore = fs.readFileSync(file); // the file's exact bytes (it uses CRLF line endings); compared again at the end
  // only this in-memory string is normalized to LF before matching; the file on disk keeps its own line endings
  const source = bytesBefore.toString('utf8').replace(/\r\n/g, '\n');
  const lines = source.split('\n');
  const waitLine = '      await earlier;'; // inLoginQueue: a sign-in waits here until the earlier one has settled
  assert.equal(lines.filter((l) => l === waitLine).length, 1, 'the login-queue wait line occurs exactly once in AuthContext.tsx (after LF normalization)');
  assert.equal(source.match(/\bawait\s+earlier\b/g).length, 1, 'no other "await earlier" exists in AuthContext.tsx');
  const at = lines.indexOf(waitLine);
  assert.deepEqual(lines.slice(at - 4, at + 5), [
    '    const earlier = loginQueue.current;', '    let release!: () => void;', '    loginQueue.current = new Promise<void>((resolve) => { release = resolve; });', '    try {',
    waitLine, '      await signIn();', '    } finally {', '      release();', '    }',
  ], 'the wait line is the one inside inLoginQueue');
  const variant = [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n'); // the queue bookkeeping stays; only the wait for the earlier sign-in is gone
  assert.equal(variant.split('\n').length, lines.length - 1, 'exactly one line was removed from the copy');
  assert.equal(/\bawait\s+earlier\b/.test(variant), false, 'the copy no longer waits for the earlier sign-in');
  assert.ok(variant.includes('    try {\n      await signIn();\n    } finally {\n      release();\n    }'), 'in the copy every sign-in starts at once');
  const realRead = fs.readFileSync;
  let served = 0;
  // the harness loads (and caches) AuthContext.tsx synchronously inside world(): the copy is served only during that call
  const makeWorld = () => {
    const servedBefore = served; let w;
    fs.readFileSync = function readFileSyncVariant(p, ...rest) { if (path.resolve(String(p)) === file) { served += 1; return variant; } return realRead.call(fs, p, ...rest); };
    try { w = world({}); } finally { fs.readFileSync = realRead; }
    assert.equal(served, servedBefore + 1, 'the harness loaded AuthContext.tsx exactly once, from the in-memory copy');
    return w;
  };
  const r = await p46Run(makeWorld);
  assert.equal(fs.readFileSync, realRead, 'fs.readFileSync restored');
  assert.equal(served, 2, 'both P-46 worlds (parts a and b) ran on the in-memory copy');
  assert.ok(fs.readFileSync(file).equals(bytesBefore), 'AuthContext.tsx on disk is byte-identical');
  const expected = [
    /^\(a\) the second sign-in was not queued: X \(the original F-C42-3 race\)/,
    /^\(a\) C's sign-in request had already been sent at step "2 C sign-in started" while B was pending$/,
    /^\(a\) C's sign-in request had already been sent at step "3 B answer released; B tokens stored; B held at its token read-back" while B was pending$/,
    /^\(a\) C's sign-in request had already been sent at step "4 C answer released; X" while B was pending$/,
    /^\(a\) the session changed while B was pending \(steps 3 -> 4: epoch \d+ -> \d+, tokens AT-C1\/RT-C1, bound null\)$/,
    /^\(a\) C's sign-in request was sent before B's session transition \(binding, user, sync\) had completed: \{"step":"C request sent".*"bound":null.*\}$/,
    /^\(a\) stored access token AT-C1 belongs to acct-C, the bound account is acct-B$/,
    /^\(a\) stored refresh token RT-C1 belongs to acct-C, the bound account is acct-B$/,
    /^\(a\) stored profile belongs to acct-C, the bound account is acct-B$/,
    /^\(a\) active financial-cache account is acct-C, the bound account is acct-B$/,
    /^\(a\) bound account is acct-B, expected acct-C \(the later sign-in\)$/,
    /^\(a\) published user is acct-B, expected acct-C$/,
    /^\(a\) the later sign-in \(C\) ended with LOGIN_SUPERSEDED, expected it to complete$/,
    /^\(a\) profilePersistenceUnavailable is true after the final sign-in$/,
    /^\(a\) a background sync was started \(sync start 1\) while bound to acct-B, user acct-B, with acct-C's access token AT-C1 and acct-C's refresh token RT-C1 stored$/,
    /^\(a\) the last background sync start was not for the final account acct-C: \{"step":"sync start 1".*"bound":"acct-B"/,
    /^\(a\) a request after both sign-ins carried AT-C1 \(owner acct-C\) while bound to acct-B$/,
    /^\(b\) C's sign-in request was sent while B was pending \(2 sign-in requests\)$/,
    /^\(b\) C's sign-in request was not sent after B's refusal: \{.*"bAnswered":false\}$/,
  ];
  const counts = expected.map((re) => r.problems.filter((p) => re.test(p)).length);
  const unexpected = r.problems.filter((p) => !expected.some((re) => re.test(p)));
  assert.ok(counts.every((c) => c === 1) && unexpected.length === 0,
    `without the queue wait, P-46 did not report exactly the expected problems\ncounts per expected problem: ${JSON.stringify(counts)}\nunexpected: ${JSON.stringify(unexpected)}\n${r.message}`);
});

/* ===================== A1 requirement (2026-12-09): a logout cancels sign-ins queued before it (failing-first) =====================
 * P-51 states the REQUIRED behaviour, unlike P-47..P-49, which record the current behaviour. Schedule (deferred promises only): an active
 * sign-in B is held after storing its tokens (at its token read-back); a logout is started and held at its server call; B is released while
 * the logout is pending (it waits for the logout); then the logout is released and everything settles.
 *  (a) sign-in C was requested BEFORE the logout started (it is waiting in the login queue behind B): C must be cancelled. It settles with an
 *      error, sends no sign-in request, stores no credentials or profile, activates no account, binds nothing, publishes no user and starts
 *      no sync; the device stays signed out.
 *  (b) the same schedule, but C is requested DURING the logout: C waits until the logout has finished, then signs in its own account, with
 *      every identity field naming acct-C and the only sync started on acct-C's own credentials.
 *  In both, B (the sign-in the logout interrupted) stays protected by the existing session-ending safeguards exactly as in P-49.
 * Each requirement is checked separately and every failed one is reported with its expected and actual record. P-47 records the current
 * queued-before-logout behaviour, which contradicts (a); it is left unchanged here. */
test('P-51 (A1 requirement, failing-first) a sign-in queued before a logout is cancelled by it (no sign-in request, credentials, profile, activation, binding, user or sync; signed out); a sign-in requested during the logout waits for it and then completes; the interrupted sign-in stays protected', async () => {
  const runCase = async (cRequested) => { // 'before the logout' | 'during the logout'
    const w = world({ fakeTimers: true }); const syncs = watchSyncStarts(w); await w.start();
    const gateRead = deferred(); const gateLogout = deferred(); let armRead = false; let readHeld = false; let holdLogout = false; let atCRequest = null;
    w.hooks.onSet = async (k, v) => { if (k === 'refresh_token' && v === tk('RT-B1')) armRead = true; };
    w.hooks.onRead = async (k) => { if (armRead && k === 'auth_token') { armRead = false; readHeld = true; await gateRead.promise; } };
    w.hooks.response = async (call) => {
      if (call.url.startsWith('/api/auth/logout') && holdLogout) await gateLogout.promise;
      if (call.url.startsWith('/api/auth/login') && JSON.parse(call.body).email === 'c@x' && !atCRequest) atCRequest = { ...serverLog(w), identity: identityOf(w) };
      return null;
    };
    let bSettled = false; let cSettled = false; let loginC = null;
    const requestC = () => { loginC = settled(w.render().login('c@x', 'pw')).then((r) => { cSettled = true; return r; }); };
    const loginB = settled(w.render().login('b@x', 'pw')).then((r) => { bSettled = true; return r; });
    await reachStep(() => readHeld, `B held at its token read-back, its tokens stored (C requested ${cRequested})`);
    if (cRequested === 'before the logout') {
      requestC();
      await settleTurns(() => w.calls('/api/auth/login').length === 2 || cSettled);
      assert.deepEqual({ signIns: serverLog(w).signIns, cSettled }, { signIns: ['b@x'], cSettled: false }, 'precondition: C is waiting in the login queue behind B before the logout starts');
    }
    holdLogout = true;
    const out = settled(w.render().logout());
    await reachStep(() => w.calls('/api/auth/logout').length === 1, `the logout server call, held (C requested ${cRequested})`);
    const logoutPending = { ...serverLog(w), identity: identityOf(w) };
    if (cRequested === 'during the logout') requestC();
    await settleTurns(() => w.calls('/api/auth/login').length === 2 || cSettled);
    const cWhileLogoutPending = { signIns: serverLog(w).signIns, cSettled };
    gateRead.resolve(); await flush(60); // B resumes while the logout is still pending
    const bWhileLogoutPending = { bSettled, signIns: serverLog(w).signIns, identity: identityOf(w) };
    gateLogout.resolve();
    const rLogout = await settledWithin(out, `the logout (C requested ${cRequested})`);
    const rB = await settledWithin(loginB, `B's sign-in (C requested ${cRequested})`);
    const rC = await settledWithin(loginC, `C's sign-in (C requested ${cRequested})`); await flush();
    const cOutcome = rC === 'resolved' ? 'resolved' : (String(rC).startsWith('NOT SETTLED') ? 'not settled' : 'rejected');
    const final = { ...serverLog(w), identity: identityOf(w), accessTokensStored: accessTokensStored(w),
      cCredentialWrites: w.storeLog.filter(([op, , v]) => op === 'set' && (v === tk('AT-C1') || v === tk('RT-C1'))).length,
      cProfileWrites: w.profileWritesOf('acct-C').length, activeSets: w.asyncLog.filter(([op, k]) => op === 'set' && k === ACTIVE).length };
    return { rC, record: { logoutPending, cWhileLogoutPending, bWhileLogoutPending, rLogout, rB, cOutcome, atCRequest, final, syncs } };
  };
  const a = await runCase('before the logout');
  const b = await runCase('during the logout');
  const pick = (r, keys) => Object.fromEntries(keys.map((k) => [k, r[k]]));
  const accountC = { bound: 'acct-C', accessToken: 'AT-C1', refreshToken: 'RT-C1', profileOwner: 'acct-C', active: 'acct-C', user: 'acct-C', loggingOut: false };
  const syncOfC = { bound: 'acct-C', user: 'acct-C', accessOwner: 'acct-C', refreshOwner: 'acct-C' };
  const bProtected = { // P-49's safeguards for the interrupted sign-in B
    logoutPending: { signIns: ['b@x'], signOuts: ['RT-B1'], identity: { ...signedOut, loggingOut: true } },
    bWhileLogoutPending: { bSettled: false, signIns: ['b@x'], identity: { ...signedOut, loggingOut: true } },
    rLogout: 'resolved', rB: 'LOGIN_SUPERSEDED',
  };
  const checks = [
    ['(a) cancellation: C, queued before the logout, is cancelled; it never authenticates or establishes a session, and the device stays signed out',
      pick(a.record, ['cWhileLogoutPending', 'cOutcome', 'atCRequest', 'final', 'syncs']),
      { cWhileLogoutPending: { signIns: ['b@x'], cSettled: false }, cOutcome: 'rejected', atCRequest: null,
        final: { signIns: ['b@x'], signOuts: ['RT-B1'], identity: signedOut, accessTokensStored: ['AT-B1'], cCredentialWrites: 0, cProfileWrites: 0, activeSets: 0 }, syncs: [] }],
    ['(a) safeguards: B, interrupted by the logout, is voided and its credentials removed and sent for revocation (as in P-49)',
      pick(a.record, ['logoutPending', 'bWhileLogoutPending', 'rLogout', 'rB']), bProtected],
    ['(b) C, requested during the logout, waits until the logout has finished, then signs in its own account; B is protected as in (a)', b.record,
      { ...bProtected, cWhileLogoutPending: { signIns: ['b@x'], cSettled: false }, cOutcome: 'resolved',
        atCRequest: { signIns: ['b@x', 'c@x'], signOuts: ['RT-B1'], identity: signedOut },
        final: { signIns: ['b@x', 'c@x'], signOuts: ['RT-B1'], identity: accountC, accessTokensStored: ['AT-B1', 'AT-C1'], cCredentialWrites: 2, cProfileWrites: 1, activeSets: 1 },
        syncs: [syncOfC] }],
  ];
  const failed = [];
  for (const [what, actual, expected] of checks) {
    try { assert.deepEqual(actual, expected); } catch { failed.push(`${what}\n    expected: ${JSON.stringify(expected)}\n    actual:   ${JSON.stringify(actual)}`); }
  }
  assert.deepEqual(failed, [], `P-51 requirement checks failed (${failed.length} of ${checks.length}):\n${failed.join('\n')}\n(a) C's sign-in settled with: ${a.rC}\n(b) C's sign-in settled with: ${b.rC}\n(a) record: ${JSON.stringify(a.record)}\n(b) record: ${JSON.stringify(b.record)}`);
});

/* ========================= A1 implementation (2026-12-09): internal cleanup and same-tick ordering =========================
 * Ordering rule (approved A1 design): a sign-in is ended by every USER sign-out requested after it (cancelled before its turn starts,
 * voided by sessionEndSeq once started); a sign-in requested after a user sign-out waits for it and then proceeds. Internal sign-outs (a
 * voided sign-in completing the requested sign-out of its own session) are not user requests and cancel nothing.
 * P-52 guards against an over-broad cancellation (any session end); P-53 pins the order of two calls made in one synchronous block. */
const a1AccountC = { bound: 'acct-C', accessToken: 'AT-C1', refreshToken: 'RT-C1', profileOwner: 'acct-C', active: 'acct-C', user: 'acct-C', loggingOut: false };
const a1SyncOnC = { bound: 'acct-C', user: 'acct-C', accessOwner: 'acct-C', refreshOwner: 'acct-C' };
/** C's credential writes, C's profile writes and every write of the active financial-cache account */
const a1Writes = (w) => ({ cCredentialWrites: w.storeLog.filter(([op, , v]) => op === 'set' && (v === tk('AT-C1') || v === tk('RT-C1'))).length,
  cProfileWrites: w.profileWritesOf('acct-C').length, activeSets: w.asyncLog.filter(([op, k]) => op === 'set' && k === ACTIVE).length });

test('P-52 (A1, internal cleanup) sign-in C requested AFTER the user\'s logout has completed, while sign-in B is still pending: B\'s own cleanup sign-out (B was voided by the logout) does not cancel C; C then signs in its own account with one owner everywhere and the only sync on acct-C\'s credentials', async () => {
  const w = world({ fakeTimers: true }); const syncs = watchSyncStarts(w); await w.start();
  const gateB = deferred(); let atCRequest = null; let cSettled = false;
  w.hooks.response = async (call) => {
    if (call.url.startsWith('/api/auth/login')) {
      if (JSON.parse(call.body).email === 'b@x') await gateB.promise;
      else if (!atCRequest) atCRequest = { ...serverLog(w), identity: identityOf(w) };
    }
    return null;
  };
  const loginB = settled(w.render().login('b@x', 'pw'));
  await reachStep(() => w.calls('/api/auth/login').length === 1, 'B\'s sign-in request (answer held)');
  const rLogout = await settledWithin(settled(w.render().logout()), 'the logout'); // the user's logout runs to the end while B's answer is held
  const afterLogout = { ...serverLog(w), identity: identityOf(w), accessTokensStored: accessTokensStored(w) };
  const loginC = settled(w.render().login('c@x', 'pw')).then((r) => { cSettled = true; return r; }); // requested after the logout completed
  await settleTurns(() => w.calls('/api/auth/login').length === 2 || cSettled);
  const whileQueued = { ...serverLog(w), cSettled }; // C waits in the login queue behind B
  gateB.resolve(); // B stores its tokens, finds itself voided and completes the sign-out of its own session (the internal cleanup sends RT-B1)
  const rB = await settledWithin(loginB, 'B\'s sign-in'); const rC = await settledWithin(loginC, 'C\'s sign-in'); await flush();
  const record = { rLogout, afterLogout, whileQueued, rB, atCRequest, rC,
    final: { ...serverLog(w), identity: identityOf(w), accessTokensStored: accessTokensStored(w), profileWritesB: w.profileWritesOf('acct-B').length, ...a1Writes(w) }, syncs };
  assert.deepEqual(record, {
    rLogout: 'resolved',
    afterLogout: { signIns: ['b@x'], signOuts: [null], identity: signedOut, accessTokensStored: [] },
    whileQueued: { signIns: ['b@x'], signOuts: [null], cSettled: false },
    rB: 'LOGIN_SUPERSEDED',
    atCRequest: { signIns: ['b@x', 'c@x'], signOuts: [null, 'RT-B1'], identity: signedOut }, // B's cleanup sign-out happened before C's request
    rC: 'resolved',
    final: { signIns: ['b@x', 'c@x'], signOuts: [null, 'RT-B1'], identity: a1AccountC, accessTokensStored: ['AT-B1', 'AT-C1'], profileWritesB: 0, cCredentialWrites: 2, cProfileWrites: 1, activeSets: 1 },
    syncs: [a1SyncOnC],
  }, `case D (internal cleanup) record:\n${JSON.stringify(record)}`);
});

test('P-53 (A1, same-tick ordering) login() then logout() in one synchronous block: the sign-in was requested before the sign-out, so it is cancelled (LOGIN_SUPERSEDED; no sign-in request, credentials, profile, activation, binding, user or sync; signed out); logout() then login(): the sign-in was requested during the sign-out, so it waits for it and then signs in its own account', async () => {
  const runOrder = async (order) => { // 'login(); logout()' | 'logout(); login()'
    const w = world({ fakeTimers: true }); const syncs = watchSyncStarts(w); await w.start();
    let atCRequest = null;
    w.hooks.response = async (call) => { if (call.url.startsWith('/api/auth/login') && !atCRequest) atCRequest = { ...serverLog(w), identity: identityOf(w) }; return null; };
    let pC; let pL;
    if (order === 'login(); logout()') { pC = settled(w.render().login('c@x', 'pw')); pL = settled(w.render().logout()); } // one synchronous block
    else { pL = settled(w.render().logout()); pC = settled(w.render().login('c@x', 'pw')); } // one synchronous block
    const rLogout = await settledWithin(pL, `the logout (${order})`); const rC = await settledWithin(pC, `C's sign-in (${order})`); await flush();
    return { rLogout, rC, atCRequest, final: { ...serverLog(w), identity: identityOf(w), accessTokensStored: accessTokensStored(w), ...a1Writes(w) }, syncs };
  };
  const a = await runOrder('login(); logout()');
  const b = await runOrder('logout(); login()');
  const checks = [
    ['(a) login(); logout(): the sign-in requested before the sign-out is cancelled; nothing is sent, stored, activated, bound, published or synced; signed out', a,
      { rLogout: 'resolved', rC: 'LOGIN_SUPERSEDED', atCRequest: null,
        final: { signIns: [], signOuts: [null], identity: signedOut, accessTokensStored: [], cCredentialWrites: 0, cProfileWrites: 0, activeSets: 0 }, syncs: [] }],
    ['(b) logout(); login(): the sign-in requested during the sign-out waits until it has finished, then signs in its own account', b,
      { rLogout: 'resolved', rC: 'resolved', atCRequest: { signIns: ['c@x'], signOuts: [null], identity: signedOut },
        final: { signIns: ['c@x'], signOuts: [null], identity: a1AccountC, accessTokensStored: ['AT-C1'], cCredentialWrites: 2, cProfileWrites: 1, activeSets: 1 }, syncs: [a1SyncOnC] }],
  ];
  const failed = [];
  for (const [what, actual, expected] of checks) {
    try { assert.deepEqual(actual, expected); } catch { failed.push(`${what}\n    expected: ${JSON.stringify(expected)}\n    actual:   ${JSON.stringify(actual)}`); }
  }
  assert.deepEqual(failed, [], `P-53 ordering checks failed (${failed.length} of ${checks.length}):\n${failed.join('\n')}`);
});
