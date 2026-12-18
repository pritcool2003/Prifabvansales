/**
 * M4.4.5B-S2.0 C1-Safe: strict native credential storage and the caller paths it makes reachable (test-first).
 * STATIC FILE: imports no database code (fs, path, vm, node:test, assert, typescript only).
 *
 *  - storage.ts is EXECUTED per runtime mode with fake SecureStore / AsyncStorage / localStorage that log every access and can fail;
 *  - runtime.ts (Expo Go detection) is executed with a fake expo-constants;
 *  - AuthContext.tsx is EXECUTED with a minimal React hook runtime (useState / useEffect / useRef) and fakes for its services, so the
 *    restore and logout decisions are observed, not inferred from the source text.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8');
const CODE = 'CREDENTIAL_STORAGE_UNAVAILABLE';
const KEYS = ['auth_token', 'refresh_token', 'auth_user'];
const flush = async (n = 30) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };
const transpile = (src, tsx) => ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, jsx: tsx ? ts.JsxEmit.React : undefined } }).outputText;

function run(file, req, globals = {}, tsx = false) {
  const mod = { exports: {} };
  vm.runInNewContext(transpile(read(...file), tsx), { module: mod, exports: mod.exports, require: req, console: { log() {}, warn() {}, error() {}, info() {} }, Promise, setTimeout: () => 0, clearTimeout() {}, JSON, Error, ...globals });
  return mod.exports;
}

/* =============================================== storage.ts =============================================== */

function loadStorage({ os = 'ios', expoGo = false, secure = {}, failRequire = false, local = new Map(), hash = '' } = {}) {
  const log = { async: [], secure: [], secureRequires: 0, local: [] };
  const asyncStorage = {
    getItem: async (k) => { log.async.push(['get', k]); return 'ASYNC-' + k; },
    setItem: async (k) => { log.async.push(['set', k]); },
    removeItem: async (k) => { log.async.push(['remove', k]); },
  };
  const secureStore = {
    getItemAsync: async (k) => { log.secure.push(['get', k]); if (secure.get) return secure.get(k); return 'SECURE-' + k; },
    setItemAsync: async (k, v) => { log.secure.push(['set', k]); if (secure.set) return secure.set(k, v); },
    deleteItemAsync: async (k) => { log.secure.push(['delete', k]); if (secure.del) return secure.del(k); },
  };
  const req = (spec) => {
    if (spec === 'react-native') return { Platform: { OS: os } };
    if (spec === '@react-native-async-storage/async-storage') return { default: asyncStorage };
    if (spec === './runtime') return { isExpoGo: expoGo };
    if (spec === 'expo-secure-store') { log.secureRequires += 1; if (failRequire) throw new Error('native module missing'); return secureStore; }
    throw new Error(`unexpected import ${spec}`);
  };
  const localStorage = { getItem: (k) => { log.local.push(['get', k]); return local.has(k) ? local.get(k) : null; }, setItem: (k, v) => { log.local.push(['set', k]); local.set(k, v); }, removeItem: (k) => { log.local.push(['remove', k]); local.delete(k); } };
  const win = { location: { hash, pathname: '/app', search: '' }, history: { replaceState() {} } };
  const mod = run(['utils', 'storage.ts'], req, { localStorage, window: win, document: { cookie: '', title: '' }, URLSearchParams });
  return { mod, storage: mod.default, log, local };
}
const fail = (msg) => async () => { throw new Error(msg); };
const isStorageError = (op) => (e) => (e && e.code === CODE && e.operation === op) || assert.fail(`expected ${CODE}/${op}, got ${e && (e.code || e.message)}`);

