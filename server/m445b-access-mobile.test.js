/**
 * M4.4.5B access-control correction, mobile side: statement cache isolation between accounts, no cache after 401/403/404,
 * clearing at logout and account switch, and queue-ownership containment (account A's queued work is never sent as account B).
 * The mobile app has no UI test runner: the pure modules statementCache.ts and queueOwnership.ts are EXECUTED here (transpiled,
 * with an in-memory key-value store) and the wiring in AuthContext.tsx, api.ts and syncEngine.ts is guarded statically.
 * STATIC FILE: imports no database code (fs, path, vm, node:test, assert, typescript only), so it may be run directly.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8').replace(/\r/g, '');
const between = (text, from, to) => { const a = text.indexOf(from); assert.ok(a >= 0, `"${from}" not found`); const b = text.indexOf(to, a + from.length); assert.ok(b > a, `"${to}" not found after "${from}"`); return text.slice(a, b); };
const load = (...p) => { const ctx = { exports: {}, module: { exports: {} } }; vm.runInNewContext(ts.transpileModule(read(...p), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText, ctx); return ctx.exports; };
const plain = (x) => JSON.parse(JSON.stringify(x));
const mkKv = () => { const m = new Map(); return { m, getItem: async (k) => (m.has(k) ? m.get(k) : null), setItem: async (k, v) => { m.set(k, String(v)); }, removeItem: async (k) => { m.delete(k); }, getAllKeys: async () => [...m.keys()] }; };
const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const networkError = () => new Error('Network request failed');
const stmt = (tag) => ({ asOf: '2026-11-20T08:00:00.000Z', balance: { netBalance: 1 }, openInvoices: [{ id: tag, invoiceNo: `INV-${tag}`, outstanding: 5, status: 'OPEN' }] });
const fetchAs = (cache, kv, accountId, customerId, fetcher) => cache.fetchStatementWithCache({ kv, accountId, customerId, fetcher });

/* ======================= statement cache ======================= */
test('K1 cache key carries the account AND the customer; account B can never read account A\'s cached statement (offline)', async () => {
  const cache = load('services', 'statementCache.ts'); const kv = mkKv();
  const a = await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => stmt('A')); assert.equal(a.cached, false);
  assert.ok([...kv.m.keys()].some((k) => k.includes('acct-A') && k.includes('cust-1')), 'key has account and customer');
  await assert.rejects(fetchAs(cache, kv, 'acct-B', 'cust-1', async () => { throw networkError(); }), /Network request failed/, 'B offline: A\'s copy is not served');
  const again = await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => { throw networkError(); }); assert.equal(again.cached, true); assert.equal(again.statement.openInvoices[0].id, 'A');
});

test('K2 the cache is never served after HTTP 401, 403 or 404 (the entry is removed too); a later network failure finds nothing', async () => {
  const cache = load('services', 'statementCache.ts');
  for (const status of [401, 403, 404]) {
    const kv = mkKv(); await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => stmt('A'));
    await assert.rejects(fetchAs(cache, kv, 'acct-A', 'cust-1', async () => { throw httpError(status); }), (e) => e.status === status, `${status} must surface, not the cache`);
    assert.equal([...kv.m.keys()].filter((k) => k.startsWith('customerStatement:')).length, 0, `${status}: entry removed`);
    await assert.rejects(fetchAs(cache, kv, 'acct-A', 'cust-1', async () => { throw networkError(); }), /Network request failed/);
  }
});

test('K3 offline behaviour for the SAME account is kept: network failures and server (5xx) errors serve the account\'s own cached copy, labelled cached with its time', async () => {
  const cache = load('services', 'statementCache.ts');
  for (const failure of [networkError(), httpError(500), httpError(502), httpError(503), Object.assign(new Error('timeout of 15000ms exceeded'), {})]) {
    const kv = mkKv(); await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => stmt('A'));
    const r = await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => { throw failure; });
    assert.deepEqual([r.cached, r.asOf, r.statement.openInvoices[0].id], [true, '2026-11-20T08:00:00.000Z', 'A']);
  }
  const kv = mkKv(); await assert.rejects(fetchAs(cache, kv, 'acct-A', 'cust-9', async () => { throw networkError(); }), /Network request failed/, 'nothing cached: the error surfaces');
});

