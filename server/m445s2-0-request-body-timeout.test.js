/**
 * Network response-body timeout (design revision 4: D:\vsNG1\backups\net-body-timeout-design-20261209\NETWORK-RESPONSE-BODY-TIMEOUT-DESIGN.md,
 * sha256 1d82a775a6396bb50e17da93ac9231fb8205dadafc73744ab9d713fc0a8edb23). Scenarios S1-S13 of section 5.
 * STATIC FILE: imports no database code (fs, path, vm, node:test, assert, typescript only).
 *
 * The tests EXECUTE the real mobile api.ts (with its real imports credentialManager, sessionBinding, syncStatus, profileStore, ...) in a
 * vm, using the module-loader technique of m445s2-0b-request-integration.test.js (copied here, not imported, so that file is unchanged).
 * Only the platform edges are faked: the secure token store and AsyncStorage (with write logs), observability, and the network.
 * Timers are a FAKE CLOCK (every setTimeout/clearTimeout of the loaded modules), so "pending timers" is an exact count, and a request that
 * is not bounded is reported by `settledWithin` as a failed assertion instead of hanging the run. Every AbortController the modules create
 * is tracked: its signal, whether it aborted, and the abort listeners api.ts added and has not removed.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');

function makeLoader(overrides, sandboxGlobals) {
  const cache = new Map();
  const resolveFile = (from, spec) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const ext of ['', '.ts', '.tsx', '/index.ts']) { const f = base + ext; if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
    throw new Error(`cannot resolve ${spec} from ${from}`);
  };
  const keyOf = (file) => path.relative(SRC, file).split(path.sep).join('/').replace(/\.(tsx?|js)$/, '');
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = { exports: {} }; cache.set(file, mod);
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
    const req = (spec) => {
      if (Object.prototype.hasOwnProperty.call(overrides, spec)) return overrides[spec];
      if (spec.startsWith('.')) { const f = resolveFile(file, spec); const k = keyOf(f); if (Object.prototype.hasOwnProperty.call(overrides, k)) return overrides[k]; return load(f); }
      throw new Error(`unmocked package ${spec}`);
    };
    vm.runInNewContext(code, { module: mod, exports: mod.exports, require: req, console: overrides.__console, Promise, Headers: class Headers { forEach() {} }, fetch: overrides.__fetch, __DEV__: false, URLSearchParams, ...sandboxGlobals });
    return mod.exports;
  };
  return { load: (rel) => load(path.join(SRC, rel)) };
}

const flush = async (n = 30) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };

/** Fake clock: timers fire only when the test advances time, in due order. `pending()` is the exact number of armed timers. */
function fakeClock() {
  let now = 0; let seq = 0; const timers = new Map();
  const setTimeoutF = (fn, ms, ...args) => { seq += 1; timers.set(seq, { at: now + Math.max(0, Number(ms) || 0), fn, args }); return seq; };
  const clearTimeoutF = (id) => { timers.delete(id); };
  const advance = async (ms) => {
    const end = now + ms;
    for (;;) {
      await flush();
      let nextId = null; let next = null;
      for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && id < nextId))) { nextId = id; next = t; }
      if (!next) break;
      timers.delete(nextId); now = next.at; next.fn(...next.args);
    }
    now = end; await flush();
  };
  return { setTimeout: setTimeoutF, clearTimeout: clearTimeoutF, advance, pending: () => timers.size, now: () => now };
}

/** Every AbortController the modules create is recorded with the abort listeners added through its signal and not yet removed. */
function trackedAbortController(log) {
  return class TrackedAbortController extends AbortController {
    constructor() {
      super();
      const signal = this.signal; const live = new Set();
      const rawAdd = signal.addEventListener.bind(signal); const rawRemove = signal.removeEventListener.bind(signal);
      signal.addEventListener = (type, fn, opts) => { if (type === 'abort') live.add(fn); return rawAdd(type, fn, opts); };
      signal.removeEventListener = (type, fn, opts) => { if (type === 'abort') live.delete(fn); return rawRemove(type, fn, opts); };
      log.push({ signal, live, rawAdd }); // rawAdd: for the network doubles, so their own listeners are not counted as api.ts listeners
    }
  };
}

const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const MARKER = 'credentialPersistDegraded:v1';