test('ST1 runtime detection: Expo Go only when expo-constants reports appOwnership "expo"; standalone, dev-client and a missing module are not Expo Go', () => {
  const runtime = (ownership, missing = false, os = 'android') => run(['utils', 'runtime.ts'], (spec) => {
    if (spec === 'react-native') return { Platform: { OS: os } };
    if (spec === 'expo-constants') { if (missing) throw new Error('missing'); return { default: { appOwnership: ownership } }; }
    throw new Error(spec);
  });
  assert.equal(runtime('expo').isExpoGo, true);
  for (const o of ['standalone', 'guest', null, undefined]) assert.equal(runtime(o).isExpoGo, false, String(o));
  assert.equal(runtime(undefined, true).isExpoGo, false, 'module missing: not Expo Go (fails towards SecureStore-only)');
  assert.equal(runtime('expo', false, 'web').isExpoGo, false, 'web is never Expo Go');
});

test('ST2 storageMode: web / expo-go-dev / native-secure, selected once from the runtime', () => {
  assert.equal(loadStorage({ os: 'web' }).mod.storageMode, 'web');
  assert.equal(loadStorage({ os: 'ios', expoGo: true }).mod.storageMode, 'expo-go-dev');
  assert.equal(loadStorage({ os: 'ios' }).mod.storageMode, 'native-secure');
  assert.equal(loadStorage({ os: 'android' }).mod.storageMode, 'native-secure');
});

test('ST3 native-secure: values and a genuinely missing entry (null) come from SecureStore only; AsyncStorage is never touched', async () => {
  const { storage, log } = loadStorage({ secure: { get: (k) => (k === 'refresh_token' ? null : 'V-' + k) } });
  assert.equal(await storage.getItemAsync('auth_token'), 'V-auth_token');
  assert.equal(await storage.getItemAsync('refresh_token'), null);
  await storage.setItemAsync('auth_token', 'x'); await storage.deleteItemAsync('auth_token');
  assert.deepEqual(log.async, []); assert.equal(log.secure.length, 4);
});

test('ST4 native-secure READ failure is a typed error (never null) and never falls back to AsyncStorage; an indeterminate value is a failure too', async () => {
  for (const secure of [{ get: fail('keychain locked') }, { get: () => undefined }, { get: () => 42 }]) {
    const { storage, log } = loadStorage({ secure });
    await assert.rejects(storage.getItemAsync('auth_token'), isStorageError('read'));
    assert.deepEqual(log.async, []);
  }
  const missing = loadStorage({ failRequire: true });
  await assert.rejects(missing.storage.getItemAsync('auth_token'), isStorageError('read'));
  assert.deepEqual(missing.log.async, []);
});

test('ST5 native-secure WRITE failure is a typed error and nothing is written to AsyncStorage', async () => {
  const { storage, log } = loadStorage({ secure: { set: fail('keystore busy') } });
  await assert.rejects(storage.setItemAsync('refresh_token', 'SECRET-VALUE'), (e) => isStorageError('write')(e) && !String(e.message).includes('SECRET-VALUE'));
  assert.deepEqual(log.async, []);
});

test('ST6 native-secure DELETE failure is a typed error and nothing is removed from AsyncStorage', async () => {
  const { storage, log } = loadStorage({ secure: { del: fail('keystore busy') } });
  await assert.rejects(storage.deleteItemAsync('auth_user'), isStorageError('delete'));
  assert.deepEqual(log.async, []);
});

test('ST7 native-secure: for all three credential keys and every operation, a SecureStore failure never reads, writes or deletes through AsyncStorage', async () => {
  const { storage, log } = loadStorage({ secure: { get: fail('x'), set: fail('x'), del: fail('x') } });
  for (const k of KEYS) {
    await assert.rejects(storage.getItemAsync(k), isStorageError('read'));
    await assert.rejects(storage.setItemAsync(k, 'v'), isStorageError('write'));
    await assert.rejects(storage.deleteItemAsync(k), isStorageError('delete'));
  }
  assert.deepEqual(log.async, []);
  assert.equal(log.secure.length, 9);
});