test('K4 other client errors (400, 409, 422, 429) are not answered from the cache either; without an account id nothing is stored or served', async () => {
  const cache = load('services', 'statementCache.ts'); const kv = mkKv(); await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => stmt('A'));
  for (const status of [400, 409, 422, 429]) await assert.rejects(fetchAs(cache, kv, 'acct-A', 'cust-1', async () => { throw httpError(status); }), (e) => e.status === status);
  const kv2 = mkKv(); const fresh = await fetchAs(cache, kv2, null, 'cust-1', async () => stmt('X')); assert.equal(fresh.cached, false); assert.equal(kv2.m.size, 0, 'no account: nothing stored');
  await assert.rejects(fetchAs(cache, kv2, null, 'cust-1', async () => { throw networkError(); }), /Network request failed/);
});

test('K5 logout clears every cached statement and ledger entry of every account and the legacy account-less keys, and nothing else', async () => {
  const cache = load('services', 'statementCache.ts'); const kv = mkKv();
  await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => stmt('A')); await fetchAs(cache, kv, 'acct-B', 'cust-2', async () => stmt('B'));
  kv.m.set('customerStatement:v1:cust-1', '{"legacy":true}'); kv.m.set('customerLedger:v2:acct-A:cust-1', '{}'); kv.m.set('last_sync_timestamp', '123'); kv.m.set('routeToday:v1', '{}');
  await cache.activateAccount(kv, 'acct-A'); await cache.deactivateAccount(kv);
  assert.deepEqual([...kv.m.keys()].sort(), ['last_sync_timestamp', 'routeToday:v1'], 'only unrelated keys remain');
});

test('K6 account switch: signing in as another account removes the previous account\'s figures BEFORE it is activated; the same account keeps its cache (legacy keys are always removed)', async () => {
  const cache = load('services', 'statementCache.ts'); const kv = mkKv();
  await cache.activateAccount(kv, 'acct-A'); await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => stmt('A'));
  await cache.activateAccount(kv, 'acct-A'); assert.equal((await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => { throw networkError(); })).cached, true, 'same account: cache kept');
  kv.m.set('customerStatement:v1:cust-1', '{}'); await cache.activateAccount(kv, 'acct-A'); assert.ok(!kv.m.has('customerStatement:v1:cust-1'));
  await cache.activateAccount(kv, 'acct-B'); assert.equal([...kv.m.keys()].filter((k) => k.startsWith('customerStatement:')).length, 0, 'A\'s entries gone before B is active');
  await assert.rejects(fetchAs(cache, kv, 'acct-B', 'cust-1', async () => { throw networkError(); }), /Network request failed/);
});

test('K7 the full sequence account A -> logout -> account B: B gets nothing of A\'s on a network failure, on 404 and on 403, and keeps only its own afterwards', async () => {
  const cache = load('services', 'statementCache.ts'); const kv = mkKv();
  await cache.activateAccount(kv, 'acct-A'); await fetchAs(cache, kv, 'acct-A', 'cust-1', async () => stmt('A'));
  await cache.deactivateAccount(kv); await cache.activateAccount(kv, 'acct-B');
  for (const failure of [networkError(), httpError(404), httpError(403), httpError(500)]) await assert.rejects(fetchAs(cache, kv, 'acct-B', 'cust-1', async () => { throw failure; }));
  await fetchAs(cache, kv, 'acct-B', 'cust-1', async () => stmt('B'));
  assert.equal((await fetchAs(cache, kv, 'acct-B', 'cust-1', async () => { throw networkError(); })).statement.openInvoices[0].id, 'B');
  // account B signs in on a device whose cache was never cleared at logout (older app version): activation removes it
  const dirty = mkKv(); dirty.m.set('customerStatement:v2:acct-A:cust-1', JSON.stringify(stmt('A'))); dirty.m.set('financialCache:activeAccount', 'acct-A');
  await cache.activateAccount(dirty, 'acct-B'); assert.equal([...dirty.m.keys()].filter((k) => k.startsWith('customerStatement:')).length, 0);
});