/** A fake device with the real api.ts on top. `w.respond(call)` is the network double for the current test. */
function world() {
  const w = { clock: fakeClock(), controllers: [], fetchCalls: [], tokens: new Map(), asyncMem: new Map(), storeLog: [], asyncLog: [], events: [], captured: [] };
  const quiet = () => undefined;
  const silent = { log: quiet, warn: quiet, error: quiet, info: quiet, debug: quiet };
  const storage = {
    getItemAsync: async (k) => { w.storeLog.push(['get', k]); return w.tokens.has(k) ? w.tokens.get(k) : null; },
    setItemAsync: async (k, v) => { w.storeLog.push(['set', k]); w.tokens.set(k, v); },
    deleteItemAsync: async (k) => { w.storeLog.push(['del', k]); w.tokens.delete(k); },
  };
  const asyncStorage = {
    getItem: async (k) => { w.asyncLog.push(['get', k]); return w.asyncMem.has(k) ? w.asyncMem.get(k) : null; },
    setItem: async (k, v) => { w.asyncLog.push(['set', k]); w.asyncMem.set(k, String(v)); },
    removeItem: async (k) => { w.asyncLog.push(['remove', k]); w.asyncMem.delete(k); },
    multiRemove: async (keys) => { for (const k of keys) { w.asyncLog.push(['remove', k]); w.asyncMem.delete(k); } },
    getAllKeys: async () => [...w.asyncMem.keys()],
  };
  const collection = () => ({ query: () => ({ fetch: async () => [], fetchCount: async () => 0 }), find: async () => { throw new Error('not found'); }, prepareCreate: () => ({}) });
  const database = { get: collection, write: async (fn) => fn(), batch: async () => undefined };
  const repo = () => class { async syncFromServer() {} async pruneNotIn() { return 0; } };
  w.respond = () => { throw new Error('no network double set for this test'); };
  const fetch = (url, init = {}) => {
    const call = { url: url.replace('https://api.test', ''), method: init.method || 'GET', signal: init.signal, n: w.fetchCalls.length + 1 };
    w.fetchCalls.push(call);
    return w.respond(call);
  };
  const overrides = {
    __console: silent, __fetch: fetch,
    'react-native': { Platform: { OS: 'ios' } },
    '@react-native-async-storage/async-storage': { default: asyncStorage },
    '@nozbe/watermelondb': { Q: { where: (col, val) => ({ col, val }) } },
    'utils/storage': { default: storage }, 'utils/runtime': { isExpoGo: false },
    'services/observability': { captureException: (e, ctx) => { w.captured.push({ e, ctx }); }, trackEvent: (name, data) => { w.events.push({ name, data }); }, setUserContext() {} },
    'services/apiSecurity': { assertSecureApiUrl() {}, API_BASE_URL_VALUE: 'https://api.test' },
    'services/offlineNumbers': { nextTemporaryDocumentNumber: async () => 'SO-1' },
    'database/index': { database }, 'database/models/SyncQueue': { SyncQueue: class {} },
    'repositories/ProductRepository': { ProductRepository: repo() },
    'repositories/OrderRepository': { OrderRepository: repo() },
    'repositories/CustomerPricingRepository': { CustomerPricingRepository: repo() },
    'repositories/PromotionRepository': { PromotionRepository: repo() },
    'repositories/CustomerRepository': { CustomerRepository: repo() },
  };
  const loader = makeLoader(overrides, { setTimeout: w.clock.setTimeout, clearTimeout: w.clock.clearTimeout, AbortController: trackedAbortController(w.controllers) });
  const mod = loader.load('services/api.ts');
  w.api = mod.apiClient; w.ApiError = mod.ApiError;
  // C1: errors the network and body doubles produce are built with api.ts's OWN realm constructors (as on a device, where fetch and the
  // parser share the app's realm). ApiError extends that realm's Error; that realm's Function evaluates names in that realm.
  const RealmError = Object.getPrototypeOf(w.ApiError);
  w.realm = RealmError.constructor('return { Error, TypeError, SyntaxError };')();
  assert.equal(w.realm.Error, RealmError, 'harness: realm constructors come from api.ts\'s realm');
  // the existing sign-in / restore effect, as in the 0b suite: tokens stored, account set
  w.signIn = (id = 'acct-A', at = 'AT-A1', rt = 'RT-A1') => { w.api.invalidateSessionAccount(); w.tokens.set('auth_token', at); w.tokens.set('refresh_token', rt); w.tokens.set('auth_user', JSON.stringify({ id })); w.api.setSessionAccount(id); };
  w.entryOf = (signal) => w.controllers.find((c) => c.signal === signal);
  w.liveListeners = () => w.controllers.reduce((n, c) => n + c.live.size, 0);
  w.errorEvents = () => w.events.filter((e) => e.name === 'api_request_error');
  return w;
}