test('ST8 expo-go-dev uses AsyncStorage only (SecureStore is never loaded); its failures are typed too', async () => {
  const { storage, log } = loadStorage({ expoGo: true });
  assert.equal(await storage.getItemAsync('auth_token'), 'ASYNC-auth_token');
  await storage.setItemAsync('auth_token', 'v'); await storage.deleteItemAsync('auth_token');
  assert.deepEqual(log.async.map(([op]) => op), ['get', 'set', 'remove']);
  assert.equal(log.secureRequires, 0); assert.deepEqual(log.secure, []);
});

test('ST9 web uses localStorage only (plus the existing hash hand-over); neither SecureStore nor AsyncStorage is touched', async () => {
  const local = new Map([['auth_user', '{"id":"u"}']]);
  const { storage, log } = loadStorage({ os: 'web', local, hash: '#auth_token=HASHED' });
  assert.equal(await storage.getItemAsync('auth_token'), 'HASHED', 'existing one-time hash hand-over still works');
  assert.equal(local.get('auth_token'), 'HASHED');
  assert.equal(await storage.getItemAsync('auth_user'), '{"id":"u"}');
  await storage.setItemAsync('refresh_token', 'v'); await storage.deleteItemAsync('refresh_token');
  assert.deepEqual(log.async, []); assert.equal(log.secureRequires, 0);
});

test('ST10 the typed error is recognisable by code (also after being wrapped by the API client) and exposes operation and key', () => {
  const { mod } = loadStorage();
  const e = new mod.CredentialStorageError('read', 'auth_token', 'native-secure', new Error('cause'));
  assert.equal(e.code, CODE); assert.equal(e.operation, 'read'); assert.equal(e.key, 'auth_token'); assert.equal(e.mode, 'native-secure');
  assert.equal(mod.isCredentialStorageError(e), true);
  assert.equal(mod.isCredentialStorageError({ details: { code: CODE } }), true);
  assert.equal(mod.isCredentialStorageError(new Error('other')), false);
  assert.doesNotMatch(e.message, /network|timeout/i, 'never classified as a retriable network error');
});

/* =============================================== AuthContext.tsx (executed) =============================================== */