test('K8 wiring: login activates the account after storing it, logout deactivates after the tokens are removed, getStatement uses the account-scoped cache, no account-less cache key remains', () => {
  const auth = read('contexts', 'AuthContext.tsx'); const api = read('services', 'api.ts');
  assert.match(auth, /import \{ activateAccount, deactivateAccount \} from '\.\.\/services\/statementCache';/);
  const login = between(auth, 'const login = async', 'const logout = async');
  // C4.2 (A7): the profile is stored through the coordinator before the account is activated; both must be present (never vacuous)
  const storeAt = login.indexOf('profiles.write('); const activateAt = login.indexOf('activateAccount(AsyncStorage, response.user.id)');
  assert.ok(storeAt >= 0, 'login stores the profile through the coordinator'); assert.ok(activateAt >= 0, 'login activates the account');
  assert.ok(storeAt < activateAt, 'activation follows storing the new user');
  assert.ok(login.indexOf('activateAccount(') < login.indexOf('setUser(response.user)'), 'the previous account\'s cache is cleared before the new account is active');
  const logout = between(auth, 'const logout = async', 'const refreshUser = async');
  assert.match(logout, /deactivateAccount\(AsyncStorage\)/); assert.ok(logout.indexOf("deleteItemAsync('auth_token')") < logout.indexOf('deactivateAccount('));
  const getStatement = between(api, 'getStatement: async', 'getLedger:');
  assert.match(getStatement, /fetchStatementWithCache\(\{ kv: AsyncStorage, accountId, customerId, fetcher:/); assert.match(getStatement, /apiClient\.getSessionAccountId\(\)/); assert.doesNotMatch(getStatement, /auth_user/); // C4.2 (A2): bound session account
  assert.doesNotMatch(api, /customerStatement:v1/); assert.doesNotMatch(getStatement, /AsyncStorage\.(getItem|setItem)/, 'no direct cache access outside statementCache.ts');
});

test('K9 CustomerDetail keeps a customer-wide invoice count from the balance (the salesman list now holds only own invoices)', () => {
  assert.match(read('screens', 'customers', 'CustomerDetailScreen.tsx'), /statement\.balance\?\.openInvoiceCount \?\? statement\.openInvoices\?\.length \?\? 0/);
});

/* ======================= queue ownership ======================= */
test('Q1 ownership is recorded per request id: the signed-in account\'s items are "mine", another account\'s are "others", unstamped (older) items are "unknown"; nothing is mine without an account', async () => {
  const own = load('services', 'queueOwnership.ts'); const kv = mkKv();
  await own.stampOwner(kv, 'req-a1', 'acct-A'); await own.stampOwner(kv, 'req-a2', 'acct-A'); await own.stampOwner(kv, 'req-b1', 'acct-B');
  const asB = await own.resolveOwnership(kv, 'acct-B', ['req-a1', 'req-a2', 'req-b1', 'req-old']);
  assert.deepEqual([[...asB.mine], [...asB.others].sort(), [...asB.unknown]], [['req-b1'], ['req-a1', 'req-a2'], ['req-old']]);
  const none = await own.resolveOwnership(kv, null, ['req-a1', 'req-b1']); assert.equal(none.mine.size, 0, 'unknown account fails closed');
  await assert.rejects(own.stampOwner(kv, 'req-a1', 'acct-B'), /belongs to another account/, 'a request id cannot be re-assigned');
  await assert.rejects(own.stampOwner(kv, '', 'acct-A'));
});

test('Q2 account A\'s queued operations are NOT sent as account B: the processable set for B excludes A\'s and unknown items, A\'s items are untouched, and A gets them back after signing in again', async () => {
  const own = load('services', 'queueOwnership.ts'); const kv = mkKv(); const queue = ['a1', 'a2', 'b1', 'old'].map((k) => ({ requestKey: k, status: 'pending' }));
  for (const [k, who] of [['a1', 'acct-A'], ['a2', 'acct-A'], ['b1', 'acct-B']]) await own.stampOwner(kv, k, who);
  const processable = async (account) => { const o = await own.resolveOwnership(kv, account, queue.map((i) => i.requestKey)); return queue.filter((i) => o.mine.has(i.requestKey)).map((i) => i.requestKey); };
  assert.deepEqual(await processable('acct-B'), ['b1']); assert.deepEqual(await processable('acct-A'), ['a1', 'a2']); assert.deepEqual(await processable(null), []);
  assert.deepEqual(queue.map((i) => i.status), ['pending', 'pending', 'pending', 'pending'], 'nothing was changed, deleted or reassigned');
});

test('Q3 wiring in the sync engine: work is stamped BEFORE it is queued and refused when the account is unknown; only own items are processed, listed, retried, changed or discarded; held-back items are never mutated', () => {
  const engine = read('services', 'syncEngine.ts');
  const queue = between(engine, 'async queueSync(', 'await database.write(async () => {\n            await this.syncQueueCollection.create');
  assert.match(queue, /const accountId = await this\.currentAccountId\(\);/); assert.match(queue, /if \(!accountId\) throw new Error\(/); assert.match(queue, /await stampOwner\(AsyncStorage, requestId, accountId\);/);
  const pick = between(engine, 'private async getProcessableQueueItems()', 'private parsePayload(');
  assert.match(pick, /ownership\.mine\.has\(this\.requestKeyOf\(item\)\)/); assert.doesNotMatch(pick, /\.update\(|destroy|retryCount =|status =/, 'held-back items are not touched');
  assert.equal((engine.match(/this\.processQueueItem\(/g) || []).length, 1, 'the only caller of processQueueItem is the push loop');
  assert.match(between(engine, 'private async pushToServer()', 'private async processQueueItem('), /getProcessableQueueItems\(\)[\s\S]*for \(const item of itemsToProcess\)/);
  for (const method of ['async amendQueuedPayload(', 'async retryQueueItem(', 'async discardQueueItem(', 'async updateQueuedPayload(']) {
    const body = between(engine, method, '\n    }\n'); assert.match(body, /await this\.assertOwnItem\(item\);/, method);
  }
  assert.match(between(engine, 'async getQueueItems()', 'const enriched'), /ownership\.mine\.has/);
  assert.match(between(engine, 'private async assertOwnItem(', 'Query processable items'), /QUEUE_OWNED_BY_OTHER_ACCOUNT/);
  assert.doesNotMatch(read('services', 'queueOwnership.ts'), /destroy|\.update\(|removeItem/, 'ownership code never deletes or reassigns');
});

test('Q4 containment limits are explicit: no schema change (the local collections and sync_queue schema is unchanged), and no code deletes the local database or the queue at logout', () => {
  const schema = read('database', 'schema.ts'); assert.match(schema, /version: 2,/ /* v2 (2026-12-24) adds only promotions.rule_config, see essential-gaps-mobile.test.js */);
  const queueTable = between(schema, "name: 'sync_queue'", ']');
  assert.deepEqual([...queueTable.matchAll(/name: '(\w+)'/g)].map((m) => m[1]).slice(1), ['table_name', 'record_id', 'client_request_id', 'action', 'payload', 'status', 'retry_count', 'next_retry_at', 'last_attempt_at', 'error_message', 'created_at']);
  const auth = read('contexts', 'AuthContext.tsx'); assert.doesNotMatch(auth, /unsafeResetDatabase|destroyPermanently|clearSyncedItems|discardQueueItem/);
});