/** Network double pieces. */
const response = ({ status = 200, contentType = 'application/json', json, text }) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? contentType : null) },
  json: json || (async () => { throw new Error('json() not expected in this test'); }),
  text: text || (async () => { throw new Error('text() not expected in this test'); }),
});
const abortError = (w) => Object.assign(new w.realm.Error('The operation was aborted.'), { name: 'AbortError' }); // C1
/** A read (or the fetch itself) that never settles on its own and rejects with an AbortError when the request's signal aborts. */
const honourAbort = (w, call) => new Promise((_, reject) => {
  if (call.signal.aborted) { reject(abortError(w)); return; }
  w.entryOf(call.signal).rawAdd('abort', () => reject(abortError(w)));
});
/** C2: a payload created inside api.ts's realm, compared by its contents (same keys and values) rather than by realm prototype. */
const asData = (v) => JSON.parse(JSON.stringify(v));
const never = () => new Promise(() => undefined);

/** Records how a promise settled, without changing it. */
const track = (p) => {
  const t = { state: 'pending', value: undefined, error: undefined, settlements: 0 };
  p.then((v) => { t.state = 'resolved'; t.value = v; t.settlements += 1; }, (e) => { t.state = 'rejected'; t.error = e; t.settlements += 1; });
  return t;
};
/** Advances fake time; a promise still pending afterwards is a FAILED ASSERTION (an unbounded request), never a hung run. */
const settledWithin = async (w, t, ms, label) => {
  await w.clock.advance(ms);
  if (t.state === 'pending') assert.fail(`${label}: still pending after ${ms} ms of fake time: the request was not bounded`);
};
const assertTimeout = (w, e, label) => {
  assert.ok(e instanceof w.ApiError, `${label}: expected an ApiError, got ${e && e.name}: ${e && e.message}`);
  assert.equal(e.message, 'Request timeout', `${label}: message`);
  assert.equal(e.status, undefined, `${label}: a timeout carries no HTTP status`);
};

const unhandled = [];
process.on('unhandledRejection', (reason) => { unhandled.push(reason); });

/* ====================================================== scenarios ====================================================== */

test('S1 headers never arrive (the double rejects on abort): ApiError "Request timeout" with no status, 1 call, 0 pending timers', async () => {
  const w = world(); w.signIn();
  w.respond = (call) => honourAbort(w, call);
  const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
  await settledWithin(w, t, 1500, 'S1');
  assert.equal(t.state, 'rejected');
  assertTimeout(w, t.error, 'S1');
  assert.equal(w.fetchCalls.length, 1);
  assert.equal(w.clock.pending(), 0, 'S1: pending timers');
});