function authWorld({ store = {}, readFail = null, deleteFail = null, me = null, logoutReply = null, stop = 'idle' } = {}) {
  const realStorage = loadStorage().mod;
  const w = { store: new Map(Object.entries(store)), calls: [], deletes: [], account: null, invalidations: 0, deactivated: 0, events: [], meCalls: 0, consoleLog: [], hooks: { readFail, deleteFail, me, logoutReply, stop } };
  // console output is recorded (never printed) so a test can check that no credential is logged
  const record = (...args) => { w.consoleLog.push(args.map((x) => { try { return typeof x === 'string' ? x : `${x && x.message ? x.message : ''} ${JSON.stringify(x)}`; } catch { return String(x); } }).join(' ')); };
  const storageError = (operation, key) => Object.assign(new Error(`Secure storage on this device could not ${operation} "${key}".`), { code: CODE, operation, key });
  const storage = {
    getItemAsync: async (k) => { w.calls.push(['get', k]); if (w.hooks.readFail && w.hooks.readFail(k)) throw storageError('read', k); return w.store.has(k) ? w.store.get(k) : null; },
    setItemAsync: async (k, v) => { w.calls.push(['set', k]); w.store.set(k, v); },
    deleteItemAsync: async (k) => { w.calls.push(['delete', k]); w.deletes.push(k); if (w.hooks.deleteFail && w.hooks.deleteFail(k)) throw storageError('delete', k); w.store.delete(k); },
  };
  // a minimal hook runtime: state persists across renders; effects with [] run once after the first render
  const h = { state: [], i: 0, effects: [], ran: new Set() };
  const React = {
    useState: (init) => { const k = h.i++; if (!(k in h.state)) h.state[k] = typeof init === 'function' ? init() : init; return [h.state[k], (v) => { h.state[k] = typeof v === 'function' ? v(h.state[k]) : v; }]; },
    useRef: (init) => { const k = h.i++; if (!(k in h.state)) h.state[k] = { current: init }; return h.state[k]; },
    useEffect: (fn) => { const k = h.i++; if (!h.ran.has(k)) { h.ran.add(k); h.effects.push(fn); } },
    createContext: () => ({ Provider: 'Provider' }), useContext: () => undefined,
    createElement: (type, props) => ({ type, props }),
  };
  const fakes = {
    react: { default: React, ...React },
    '../utils/storage': { default: storage, isCredentialStorageError: realStorage.isCredentialStorageError },
    '../services/profileStore': run(['services', 'profileStore.ts'], (spec) => { throw new Error(`unexpected import ${spec}`); }), // C4.2 (A6): the real module
    '@react-native-async-storage/async-storage': { default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined, getAllKeys: async () => [] } },
    '../services/statementCache': { activateAccount: async () => undefined, deactivateAccount: async () => { w.deactivated += 1; } },
    '../services/api': {
      apiClient: {
        setSessionAccount: (id) => { w.account = id; }, invalidateSessionAccount: () => { w.invalidations += 1; w.account = null; },
        // C3.1 harness fakes (the real logout guard is tested in m445s2-0-c3-logout-refresh): this harness's logout always owns its cleanup
        beginLogout: async () => ({ id: 1, openedAt: 0 }),
        runLogoutCleanup: async (_handle, cleanup) => { await cleanup(); return true; },
        isLogoutOwner: () => true,
        // C4.1 harness fakes (the real S1 session state is tested in m445s2-0-c4-restore): the session is "unchanged" while the bound account is
        getSessionState: () => ({ accountId: w.account, epoch: 0 }),
        isSessionUnchanged: (s) => s.accountId === w.account,
      },
      authAPI: {
        getCurrentUser: async () => { w.meCalls += 1; return w.hooks.me ? w.hooks.me() : { user: { id: 'acct-A', name: 'A' } }; },
        login: async () => ({ user: { id: 'acct-B', name: 'B' } }),
        // the current server never confirms revocation (Option A): the API client reports accepted / not confirmed
        logout: async () => (w.hooks.logoutReply ? w.hooks.logoutReply() : { serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true }),
      },
    },
    '../services/device': { deviceService: { initializeNotificationListeners() {}, cleanupNotificationListeners() {}, registerPush: async () => ({}), sendPushTokenToServer: async () => undefined, removePushTokenFromServer: async () => undefined } },
    '../services/observability': { setUserContext() {}, trackEvent: (name, props) => { w.events.push([name, props]); } },
    '../services/syncEngine': { syncEngine: { initialize: async () => ({ recoveredCount: 0 }), stopForLogout: async () => w.hooks.stop, endLogout() {}, sync: async () => undefined } },
    '../services/syncStatus': { subscribeSessionExpired: () => () => undefined },
  };
  const mod = run(['contexts', 'AuthContext.tsx'], (spec) => { if (spec in fakes) return fakes[spec]; throw new Error(`unexpected import ${spec}`); }, { console: { log: record, warn: record, error: record, info: record } }, true);
  w.render = () => { h.i = 0; return mod.AuthProvider({ children: null }).props.value; };
  w.start = async () => { w.render(); for (const fn of h.effects) fn(); await flush(); return w.render(); };
  return w;
}
// C4.2 fixture: a realistic JWT-shaped token whose payload carries the account's userId (the app decodes it only for a local ownership check)
const jwtFor = (userId, label) => `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ userId, label })).toString('base64url')}.sig-${label}`;
const signedIn = { auth_token: jwtFor('acct-A', 'AT-A'), refresh_token: jwtFor('acct-A', 'RT-A'), auth_user: JSON.stringify({ profileFormat: 2, ownerUserId: 'acct-A', id: 'acct-A', name: 'A' }) };

