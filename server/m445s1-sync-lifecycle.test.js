/**
 * M4.4.5B-S1 sync lifecycle hardening (test-first). STATIC FILE: it imports no database code (fs, path, vm, node:test, assert,
 * typescript only), so it may be run directly. It EXECUTES the pure mobile modules (transpiled) with fakes and controlled promises
 * (no real clocks, no network, no database) and guards the wiring of AuthContext, api.ts, syncEngine.ts, the callers and the
 * repositories statically. The mobile app has no UI test runner; nothing here renders a screen or touches a device.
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
const between = (text, from, to) => { const a = text.indexOf(from); assert.ok(a >= 0, `"${from}" not found`); const b = text.indexOf(to, a + from.length); assert.ok(b > a, `"${to}" not found after "${from}"`); return text.slice(a, b); };
const load = (...p) => { const ctx = { exports: {}, module: { exports: {} }, console, setTimeout, clearTimeout, Promise }; vm.runInNewContext(ts.transpileModule(read(...p), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText, ctx); return ctx.exports; };
const plain = (x) => JSON.parse(JSON.stringify(x));
const deferred = () => { let resolve; let reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };
const tick = () => new Promise((r) => setImmediate(r));
const mkKv = () => { const m = new Map(); return { m, getItem: async (k) => (m.has(k) ? m.get(k) : null), setItem: async (k, v) => { m.set(k, String(v)); } }; };

const engine = strip(read('services', 'syncEngine.ts')); const api = strip(read('services', 'api.ts')); const auth = strip(read('contexts', 'AuthContext.tsx'));

/* ======================= S1.3 account-bound requests (executed) ======================= */
test('B1 an Account A request is NEVER sent with Account B\'s token: the account switch between the ownership check and dispatch is caught, at both check points', async () => {
  const { SessionBinding, dispatchBound } = load('services', 'sessionBinding.ts'); const binding = new SessionBinding(); binding.setAccount('acct-A');
  const sent = [];
  // switch happens while the token is being read (after the first check, before dispatch)
  const readToken = async () => { await tick(); binding.invalidate(); binding.setAccount('acct-B'); return 'TOKEN-B'; };
  await assert.rejects(dispatchBound({ binding, boundAccountId: 'acct-A', readToken, send: async (t) => { sent.push(t); } }), (e) => e.code === 'ACCOUNT_CHANGED');
  assert.deepEqual(sent, [], 'nothing was sent');
  // switch happens in the request interceptors (after the token is read, immediately before dispatch)
  binding.invalidate(); binding.setAccount('acct-A');
  await assert.rejects(dispatchBound({ binding, boundAccountId: 'acct-A', readToken: async () => 'TOKEN-A', beforeSend: async () => { await tick(); binding.invalidate(); binding.setAccount('acct-B'); }, send: async (t) => { sent.push(t); } }), (e) => e.code === 'ACCOUNT_CHANGED');
  assert.deepEqual(sent, []);
  // switch happens before the request even starts
  await assert.rejects(dispatchBound({ binding, boundAccountId: 'acct-A', readToken: async () => 'T', send: async () => 'x' }), (e) => e.code === 'ACCOUNT_CHANGED');
});

test('B2 a bound request goes out only while the SAME session is active: normal dispatch, token refresh (same account), logout and re-login of the same account (new session) are distinguished', async () => {
  const { SessionBinding, dispatchBound } = load('services', 'sessionBinding.ts'); const binding = new SessionBinding(); binding.setAccount('acct-A');
  assert.equal(await dispatchBound({ binding, boundAccountId: 'acct-A', readToken: async () => 'TOKEN-A', send: async (t) => `sent:${t}` }), 'sent:TOKEN-A');
  binding.setAccount('acct-A'); assert.equal(binding.state().epoch, 1, 'setting the same account again is not a change (token refresh)');
  const captured = binding.state(); binding.invalidate(); binding.setAccount('acct-A');
  assert.equal(binding.isUnchanged(captured, 'acct-A'), false, 'logout and login of the same account is a new session: an old in-flight selection must not continue on it');
  assert.equal(await dispatchBound({ binding, boundAccountId: undefined, readToken: async () => 'T', send: async (t) => `unbound:${t}` }), 'unbound:T', 'unbound requests (login, refresh) are unaffected');
});