test('S2 headers arrive, then the body never settles (the double honours abort): (a) JSON, (b) GET default = 1 call, (c) POST default = 1 call, (d) text', async () => {
  // (a) JSON body, retries: 0
  {
    const w = world(); w.signIn();
    w.respond = (call) => Promise.resolve(response({ json: () => honourAbort(w, call) }));
    const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
    await settledWithin(w, t, 1500, 'S2(a)');
    assert.equal(t.state, 'rejected'); assertTimeout(w, t.error, 'S2(a)');
    assert.equal(w.fetchCalls.length, 1, 'S2(a): calls');
    assert.equal(w.clock.pending(), 0, 'S2(a): pending timers');
  }
  // (b) retry policy, idempotent (revision 4): GET with no retries option; a timeout has no status, so it is not retried
  {
    const w = world(); w.signIn();
    w.respond = (call) => Promise.resolve(response({ json: () => honourAbort(w, call) }));
    const t = track(w.api.request('/mobile/x', { timeoutMs: 1000 }));
    await settledWithin(w, t, 1500, 'S2(b)');
    await w.clock.advance(10000); // room for any retry and backoff that must NOT happen
    assert.equal(t.state, 'rejected'); assertTimeout(w, t.error, 'S2(b)');
    assert.equal(w.fetchCalls.length, 1, 'S2(b): a GET whose body timed out is not retried (existing status-only rule)');
    assert.equal(w.clock.pending(), 0, 'S2(b): pending timers');
  }
  // (c) retry policy, non-idempotent: POST with no retries option
  {
    const w = world(); w.signIn();
    w.respond = (call) => Promise.resolve(response({ json: () => honourAbort(w, call) }));
    const t = track(w.api.request('/mobile/x', { method: 'POST', body: '{}', timeoutMs: 1000 }));
    await settledWithin(w, t, 1500, 'S2(c)');
    await w.clock.advance(10000);
    assert.equal(t.state, 'rejected'); assertTimeout(w, t.error, 'S2(c)');
    assert.equal(w.fetchCalls.length, 1, 'S2(c): calls');
    assert.equal(w.clock.pending(), 0, 'S2(c): pending timers');
  }
  // (d) text path: a text/plain success whose text() never settles
  {
    const w = world(); w.signIn();
    w.respond = (call) => Promise.resolve(response({ contentType: 'text/plain', text: () => honourAbort(w, call) }));
    const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
    await settledWithin(w, t, 1500, 'S2(d)');
    assert.equal(t.state, 'rejected'); assertTimeout(w, t.error, 'S2(d)');
    assert.equal(w.fetchCalls.length, 1, 'S2(d): calls');
    assert.equal(w.clock.pending(), 0, 'S2(d): pending timers');
  }
});

test('S3 the body completes before the timeout: (a) JSON payload, (b) text; timer cleared after the body, no abort, no abort listener left', async () => {
  {
    const w = world(); w.signIn();
    w.respond = () => Promise.resolve(response({ json: async () => ({ data: [1, 2, 3] }) }));
    const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
    await settledWithin(w, t, 0, 'S3(a)');
    assert.equal(t.state, 'resolved'); assert.deepEqual(t.value, { data: [1, 2, 3] });
    assert.equal(w.clock.pending(), 0, 'S3(a): pending timers straight after resolution');
    assert.equal(w.controllers.length, 1); assert.equal(w.controllers[0].signal.aborted, false, 'S3(a): no abort');
    assert.equal(w.liveListeners(), 0, 'S3(a): abort listeners left by api.ts');
  }
  {
    const w = world(); w.signIn();
    w.respond = () => Promise.resolve(response({ contentType: 'text/plain', text: async () => 'plain body' }));
    const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
    await settledWithin(w, t, 0, 'S3(b)');
    assert.equal(t.state, 'resolved'); assert.equal(t.value, 'plain body');
    assert.equal(w.clock.pending(), 0, 'S3(b): pending timers straight after resolution');
    assert.equal(w.controllers.length, 1); assert.equal(w.controllers[0].signal.aborted, false, 'S3(b): no abort');
    assert.equal(w.liveListeners(), 0, 'S3(b): abort listeners left by api.ts');
  }
});

test('S4 HTTP 409 whose error body completes: ApiError status 409, payload = body, message = payload.error, 0 pending timers', async () => {
  const w = world(); w.signIn();
  const body = { error: 'Conflict: already recorded', code: 'DUPLICATE' };
  w.respond = () => Promise.resolve(response({ status: 409, json: async () => body }));
  const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
  await settledWithin(w, t, 0, 'S4');
  assert.equal(t.state, 'rejected');
  assert.ok(t.error instanceof w.ApiError, 'S4: ApiError');
  assert.equal(t.error.status, 409);
  assert.deepEqual(asData(t.error.details), body);
  assert.equal(t.error.message, 'Conflict: already recorded');
  assert.equal(w.clock.pending(), 0, 'S4: pending timers');
});