test('AC1 startup: a SecureStore READ failure of the token never deletes credentials; C4.2 (A3): the cached profile is NOT adopted (its owner cannot be verified without the token): no user, retryable unavailable state', async () => {
  const w = authWorld({ store: signedIn, readFail: (k) => k === 'auth_token' });
  const v = await w.start();
  assert.deepEqual(w.deletes, [], 'nothing deleted');
  assert.equal(v.user, null); assert.equal(w.account, null);
  assert.equal(v.credentialStorageUnavailable, true); assert.equal(v.restoreUnavailable, true);
  assert.equal(w.meCalls, 0, 'no identity request with credentials that could not be read');
});

test('AC2 startup: token AND profile unreadable: nothing deleted, no user, a retryable non-destructive state; retrying after recovery restores normally', async () => {
  const w = authWorld({ store: signedIn, readFail: () => true });
  let v = await w.start();
  assert.deepEqual(w.deletes, []); assert.equal(v.user, null); assert.equal(v.credentialStorageUnavailable, true);
  assert.equal(typeof v.retryRestore, 'function');
  w.hooks.readFail = null;
  await v.retryRestore(); await flush(); v = w.render();
  assert.equal(v.user && v.user.id, 'acct-A'); assert.equal(v.credentialStorageUnavailable, false); assert.equal(w.meCalls, 1);
  assert.deepEqual(w.deletes, []);
});

test('AC3 startup: the identity request fails because secure storage is unavailable and the profile is unreadable: nothing deleted, retryable state', async () => {
  const w = authWorld({ store: signedIn, me: async () => { throw Object.assign(new Error('Secure storage on this device could not read "auth_token".'), { details: { code: CODE } }); } });
  w.hooks.readFail = (k) => k === 'auth_user';
  const v = await w.start();
  assert.deepEqual(w.deletes, []); assert.equal(v.user, null); assert.equal(v.credentialStorageUnavailable, true);
});

test('AC4 startup: a genuinely missing token (null) is the normal signed-out state: nothing deleted, no "unavailable" flag', async () => {
  const w = authWorld({ store: {} });
  const v = await w.start();
  assert.deepEqual(w.deletes, []); assert.equal(v.user, null); assert.equal(v.credentialStorageUnavailable, false); assert.equal(w.meCalls, 0);
});

test('AC5 startup: a real 401 still clears the credentials (unchanged), each removal attempted even if one fails', async () => {
  const w = authWorld({ store: signedIn, me: async () => { throw Object.assign(new Error('Authentication required'), { status: 401 }); }, deleteFail: (k) => k === 'auth_token' });
  const v = await w.start();
  assert.deepEqual(w.deletes, ['auth_token', 'refresh_token', 'auth_user']);
  assert.equal(v.user, null); assert.equal(v.sessionExpired, true);
});

test('AC6 logout: a failed credential removal does not stop local sign-out: every removal is attempted, the cache is deactivated, the session invalidated, the user cleared; the failure is reported honestly', async () => {
  const w = authWorld({ store: signedIn });
  let v = await w.start(); assert.equal(v.user.id, 'acct-A');
  w.hooks.deleteFail = (k) => k === 'auth_token';
  const before = w.invalidations;
  await v.logout(); v = w.render();
  assert.deepEqual(w.deletes, ['auth_token', 'refresh_token', 'auth_user']);
  assert.equal(w.deactivated, 1); assert.ok(w.invalidations > before); assert.equal(v.user, null);
  assert.deepEqual(JSON.parse(JSON.stringify(v.lastSignOut)), { credentialsCleared: false, notCleared: ['auth_token'], serverLogoutAccepted: true, serverRevoked: false });
  assert.equal(w.store.has('auth_token'), true, 'the item really is still there: nothing claims it was removed');
});