test('B3 no credentials appear in the error a blocked request raises', async () => {
  const { SessionBinding, dispatchBound } = load('services', 'sessionBinding.ts'); const binding = new SessionBinding(); binding.setAccount('acct-A');
  try { await dispatchBound({ binding, boundAccountId: 'acct-A', readToken: async () => { binding.invalidate(); return 'SECRET-TOKEN-VALUE'; }, send: async () => 'x' }); assert.fail('must throw'); } catch (e) { assert.equal(e.code, 'ACCOUNT_CHANGED'); assert.ok(!String(e.message).includes('SECRET'), e.message); assert.ok(!JSON.stringify({ message: e.message, code: e.code }).includes('SECRET')); }
});

test('B4 wiring in the API client: the session binding is invalidated BEFORE tokens change (login and clear), a bound request captures before reading the token and checks again immediately before fetch with nothing awaited in between', () => {
  assert.match(api, /import \{ SessionBinding[^}]*\} from '\.\/sessionBinding';/); assert.match(api, /private session = new SessionBinding\(\);/);
  const clear = between(api, 'private async clearSession()', 'private async setSessionTokens');
  assert.ok(clear.indexOf('this.session.invalidate();') >= 0 && clear.indexOf('this.session.invalidate();') < clear.indexOf('deleteItemAsync'), 'clear: invalidate first');
  const login = between(api, 'async login(email: string, password: string)', 'async getCurrentUser()');
  assert.ok(login.indexOf('this.session.invalidate();') >= 0 && login.indexOf('this.session.invalidate();') < login.indexOf('await this.setSessionTokens('), 'login: invalidate before the new tokens are stored');
  assert.match(api, /boundAccountId\?: string;/); assert.match(api, /boundAccountId: _bound/);
  const loop = between(api, 'for (let attempt = 0; attempt <= retries; attempt += 1) {', 'const response = await fetch(url');
  // M4.4.5B-S2.0b (approved anchor change): the token now comes from the session ticket (requestTicket), not from getAuthHeaders()
  const captureAt = loop.indexOf('const guard = this.session.capture(boundAccountId);'); const tokenAt = loop.indexOf('await this.requestTicket(');
  assert.ok(captureAt >= 0 && tokenAt > captureAt, 'capture before the token (session ticket) is obtained');
  const last = between(api, 'guard.assertUnchanged();\n        const controller', 'const response = await fetch(url');
  assert.doesNotMatch(last, /await /, 'no await between the final check and the dispatch');
  assert.match(api, /async ensureSessionAccount\(/); assert.match(api, /setSessionAccount\(/); assert.match(api, /getSessionState\(/); assert.match(api, /isSessionUnchanged\(/);
});

/* ======================= S1.1 / S1.2 run account and per-item ownership (executed) ======================= */
test('A1 the submission verdict: every item is checked against the run account, the live session and its own stamp; unknown or other-account items are never ok', async () => {
  const { evaluateSubmission, stampOwner, ownerOf } = load('services', 'queueOwnership.ts'); const kv = mkKv();
  await stampOwner(kv, 'req-a', 'acct-A'); await stampOwner(kv, 'req-b', 'acct-B');
  const verdict = async (key, run, session) => plain(evaluateSubmission({ runAccountId: run, sessionAccountId: session, owner: await ownerOf(kv, key) }));
  assert.deepEqual(await verdict('req-a', 'acct-A', 'acct-A'), { ok: true });
  assert.deepEqual(await verdict('req-a', 'acct-A', 'acct-B'), { ok: false, reason: 'ACCOUNT_CHANGED' }, 'the session moved away from the run account');
  assert.deepEqual(await verdict('req-a', 'acct-A', null), { ok: false, reason: 'ACCOUNT_CHANGED' }, 'signed out');
  assert.deepEqual(await verdict('req-b', 'acct-A', 'acct-A'), { ok: false, reason: 'OWNED_BY_OTHER_ACCOUNT' });
  assert.deepEqual(await verdict('req-legacy', 'acct-A', 'acct-A'), { ok: false, reason: 'OWNER_UNKNOWN' }, 'unstamped legacy items are never submitted');
});

test('A2 a run is bound to the account it started with; a new run cannot start while one is active or while logout is pending; the run handle is immutable', () => {
  const { SyncRunGate } = load('services', 'syncLifecycle.ts'); const gate = new SyncRunGate();
  const run = gate.tryStart('acct-A'); assert.ok(run); assert.equal(run.accountId, 'acct-A');
  assert.throws(() => { 'use strict'; run.accountId = 'acct-B'; }, TypeError); assert.equal(run.accountId, 'acct-A');
  assert.equal(gate.tryStart('acct-A'), null, 'no overlapping runs'); run.finish(); assert.ok(gate.tryStart('acct-A'));
  assert.equal(gate.tryStart(''), null, 'no run without an account id');
});

test('A3 the push loop contract: before EVERY item (the first included) the account and ownership are verified; a failed check marks nothing, changes nothing, stops the run', () => {
  const push = between(engine, 'private async pushToServer()', 'private async processQueueItem(');
  assert.match(push, /for \(const item of itemsToProcess\)/); assert.match(push, /if \(run\.shouldStop\(\)\) break;/);
  assert.match(push, /=== 'abort'/); assert.match(push, /break;/);
  const proc = between(engine, 'private async processQueueItem(', 'const result = await this.executeSyncAction(');
  const check = proc.indexOf('evaluateSubmission('); const mark = proc.indexOf("i.status = 'syncing'");
  assert.ok(check >= 0 && mark > check, 'the verdict is computed BEFORE the item is marked syncing');
  const guard = between(proc, 'evaluateSubmission(', 'const attemptAt');
  assert.match(guard, /if \(!verdict\.ok\)/); assert.match(guard, /return 'abort';/);
  assert.doesNotMatch(guard, /\.update\(|retryCount|errorMessage|payload|clientRequestId =|status =/, 'an ownership abort writes nothing');
  assert.match(engine, /executeSyncAction\(item\.tableName, item\.action, payload, item\.recordId, clientRequestId, run\.accountId\)/);
});

test('A4 a request refused at dispatch because the account changed puts the item back EXACTLY as it was (status, last attempt, no retry count) and stops the run', () => {
  const body = between(engine, 'private async processQueueItem(', 'private async executeSyncAction(');
  const changed = between(body, "details?.code === 'ACCOUNT_CHANGED'", 'const isConflict = this.isBusinessConflict(error);');
  assert.match(changed, /i\.status = 'pending'/); assert.match(changed, /i\.lastAttemptAt = previousAttemptAt/); assert.doesNotMatch(changed, /retryCount|payload|clientRequestId/);
  assert.match(changed, /return 'abort';/);
  assert.match(engine, /const previousAttemptAt = item\.lastAttemptAt;/);
});

test('A5 every network call of the push stage is bound to the run account', () => {
  const exec = between(engine, 'private async executeSyncAction(', 'async queueSync(');
  const calls = (exec.match(/apiClient\.request\(/g) || []).length; const bound = (exec.match(/boundAccountId: accountId/g) || []).length;
  assert.ok(calls >= 4, `calls found: ${calls}`); assert.equal(bound, calls, 'each apiClient.request in executeSyncAction carries boundAccountId');
  assert.match(exec, /clientRequestId: string, accountId: string\)/);
});

/* ======================= S1.4 pull stage ======================= */
test('C1 the pull stage is bound to the run account and checks the session again before it writes anything', () => {
  const pull = between(engine, 'private async pullFromServer()', 'private async pushToServer()');
  assert.match(pull, /const run = this\.requireRun\(\);/); assert.match(pull, /const sessionState = apiClient\.getSessionState\(\);/);
  assert.ok((pull.match(/this\.assertRunSession\(sessionState, run\)/g) || []).length >= 4, 'checks before the token use, after each fetch before writing, before pruning, before cached route');
  const writes = between(pull, 'const bootstrap = await fetchJSON', 'await Promise.all([');
  assert.match(writes, /this\.assertRunSession\(sessionState, run\)/, 'the check sits between the fetch and the repository writes');
  assert.match(engine, /private assertRunSession\(state: SessionState, run: RunHandle\)/);
  assert.match(engine, /ACCOUNT_CHANGED/);
});

test('C2 an account change stops a run quietly (queue preserved, no error state, no write of the old response), same-account behaviour untouched', () => {
  const sync = between(engine, 'async sync(): Promise<void> {', 'private async pullFromServer()');
  assert.match(sync, /ACCOUNT_CHANGED/); assert.match(sync, /Account changed/); assert.match(sync, /return;/);
  assert.match(engine, /await this\.pullFromServer\(\);[\s\S]*await this\.pushToServer\(\);/, 'pull then push order unchanged');
  assert.match(sync, /setSyncStatus\(\{ phase: 'ok'/);
});

/* ======================= S1.5 logout wait-then-stop (executed with controlled promises) ======================= */
const gateWith = () => { const { SyncRunGate } = load('services', 'syncLifecycle.ts'); return new SyncRunGate(); };
const sleeper = () => { const waits = []; return { waits, sleep: (ms) => { const d = deferred(); waits.push({ ms, ...d }); return d.promise; } }; };

test('D1 idle logout does not wait and does not hang; logout marks pending so no new run can start', async () => {
  const gate = gateWith(); const s = sleeper();
  assert.equal(await gate.stopForLogout({ graceMs: 10000, settleMs: 60000, sleep: s.sleep }), 'idle'); assert.equal(s.waits.length, 0, 'no timer started when idle');
  assert.equal(gate.isLogoutPending(), true); assert.equal(gate.tryStart('acct-A'), null, 'no new run while logout is pending');
  gate.endLogout(); assert.ok(gate.tryStart('acct-A'));
});

test('D2 a run that finishes inside the 10 s grace period is awaited, no stop is requested', async () => {
  const gate = gateWith(); const s = sleeper(); const run = gate.tryStart('acct-A');
  const result = gate.stopForLogout({ graceMs: 10000, settleMs: 60000, sleep: s.sleep }); await tick();
  assert.equal(s.waits[0].ms, 10000); assert.equal(run.shouldStop(), false, 'not stopped during the grace period');
  run.finish(); assert.equal(await result, 'finished'); assert.equal(run.shouldStop(), false);
});

test('D3 after the grace period a graceful stop is requested for the next item boundary; the in-flight request settles; credentials may be cleared only after that', async () => {
  const gate = gateWith(); const s = sleeper(); const run = gate.tryStart('acct-A'); const events = [];
  const inFlight = deferred(); const worker = (async () => { for (const item of ['i1', 'i2', 'i3']) { if (run.shouldStop()) { events.push(`stopped before ${item}`); break; } events.push(`start ${item}`); await inFlight.promise; events.push(`settled ${item}`); inFlight.promise = new Promise(() => {}); } run.finish(); })();
  const logout = gate.stopForLogout({ graceMs: 10000, settleMs: 60000, sleep: s.sleep }).then((r) => { events.push(`logout:${r}`); return r; }); await tick();
  assert.deepEqual(events, ['start i1']); assert.equal(run.shouldStop(), false);
  s.waits[0].resolve(); await tick(); assert.equal(run.shouldStop(), true, 'stop requested after the grace period'); assert.deepEqual(events, ['start i1'], 'logout does not complete while the request is in flight');
  inFlight.resolve(); await worker; assert.equal(await logout, 'stopped');
  assert.deepEqual(events, ['start i1', 'settled i1', 'stopped before i2', 'logout:stopped'], 'no later item started; logout completed only after the in-flight request settled');
});

test('D4 if the in-flight request never settles within the settle limit, logout is REFUSED (reported as timeout) and nothing is cleared; the pending flag can be released', async () => {
  const gate = gateWith(); const s = sleeper(); const run = gate.tryStart('acct-A');
  const result = gate.stopForLogout({ graceMs: 10000, settleMs: 60000, sleep: s.sleep }); await tick(); s.waits[0].resolve(); await tick(); assert.equal(s.waits[1].ms, 60000);
  s.waits[1].resolve(); assert.equal(await result, 'timeout'); assert.equal(run.shouldStop(), true, 'the stop request is retained');
  gate.endLogout(); assert.equal(gate.isLogoutPending(), false); run.finish();
});

test('D5 repeated logout requests are safe: a second stopForLogout while the first waits does not start a second run or lose the stop request', async () => {
  const gate = gateWith(); const s = sleeper(); const run = gate.tryStart('acct-A');
  const first = gate.stopForLogout({ graceMs: 10000, settleMs: 60000, sleep: s.sleep }); const second = gate.stopForLogout({ graceMs: 10000, settleMs: 60000, sleep: s.sleep }); await tick();
  s.waits.forEach((w) => w.resolve()); await tick(); assert.equal(run.shouldStop(), true); run.finish();
  assert.deepEqual([await first, await second].map((x) => (x === 'finished' || x === 'stopped' ? 'done' : x)), ['done', 'done']); assert.equal(gate.tryStart('acct-A'), null, 'still pending until endLogout');
});

test('D6 wiring in the auth context: logout stops the run BEFORE any token is cleared or the server is called, refuses (clears nothing) on timeout, is re-entrant; login waits for an unfinished logout; the UI is told', () => {
  const logout = between(auth, 'const logout = ', 'const refreshUser = ');
  assert.match(logout, /if \(logoutInFlight\.current\) return logoutInFlight\.current;/);
  const stop = logout.indexOf('stopForLogout('); assert.ok(stop >= 0);
  for (const later of ["authAPI.logout()", "deleteItemAsync('auth_token')", 'removePushTokenFromServer()', 'deactivateAccount(']) assert.ok(logout.indexOf(later) > stop, `${later} after the stop`);
  assert.match(logout, /=== 'timeout'/); assert.ok(logout.indexOf("=== 'timeout'") < logout.indexOf('authAPI.logout()'), 'timeout aborts before anything is cleared');
  assert.match(logout, /endLogout\(\)/); assert.match(logout, /setLoggingOut\(true\)/); assert.match(logout, /setLoggingOut\(false\)/);
  const login = between(auth, 'const login = async', 'const logout = ');
  assert.match(login, /await logoutInFlight\.current/); assert.ok(login.indexOf('await logoutInFlight.current') < login.indexOf('authAPI.login('), 'login cannot start before logout has finished');
  assert.match(login, /setSessionAccount\(response\.user\.id\)/); assert.match(auth, /loggingOut: boolean;/);
  const profile = read('screens', 'profile', 'ProfileScreen.tsx'); assert.match(profile, /loggingOut/); assert.match(profile, /testID="logout-waiting"/);
});

test('D7 the sync engine exposes the lifecycle: runs go through the gate, logout stops them, the grace and settle limits are the approved 10 s and a bounded settle wait', () => {
  assert.match(engine, /stopForLogout\(\) \{/); assert.match(engine, /endLogout\(\)/); assert.match(engine, /isLogoutPending\(\)/);
  assert.match(engine, /graceMs: 10_000/); assert.match(engine, /settleMs: 60_000/);
  const sync = between(engine, 'async sync(): Promise<void> {', 'private async pullFromServer()');
  assert.match(sync, /this\.gate\.isLogoutPending\(\)/); assert.match(sync, /this\.gate\.tryStart\(accountId\)/); assert.match(sync, /run\.finish\(\)/); assert.match(sync, /ensureSessionAccount\(\)/);
  assert.doesNotMatch(sync, /await apiClient\.hasSession\(\)[\s\S]*await storage\.getItemAsync\('auth_user'\)/);
});

/* ======================= S1.6 atomic queueing (executed with fakes + static wiring) ======================= */
const world = () => {
  const w = { records: [], queue: [], stamps: new Map(), session: 'acct-A', fail: false, prepared: 0, order: [] };
  w.ports = {
    sessionAccountId: async () => w.session, newRequestId: (t) => `${t}:generated-${w.queue.length + 1}`,
    stamp: async (id, acct) => { w.order.push('stamp'); w.stamps.set(id, acct); },
    findExisting: async (id) => w.queue.find((q) => q.requestId === id) || null,
    commit: async (requestId, accountId, build) => {
      w.order.push('commit'); if (w.session !== accountId) { const e = new Error('account changed'); e.code = 'ACCOUNT_CHANGED'; throw e; }
      const { recordId, models } = await build(); w.prepared += 1; if (w.fail) throw new Error('batch failed'); // the real batch is all-or-nothing: nothing below runs on failure
      w.records.push(...models); w.queue.push({ requestId, recordId, accountId }); return recordId;
    }
  };
  return w;
};
const buildOf = (w, id = 'rec-1') => async () => ({ recordId: id, models: [{ id, kind: 'collection' }] });

test('E1 unknown account: nothing is prepared, stamped or written, and the caller gets a clear error', async () => {
  const { queueRecordAtomically } = load('services', 'atomicQueue.ts'); const w = world(); w.session = null;
  await assert.rejects(queueRecordAtomically(w.ports, { tableName: 'collections', action: 'create', payload: { a: 1 }, build: buildOf(w) }), (e) => e.code === 'NO_ACCOUNT' && /Sign in again/.test(e.message));
  assert.deepEqual([w.records.length, w.queue.length, w.stamps.size, w.prepared, w.order], [0, 0, 0, 0, []]);
});

test('E2 success: one business record and one queue row with the SAME request id and payload, stamped with the account BEFORE the transaction', async () => {
  const { queueRecordAtomically } = load('services', 'atomicQueue.ts'); const w = world();
  const r = await queueRecordAtomically(w.ports, { tableName: 'collections', action: 'create', payload: { amount: 5 }, clientRequestId: 'collections:fixed', build: buildOf(w) });
  assert.deepEqual(plain(r), { requestId: 'collections:fixed', recordId: 'rec-1', created: true });
  assert.deepEqual([w.records.length, w.queue.length], [1, 1]); assert.equal(w.stamps.get('collections:fixed'), 'acct-A'); assert.deepEqual(w.order, ['stamp', 'commit']);
  const generated = await queueRecordAtomically(w.ports, { tableName: 'orders', action: 'create', payload: { clientRequestId: 'orders:from-payload' }, build: buildOf(w, 'rec-2') }); assert.equal(generated.requestId, 'orders:from-payload', 'the payload\'s own request id is kept');
  const made = await queueRecordAtomically(w.ports, { tableName: 'visits', action: 'create', payload: {}, build: buildOf(w, 'rec-3') }); assert.match(made.requestId, /^visits:generated-/);
});

test('E3 a failed transaction leaves NO business record and NO queue row; the stamp it wrote is an unused marker that owns nothing, and a retry cannot duplicate', async () => {
  const { queueRecordAtomically } = load('services', 'atomicQueue.ts'); const w = world(); w.fail = true;
  await assert.rejects(queueRecordAtomically(w.ports, { tableName: 'collections', action: 'create', payload: {}, clientRequestId: 'collections:retry', build: buildOf(w) }), /batch failed/);
  assert.deepEqual([w.records.length, w.queue.length], [0, 0]); assert.equal(w.stamps.get('collections:retry'), 'acct-A', 'crash window: the stamp exists but there is no queue row, so it owns nothing');
  w.fail = false; const again = await queueRecordAtomically(w.ports, { tableName: 'collections', action: 'create', payload: {}, clientRequestId: 'collections:retry', build: buildOf(w) });
  assert.equal(again.created, true); assert.deepEqual([w.records.length, w.queue.length], [1, 1]);
  const dup = await queueRecordAtomically(w.ports, { tableName: 'collections', action: 'create', payload: {}, clientRequestId: 'collections:retry', build: buildOf(w, 'rec-9') });
  assert.deepEqual(plain(dup), { requestId: 'collections:retry', recordId: 'rec-1', created: false }); assert.deepEqual([w.records.length, w.queue.length], [1, 1], 'repeated invocation with the same request id creates nothing more');
});

test('E4 an account change between the account check and the transaction aborts it: nothing written, the stamp is not reassigned', async () => {
  const { queueRecordAtomically } = load('services', 'atomicQueue.ts'); const w = world(); const orig = w.ports.stamp; w.ports.stamp = async (id, acct) => { await orig(id, acct); w.session = 'acct-B'; };
  await assert.rejects(queueRecordAtomically(w.ports, { tableName: 'orders', action: 'create', payload: {}, build: buildOf(w) }), (e) => e.code === 'ACCOUNT_CHANGED');
  assert.deepEqual([w.records.length, w.queue.length], [0, 0]); assert.ok([...w.stamps.values()].every((v) => v === 'acct-A'));
});

test('E5 the engine commits the business records and the queue row in ONE WatermelonDB batch, re-checks the account inside the writer, and never creates a record outside it', () => {
  const q = between(engine, 'async queueWithRecords(', 'async amendQueuedPayload(');
  assert.match(q, /queueRecordAtomically\(/); assert.match(q, /database\.write\(async \(\) => \{/);
  assert.equal((q.match(/database\.batch\(/g) || []).length, 1, 'exactly one batch'); assert.match(q, /database\.batch\(\.\.\.models, queueRow\)/);
  assert.match(q, /queueRow = this\.syncQueueCollection\.prepareCreate\(/); assert.doesNotMatch(q, /\.create\(/, 'only prepareCreate inside the batch');
  assert.match(q, /ACCOUNT_CHANGED/); assert.match(engine, /import \{ queueRecordAtomically \} from '\.\/atomicQueue';/);
  const plainQueue = between(engine, 'async queueSync(', 'async queueWithRecords(');
  assert.match(plainQueue, /await stampOwner\(AsyncStorage, requestId, accountId\);/);
});

test('E6 the callers use the atomic helper instead of write-then-queue: collection, order, return, settlement, visit, customer create and update, CreateOrderScreen', () => {
  for (const [name, re] of [['createCollection', /queueWithRecords\(\{[\s\S]*tableName: 'collections'/], ['createOrder', /queueWithRecords\(\{[\s\S]*tableName: 'orders'/], ['createReturn', /queueWithRecords\(\{[\s\S]*tableName: 'sales_returns'/], ['submitSettlement', /queueWithRecords\(\{[\s\S]*tableName: 'settlements'/], ['visitCheckIn', /queueWithRecords\(\{[\s\S]*tableName: 'customer_visits'/], ['createCustomer', /queueWithRecords\(\{[\s\S]*tableName: 'customers'[\s\S]*action: 'create'/], ['updateCustomer', /queueWithRecords\(\{[\s\S]*tableName: 'customers'[\s\S]*action: 'update'/]]) assert.match(api, re, name);
  assert.doesNotMatch(api, /getFieldOpsRepo\(\)\.(createCollection|createReturn|createSettlement|startVisit)\(/); assert.doesNotMatch(api, /getOrderRepo\(\)\.create\(/); assert.doesNotMatch(api, /getCustomerRepo\(\)\.(create|update)\(/);
  assert.deepEqual([...api.matchAll(/syncEngine\.queueSync\(([^,]+),/g)].map((m) => m[1]), ["'orders'"], 'the only plain queueSync left is the queue-only order update');
  const screen = strip(read('screens', 'orders', 'CreateOrderScreen.tsx'));
  assert.doesNotMatch(screen, /orderRepo\.create\(/); assert.match(screen, /syncEngine\.queueWithRecords\(\{/); assert.doesNotMatch(screen, /syncEngine\.queueSync\(/);
  assert.ok(screen.indexOf('queueWithRecords(') < screen.indexOf('productRepo.reserveStock('), 'stock is reserved only after the order and its queue row exist');
  const stock = strip(read('services', 'stockOps.ts')); assert.match(stock, /syncEngine\.queueSync\(table, clientRequestId, 'create', payload, clientRequestId\)/); assert.doesNotMatch(stock, /Repository|database\.write/, 'stock operations have no local business record: queue-only, already stamped before the row exists');
});

test('E7 visit check-out verifies queue ownership BEFORE it changes the local visit (no half-applied check-out)', () => {
  const out = between(api, 'async visitCheckOut(', 'export const apiClient');
  assert.match(out, /await syncEngine\.assertOwnQueuedRequest\(payload\.visitId\);/); assert.ok(out.indexOf('assertOwnQueuedRequest(') < out.indexOf('completeVisit('));
  assert.match(engine, /async assertOwnQueuedRequest\(/);
});

test('E8 the repositories build records with prepareCreate / prepareUpdate for the atomic batch (no nested writers, nothing awaited); the old create methods are still present', () => {
  const ops = strip(read('repositories', 'FieldOperationsRepository.ts')); const orders = strip(read('repositories', 'OrderRepository.ts')); const customers = strip(read('repositories', 'CustomerRepository.ts'));
  const regions = [['ops', between(ops, 'prepareCollection(', 'async createCollection(')], ['orders', between(orders, 'prepareOrder(', 'async create(')], ['customers', between(customers, 'prepareCustomer(', 'async create(')]];
  for (const m of ['prepareCollection', 'prepareReturn', 'prepareVisit', 'prepareSettlement']) assert.ok(ops.includes(`${m}(`), m);
  assert.ok(orders.includes('prepareOrder(')); assert.ok(customers.includes('prepareCustomer(') && customers.includes('prepareCustomerUpdate('));
  for (const [name, body] of regions) { assert.match(body, /prepareCreate\(|prepareUpdate\(/, name); assert.doesNotMatch(body, /database\.write|database\.batch|await /, `${name}: the prepare methods only build records`); }
  for (const m of ['async createCollection(', 'async createReturn(', 'async startVisit(', 'async createSettlement(']) assert.ok(ops.includes(m), m);
  assert.ok(orders.includes('async create(') && customers.includes('async update('));
});

/* ======================= S1.7 queue state and confidentiality ======================= */
test('F1 display states: queued, in progress, failed, conflict, server-confirmed for the own account; held for another account; held with unknown owner; counts never carry other accounts\' details', () => {
  const { queueDisplayState } = load('services', 'queueOwnership.ts');
  const cases = [['pending', 'mine', 'queued'], ['syncing', 'mine', 'in_progress'], ['failed', 'mine', 'failed'], ['conflict', 'mine', 'conflict'], ['synced', 'mine', 'server_confirmed'], ['pending', 'other', 'held_other_account'], ['failed', 'other', 'held_other_account'], ['pending', 'unknown', 'held_unknown_owner'], ['synced', 'unknown', 'held_unknown_owner'], ['syncing', 'other', 'held_other_account']];
  for (const [status, owner, expected] of cases) assert.equal(queueDisplayState(status, owner), expected, `${status}/${owner}`);
});

test('F2 wiring: status and summaries are scoped to the signed-in account; other accounts appear only as generic counts; no invented "sent but unconfirmed" state', () => {
  assert.match(engine, /heldOtherAccount: number;/); assert.match(engine, /heldUnknownOwner: number;/); assert.match(engine, /displayState: /);
  const status = between(engine, 'async getStatus(): Promise<SyncStatus>', 'async getPendingVanSaleQuantities()');
  assert.match(status, /classifyOwnership\(\)/); assert.match(status, /ownership\.mine\.has/); assert.doesNotMatch(status, /\.query\(Q\.where\('status', 'pending'\)\)\.fetchCount\(\)/, 'no unscoped count of everyone\'s items');
  const summary = between(engine, 'async getUnsyncedSummary()', 'async getStatus(): Promise<SyncStatus>');
  assert.match(summary, /ownership\.mine\.has/); assert.match(summary, /heldOtherAccount/); assert.match(summary, /heldUnknownOwner/);
  const list = between(engine, 'async getQueueItems()', 'async retryQueueItem(');
  assert.match(list, /displayState: queueDisplayState\(/); assert.match(list, /ownership\.mine\.has/);
  assert.doesNotMatch(engine, /sent_unconfirmed|sentUnconfirmed|SENT_UNCONFIRMED/i, 'a persisted "sent but unconfirmed" state cannot be determined reliably and is not invented');
});

test('F3 scope limits: no schema change, no server file, no change to retry policy constants, payload building or request ids', () => {
  const schema = strip(read('database', 'schema.ts')); assert.match(schema, /version: 2,/ /* v2 (2026-12-24) adds only promotions.rule_config, see essential-gaps-mobile.test.js */);
  assert.match(engine, /const MAX_RETRIES = 5;/); assert.match(engine, /const BASE_RETRY_DELAY_MS = 30_000;/); assert.match(engine, /const MAX_RETRY_DELAY_MS = 30 \* 60 \* 1000;/);
  assert.match(api, /const clientRequestId = collectionData\.clientRequestId \|\| createClientRequestId\('collections'\);/);
  assert.match(engine, /payload: \{ \.\.\.payload, clientRequestId \}/);
});