test('S5 json() never settles and the double IGNORES abort: "Request timeout" at the deadline, no abort listener left, a late body changes nothing', async () => {
  const w = world(); w.signIn();
  const late = deferred();
  w.respond = () => Promise.resolve(response({ json: () => late.promise }));
  const before = unhandled.length;
  const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
  await settledWithin(w, t, 1500, 'S5');
  assert.equal(t.state, 'rejected'); assertTimeout(w, t.error, 'S5');
  assert.equal(w.liveListeners(), 0, 'S5: the abort listener is removed although the body read has not settled');
  late.resolve({ data: 'late' });
  await w.clock.advance(100);
  assert.equal(t.settlements, 1, 'S5: settled once'); assert.equal(t.state, 'rejected'); assertTimeout(w, t.error, 'S5 after the late body');
  assert.equal(unhandled.length, before, 'S5: no unhandled rejection');
});

test('S6 json() rejects with SyntaxError: ApiError with the parser message and no status, through the catch; not retried (1 call); 0 pending timers', async () => {
  const w = world(); w.signIn();
  w.respond = () => Promise.resolve(response({ json: () => Promise.reject(new w.realm.SyntaxError('Unexpected token < in JSON at position 0')) }));
  const t = track(w.api.request('/mobile/x', { timeoutMs: 1000 })); // GET, default retries
  await settledWithin(w, t, 0, 'S6');
  await w.clock.advance(10000);
  assert.equal(t.state, 'rejected');
  assert.ok(t.error instanceof w.ApiError, `S6: expected an ApiError, got ${t.error && t.error.name}`);
  assert.equal(t.error.message, 'Unexpected token < in JSON at position 0');
  assert.equal(t.error.status, undefined);
  assert.equal(w.fetchCalls.length, 1, 'S6: not retried');
  assert.equal(w.clock.pending(), 0, 'S6: pending timers');
});

test('S7 timer cleanup: (a) success, (b) HTTP 500, (c) fetch rejects "Network request failed" (and no abort fires later)', async () => {
  {
    const w = world(); w.signIn();
    w.respond = () => Promise.resolve(response({ json: async () => ({ ok: true }) }));
    const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
    await settledWithin(w, t, 0, 'S7(a)');
    assert.equal(t.state, 'resolved'); assert.equal(w.clock.pending(), 0, 'S7(a): pending timers');
  }
  {
    const w = world(); w.signIn();
    w.respond = () => Promise.resolve(response({ status: 500, json: async () => ({ error: 'boom' }) }));
    const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
    await settledWithin(w, t, 0, 'S7(b)');
    assert.equal(t.state, 'rejected'); assert.equal(t.error.status, 500); assert.equal(w.clock.pending(), 0, 'S7(b): pending timers');
  }
  {
    const w = world(); w.signIn();
    w.respond = () => Promise.reject(new w.realm.TypeError('Network request failed'));
    const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
    await settledWithin(w, t, 0, 'S7(c)');
    assert.equal(t.state, 'rejected'); assert.equal(t.error.message, 'Network request failed');
    assert.equal(w.clock.pending(), 0, 'S7(c): pending timers after a fetch rejection');
    await w.clock.advance(20000);
    assert.equal(w.controllers[0].signal.aborted, false, 'S7(c): no abort fires later');
  }
});

test('S8 two concurrent requests: A body stalls, B completes; B unaffected by A, A times out on its own, separate signals', async () => {
  const w = world(); w.signIn();
  w.respond = (call) => Promise.resolve(call.url.endsWith('/mobile/a') ? response({ json: () => honourAbort(w, call) }) : response({ json: async () => ({ who: 'B' }) }));
  const a = track(w.api.request('/mobile/a', { timeoutMs: 1000, retries: 0 }));
  const b = track(w.api.request('/mobile/b', { timeoutMs: 1000, retries: 0 }));
  await settledWithin(w, b, 0, 'S8 B');
  assert.equal(b.state, 'resolved'); assert.deepEqual(b.value, { who: 'B' });
  await settledWithin(w, a, 1500, 'S8 A');
  assert.equal(a.state, 'rejected'); assertTimeout(w, a.error, 'S8 A');
  const sa = w.fetchCalls.find((c) => c.url.endsWith('/mobile/a')).signal; const sb = w.fetchCalls.find((c) => c.url.endsWith('/mobile/b')).signal;
  assert.notEqual(sa, sb, 'S8: each attempt has its own signal');
  assert.equal(sa.aborted, true, 'S8: A aborted on its own timer');
  assert.equal(sb.aborted, false, "S8: B's signal is never aborted");
});