test('AC7 logout: lastSignOut and telemetry carry serverLogoutAccepted and serverRevoked exactly as the API client returned or attached them, and nothing else counts as acceptance or revocation', async () => {
  const thrown = (logoutResult) => async () => { throw Object.assign(new Error('x'), logoutResult ? { logoutResult } : {}); };
  for (const [reply, accepted, revoked] of [
    [async () => ({ serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: true }), true, false],
    [async () => ({ serverLogoutAccepted: true, serverRevoked: true, credentialsCleared: true }), true, true], // a future explicit confirmation is passed through
    [async () => ({ serverLogoutAccepted: false, serverRevoked: false, credentialsCleared: true }), false, false],
    [thrown({ serverLogoutAccepted: true, serverRevoked: false, credentialsCleared: false, notCleared: ['auth_token'] }), true, false],
    [thrown({ serverLogoutAccepted: false, serverRevoked: false, credentialsCleared: true }), false, false],
    [thrown(null), false, false],
    [async () => undefined, false, false],
  ]) {
    const w = authWorld({ store: signedIn });
    let v = await w.start();
    w.hooks.logoutReply = reply;
    await v.logout(); v = w.render();
    assert.equal(v.lastSignOut.serverLogoutAccepted, accepted);
    assert.equal(v.lastSignOut.serverRevoked, revoked);
    const event = w.events.filter(([name]) => name === 'auth_logout').pop();
    assert.deepEqual(JSON.parse(JSON.stringify(event[1])), { credentialsCleared: true, serverLogoutAccepted: accepted, serverRevoked: revoked });
    assert.equal(v.user, null);
  }
});

test('AC8 logout refused after the settle limit still clears nothing (S1 wait-then-stop unchanged)', async () => {
  const w = authWorld({ store: signedIn });
  const v = await w.start();
  w.hooks.stop = 'timeout';
  await assert.rejects(v.logout(), /still finishing/);
  assert.deepEqual(w.deletes, []); assert.equal(w.deactivated, 0);
});

test('O3 logout: the API client rejects because the server call failed AND the access token could not be removed: lastSignOut and telemetry say not accepted, not revoked, not cleared, with exactly the remaining item; local sign-out still completes; no credential is exposed', async () => {
  const w = authWorld({ store: signedIn });
  let v = await w.start(); assert.equal(v.user.id, 'acct-A');
  // exactly the rejection api.ts produces in this combination (asserted against the real API client by the S2.0b O3 test)
  w.hooks.logoutReply = async () => { throw Object.assign(new Error('Secure storage on this device could not delete "auth_token".'), { code: CODE, operation: 'delete', key: 'auth_token', logoutResult: { serverLogoutAccepted: false, serverRevoked: false, credentialsCleared: false, notCleared: ['auth_token'] } }); };
  w.hooks.deleteFail = (k) => k === 'auth_token';
  const before = w.invalidations;
  await v.logout(); v = w.render();
  assert.deepEqual(w.deletes, ['auth_token', 'refresh_token', 'auth_user'], 'every removal attempted independently');
  assert.equal(w.store.has('auth_token'), true); assert.equal(w.store.has('refresh_token'), false); assert.equal(w.store.has('auth_user'), false);
  assert.ok(w.invalidations > before, 'the local session is invalidated'); assert.equal(w.deactivated, 1); assert.equal(v.user, null);
  assert.deepEqual(JSON.parse(JSON.stringify(v.lastSignOut)), { credentialsCleared: false, notCleared: ['auth_token'], serverLogoutAccepted: false, serverRevoked: false });
  const event = w.events.filter(([name]) => name === 'auth_logout').pop();
  assert.deepEqual(JSON.parse(JSON.stringify(event[1])), { credentialsCleared: false, serverLogoutAccepted: false, serverRevoked: false });
  assert.ok(w.consoleLog.some((l) => l.includes('Logout error')), 'the log recorder really captures the logout log (the exposure check is not vacuous)');
  const exposed = [JSON.stringify(v.lastSignOut), JSON.stringify(w.events), ...w.consoleLog].join(String.fromCharCode(10));
  for (const secret of ['AT-A', 'RT-A']) assert.equal(exposed.includes(secret), false, 'a credential appears in the report, telemetry or log');
});