test('S9 api.login whose response body stalls: rejects "Request timeout" (1 call); no credential, marker or session change, even when the body arrives late', async () => {
  const w = world(); w.signIn('acct-OLD', 'AT-OLD', 'RT-OLD');
  const late = deferred();
  w.respond = () => Promise.resolve(response({ json: () => late.promise })); // ignores abort, like whatwg-fetch after resolving
  const state0 = w.api.getSessionState(); const account0 = w.api.getSessionAccountId();
  w.storeLog.length = 0; w.asyncLog.length = 0;
  const t = track(w.api.login('user@example.com', 'pw'));
  await settledWithin(w, t, 10500, 'S9');
  assert.equal(t.state, 'rejected'); assertTimeout(w, t.error, 'S9');
  assert.equal(w.fetchCalls.length, 1, 'S9: calls');
  const writes = () => w.storeLog.filter(([op, k]) => op !== 'get' && (k === 'auth_token' || k === 'refresh_token'));
  const markerWrites = () => w.asyncLog.filter(([op, k]) => op !== 'get' && k === MARKER);
  assert.deepEqual(writes(), [], 'S9: no credential write'); assert.deepEqual(markerWrites(), [], 'S9: no marker write or clear');
  assert.deepEqual(w.api.getSessionState(), state0, 'S9: session epoch and account unchanged'); assert.equal(w.api.getSessionAccountId(), account0);
  late.resolve({ token: 'AT-LATE', refreshToken: 'RT-LATE', user: { id: 'acct-LATE' } });
  await w.clock.advance(100);
  assert.deepEqual(writes(), [], 'S9: still no credential write after the late body'); assert.deepEqual(markerWrites(), []);
  assert.deepEqual(w.api.getSessionState(), state0, 'S9: still no session change'); assert.equal(w.tokens.get('auth_token'), 'AT-OLD');
});

test('S10 sign-in 1 times out as in S9, then sign-in 2 succeeds: only sign-in 2 is stored (once), epoch +2; sign-in 1 arriving late writes nothing', async () => {
  const w = world();
  const late1 = deferred();
  w.respond = (call) => Promise.resolve(call.n === 1 ? response({ json: () => late1.promise }) : response({ json: async () => ({ token: 'AT-2', refreshToken: 'RT-2', user: { id: 'acct-2' } }) }));
  const t1 = track(w.api.login('one@example.com', 'pw1'));
  await settledWithin(w, t1, 10500, 'S10 sign-in 1');
  assert.equal(t1.state, 'rejected'); assertTimeout(w, t1.error, 'S10 sign-in 1');
  w.storeLog.length = 0;
  const epochBefore2 = w.api.getSessionState().epoch;
  const t2 = track(w.api.login('two@example.com', 'pw2'));
  await settledWithin(w, t2, 0, 'S10 sign-in 2');
  assert.equal(t2.state, 'resolved', `S10: sign-in 2 ${t2.error && t2.error.message}`);
  const sets = (k) => w.storeLog.filter(([op, key]) => op === 'set' && key === k).length;
  assert.equal(w.tokens.get('auth_token'), 'AT-2'); assert.equal(w.tokens.get('refresh_token'), 'RT-2');
  assert.equal(sets('auth_token'), 1, 'S10: access token written once'); assert.equal(sets('refresh_token'), 1, 'S10: refresh token written once');
  assert.equal(w.api.getSessionState().epoch, epochBefore2 + 2, "S10: the epoch advanced by exactly sign-in 2's two steps");
  const state2 = w.api.getSessionState();
  late1.resolve({ token: 'AT-1-LATE', refreshToken: 'RT-1-LATE', user: { id: 'acct-1' } });
  await w.clock.advance(100);
  assert.equal(sets('auth_token'), 1, "S10: sign-in 1's late body writes nothing"); assert.equal(sets('refresh_token'), 1);
  assert.equal(w.tokens.get('auth_token'), 'AT-2'); assert.equal(w.tokens.get('refresh_token'), 'RT-2');
  assert.deepEqual(w.api.getSessionState(), state2, 'S10: no session change from the late body');
});

test('S11 text path read failure: 200 text/plain whose text() rejects "body stream failed": ApiError via the catch, one error event, not retried, 0 pending timers', async () => {
  const w = world(); w.signIn();
  w.respond = () => Promise.resolve(response({ contentType: 'text/plain', text: () => Promise.reject(new w.realm.Error('body stream failed')) }));
  const t = track(w.api.request('/mobile/x', { timeoutMs: 1000 })); // GET, default retries
  await settledWithin(w, t, 0, 'S11');
  await w.clock.advance(10000);
  assert.equal(t.state, 'rejected');
  assert.ok(t.error instanceof w.ApiError, `S11: expected an ApiError, got ${t.error && t.error.name}`);
  assert.equal(t.error.message, 'body stream failed'); assert.equal(t.error.status, undefined);
  assert.equal(w.errorEvents().length, 1, 'S11: one api_request_error event'); assert.equal(w.captured.length, 1, 'S11: one captureException');
  assert.equal(w.fetchCalls.length, 1, 'S11: not retried (ApiError with no status)');
  assert.equal(w.clock.pending(), 0, 'S11: pending timers');
});

test('S12 HTTP error-body stall: 500 whose json() and text() never settle (abort ignored): completes at the deadline, status 500, "HTTP 500", payload {error:""}', async () => {
  const w = world(); w.signIn();
  w.respond = () => Promise.resolve(response({ status: 500, json: never, text: never }));
  const t = track(w.api.request('/mobile/x', { timeoutMs: 1000, retries: 0 }));
  await settledWithin(w, t, 1500, 'S12');
  assert.equal(t.state, 'rejected');
  assert.ok(t.error instanceof w.ApiError, 'S12: ApiError');
  assert.equal(t.error.status, 500); assert.equal(t.error.message, 'HTTP 500'); assert.deepEqual(asData(t.error.details), { error: '' });
  assert.equal(w.fetchCalls.length, 1, 'S12: calls');
  assert.equal(w.clock.pending(), 0, 'S12: pending timers');
});

test('S13 HTTP error-body read failure: 500 whose json() and text() reject "stream reset": (a) POST default = 1 call, (b) GET default = 3 calls; status 500 and fallback kept', async () => {
  const failing = (w) => () => Promise.resolve(response({ status: 500, json: () => Promise.reject(new w.realm.Error('stream reset')), text: () => Promise.reject(new w.realm.Error('stream reset')) })); // C1
  {
    const w = world(); w.signIn();
    w.respond = failing(w);
    const t = track(w.api.request('/mobile/x', { method: 'POST', body: '{}' }));
    await settledWithin(w, t, 0, 'S13(a)');
    await w.clock.advance(10000);
    assert.equal(t.state, 'rejected');
    assert.ok(t.error instanceof w.ApiError, 'S13(a): ApiError');
    assert.equal(t.error.status, 500); assert.equal(t.error.message, 'HTTP 500'); assert.deepEqual(asData(t.error.details), { error: '' });
    assert.equal(w.fetchCalls.length, 1, 'S13(a): POST default: 1 call');
    assert.equal(w.clock.pending(), 0, 'S13(a): pending timers');
  }
  {
    const w = world(); w.signIn();
    w.respond = failing(w);
    const seen = [];
    w.api.addErrorInterceptor(({ error }) => { seen.push(error); });
    const t = track(w.api.request('/mobile/x'));
    await settledWithin(w, t, 10000, 'S13(b)'); // room for the two existing backoff sleeps
    assert.equal(t.state, 'rejected');
    assert.equal(w.fetchCalls.length, 3, 'S13(b): GET default: initial attempt plus 2 retries');
    assert.equal(seen.length, 3, 'S13(b): every attempt ended with an error');
    for (const e of seen) { assert.ok(e instanceof w.ApiError); assert.equal(e.status, 500); assert.equal(e.message, 'HTTP 500'); assert.deepEqual(asData(e.details), { error: '' }); }
    assert.equal(t.error, seen[2], 'S13(b): the final rejection is the last attempt\'s ApiError');
    assert.deepEqual(w.errorEvents().map((e) => [e.data.status, e.data.attempt]), [[500, 0], [500, 1], [500, 2]]);
    assert.equal(w.clock.pending(), 0, 'S13(b): pending timers after the last attempt and its backoff sleeps');
  }
});
