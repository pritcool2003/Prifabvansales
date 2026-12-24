/**
 * M4.4.5B-S1 corrective pass: every authenticated request of the synchronisation PULL stays bound to the account the run started with,
 * including the van-stock request. STATIC FILE (imports no database code: fs, path, vm, node:test, assert, typescript only).
 *
 * These tests EXECUTE the real mobile modules (api.ts, syncEngine.ts, stockOps.ts, sessionBinding.ts, ...) in a vm with a small
 * module loader. Only the platform edges are faked: React Native, AsyncStorage, the secure token store, WatermelonDB, the
 * repositories and the network (`fetch`). The session switch is injected at exact points with controlled promises (no real timers),
 * and the fake network records the Authorization header of every request, so "nothing was sent with Account B's token" is
 * observed on the wire, not inferred from a string in the source.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');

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

/** A complete fake device: token store, AsyncStorage, database, repositories and network, plus the real mobile modules on top. */
function world() {
  const w = { fetchCalls: [], statuses: [], queue: [], writes: [], tokens: new Map(), asyncMem: new Map(), prunes: 0, hooks: {}, repoCalls: [] };
  const silent = { log() {}, warn() {}, error() {}, info() {} };
  const storage = { getItemAsync: async (k) => { if (k === 'auth_token' && w.hooks.onTokenRead) await w.hooks.onTokenRead(); return w.tokens.has(k) ? w.tokens.get(k) : null; }, setItemAsync: async (k, v) => { w.tokens.set(k, v); }, deleteItemAsync: async (k) => { w.tokens.delete(k); } };
  const asyncStorage = { getItem: async (k) => (w.asyncMem.has(k) ? w.asyncMem.get(k) : null), setItem: async (k, v) => { w.writes.push(k); w.asyncMem.set(k, String(v)); }, removeItem: async (k) => { w.asyncMem.delete(k); }, getAllKeys: async () => [...w.asyncMem.keys()] };
  const match = (row, cond) => !cond || cond.col !== 'status' || (cond.val && cond.val.notEq !== undefined ? row.status !== cond.val.notEq : row.status === cond.val);
  const collection = (name) => ({ query: (cond) => ({ fetch: async () => (name === 'sync_queue' ? w.queue : []).filter((r) => match(r, cond)), fetchCount: async () => 0 }), find: async () => { throw new Error('not found'); }, prepareCreate: () => ({}) });
  const database = { get: collection, write: async (fn) => fn(), batch: async () => undefined };
  const repo = (name, extra = {}) => { const C = class { async syncFromServer(items) { w.repoCalls.push(`${name}.syncFromServer(${(items || []).length})`); } }; Object.assign(C.prototype, extra); return C; };
  const body = (url) => {
    if (url.includes('/api/sync/bootstrap')) return { entities: { products: [], customers: [], orders: [], prices: { customerPrices: [] }, promotions: [] }, hasMore: false, pagination: {} };
    if (url.includes('/api/mobile/van-stock')) return { data: [{ productId: 'P1', batchKey: null, quantity: 5, product: { name: 'Water' } }, { productId: 'P2', batchKey: 'B7', batchNumber: 'B7', expiryDate: '2027-01-01', quantity: 3, product: { name: 'Juice' } }, { productId: 'P3', quantity: 0, product: { name: 'Empty' } }] };
    if (url.includes('/api/mobile/route/today')) return { data: [{ id: 'stop-1' }, { id: 'stop-2' }] };
    if (url.includes('/api/sync/push')) return { results: [{ status: 'synced', resource: { id: 'srv-1' } }] };
    return {};
  };
  const fetch = async (url, init = {}) => {
    const call = { url, auth: init.headers && init.headers.Authorization };
    w.fetchCalls.push(call);
    if (w.hooks.networkError && w.hooks.networkError(url)) throw new Error('Network request failed');
    const payload = body(url);
    if (w.hooks.afterResponse) await w.hooks.afterResponse(url);
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload, text: async () => JSON.stringify(payload) };
  };
  const overrides = {
    __console: silent, __fetch: fetch,
    'react-native': { Platform: { OS: 'ios' } },
    '@react-native-async-storage/async-storage': { default: asyncStorage },
    '@nozbe/watermelondb': { Q: { where: (col, val) => ({ col, val }), notEq: (v) => ({ notEq: v }) } },
    'utils/storage': { default: storage }, 'utils/runtime': { isExpoGo: false },
    'services/observability': { captureException() {}, trackEvent() {}, setUserContext() {} },
    'services/syncStatus': { notifySessionExpired() {}, setSyncStatus: (p) => { w.statuses.push(p); } },
    'services/apiSecurity': { assertSecureApiUrl() {}, API_BASE_URL_VALUE: 'https://api.test' },
    'services/offlineNumbers': { nextTemporaryDocumentNumber: async () => 'SO-1' },
    'database/index': { database }, 'database/models/SyncQueue': { SyncQueue: class {} },
    'repositories/ProductRepository': { ProductRepository: repo('products') },
    'repositories/OrderRepository': { OrderRepository: repo('orders') },
    'repositories/CustomerPricingRepository': { CustomerPricingRepository: repo('prices') },
    'repositories/PromotionRepository': { PromotionRepository: repo('promotions') },
    'repositories/CustomerRepository': { CustomerRepository: repo('customers', { pruneNotIn: async () => { w.prunes += 1; if (w.hooks.onPrune) await w.hooks.onPrune(); return 0; } }) },
  };
  const loader = makeLoader(overrides);
  w.api = loader.load('services/api.ts').apiClient; w.engine = loader.load('services/syncEngine.ts').syncEngine; w.stockOps = loader.load('services/stockOps.ts');
  w.signIn = (id, token) => { w.api.invalidateSessionAccount(); w.tokens.set('auth_token', token); w.tokens.set('auth_user', JSON.stringify({ id })); w.api.setSessionAccount(id); };
  w.signIn('acct-A', 'TOKEN-A');
  w.sentWith = (token) => w.fetchCalls.filter((c) => c.auth === `Bearer ${token}`).map((c) => c.url);
  w.urls = () => w.fetchCalls.map((c) => c.url.replace('https://api.test', '').split('?')[0]);
  w.addQueueItem = (key, owner) => {
    const item = { id: `row-${key}`, tableName: 'orders', recordId: `rec-${key}`, clientRequestId: key, action: 'create', payload: JSON.stringify({ a: 1, clientRequestId: key }), status: 'pending', retryCount: 0, nextRetryAt: undefined, lastAttemptAt: undefined, errorMessage: undefined, createdAt: new Date(2026, 0, 1), updated: 0, update: async function (fn) { this.updated += 1; fn(this); } };
    w.queue.push(item); if (owner) w.asyncMem.set(`queueOwner:v1:${key}`, owner); return item;
  };
  w.queueSnapshot = () => JSON.stringify(w.queue.map(({ id, tableName, recordId, clientRequestId, action, payload, status, retryCount, nextRetryAt, lastAttemptAt, errorMessage, updated }) => ({ id, tableName, recordId, clientRequestId, action, payload, status, retryCount, nextRetryAt, lastAttemptAt, errorMessage, updated })));
  return w;
}
const lastMessage = (w) => w.statuses.map((s) => s.message).filter(Boolean).pop() || '';
const isAccountChanged = (e) => e && (e.code === 'ACCOUNT_CHANGED' || (e.details && e.details.code === 'ACCOUNT_CHANGED'));

/* ============================ Test 1 and 5: normal request, existing behaviour ============================ */
test('V1 a normal run as Account A: bootstrap, van stock and route all go out with Account A\'s token, and the van-stock snapshot is stored exactly as before', async () => {
  const w = world(); await w.engine.sync();
  assert.deepEqual(w.urls(), ['/api/sync/bootstrap', '/api/mobile/van-stock', '/api/mobile/route/today']);
  assert.equal(w.fetchCalls.length, w.sentWith('TOKEN-A').length, 'every request of the pull carried the run account\'s token'); assert.deepEqual(w.sentWith('TOKEN-B'), []);
  assert.deepEqual(JSON.parse(w.asyncMem.get('vanStockSnapshot:v1')), [
    { key: 'P1:NO_BATCH', productId: 'P1', productName: 'Water', batchKey: 'NO_BATCH', quantity: 5 },
    { key: 'P2:B7', productId: 'P2', productName: 'Juice', batchKey: 'B7', batchNumber: 'B7', expiryDate: '2027-01-01', quantity: 3 }], 'cache format and the zero-quantity filter are unchanged');
  assert.ok(w.asyncMem.has('routeToday:v1')); assert.ok(w.asyncMem.has('last_sync_timestamp')); assert.equal(lastMessage(w), 'Synchronised');
  assert.equal(w.statuses.filter((s) => s.counts).pop().counts.vanStockLines, 2);
});

test('V2 existing van-stock behaviour for the SAME account is unchanged: an unbound call and a bound call both serve the cached snapshot after a plain network failure, and the response is mapped identically', async () => {
  const w = world(); const fresh = await w.stockOps.loadVanLines(); assert.equal(fresh.fromCache, false); assert.equal(fresh.lines.length, 2);
  w.hooks.networkError = (url) => url.includes('van-stock');
  const unbound = await w.stockOps.loadVanLines(); const bound = await w.stockOps.loadVanLines({ boundAccountId: 'acct-A' });
  for (const r of [unbound, bound]) { assert.equal(r.fromCache, true); assert.equal(r.lines.length, 2); assert.equal(r.lines[0].productName, 'Water'); }
  const w2 = world(); w2.hooks.networkError = () => true; await assert.rejects(w2.stockOps.loadVanLines({ boundAccountId: 'acct-A' }), /Network/, 'nothing cached: the (normalised) network error surfaces as before');
});

/* ============================ Test 2: switch before dispatch ============================ */
test('V3 Account B\'s token is NEVER used for Account A\'s van-stock request: a switch while the token is being read is refused, nothing goes out, the cache is not served and not overwritten', async () => {
  const w = world(); w.asyncMem.set('vanStockSnapshot:v1', JSON.stringify([{ key: 'OLD', productId: 'OLD', productName: 'old', batchKey: 'NO_BATCH', quantity: 1 }]));
  w.hooks.onTokenRead = async () => { w.hooks.onTokenRead = null; w.signIn('acct-B', 'TOKEN-B'); }; // B signs in exactly while A's request reads its token
  await assert.rejects(w.stockOps.loadVanLines({ boundAccountId: 'acct-A' }), isAccountChanged);
  assert.deepEqual(w.fetchCalls, [], 'no request was sent at all'); assert.deepEqual(w.sentWith('TOKEN-B'), []);
  assert.equal(JSON.parse(w.asyncMem.get('vanStockSnapshot:v1'))[0].key, 'OLD', 'the refusal neither served nor replaced the snapshot');
  assert.ok(!w.writes.includes('vanStockSnapshot:v1'), 'nothing was written');
});

// M4.4.5B-S2.0b (approved change, D-1): this used to be a control that demonstrated the original defect (an UNBOUND request leaving with
// Account B's token). Since S2.0b every non-authentication request is bound to the session it started in, so the same switch is now refused.
// V1 still proves that the harness observes the real token on the wire.
test('V4 D-1: an UNBOUND request whose session switches while its credentials are being read is refused with ACCOUNT_CHANGED; nothing is dispatched with Account B\'s token', async () => {
  const w = world(); w.hooks.onTokenRead = async () => { w.hooks.onTokenRead = null; w.signIn('acct-B', 'TOKEN-B'); };
  await assert.rejects(w.stockOps.loadVanLines(), isAccountChanged); // unbound, as the pull used to call it
  assert.deepEqual(w.sentWith('TOKEN-B'), [], 'no request left with the other account\'s token');
  assert.deepEqual(w.fetchCalls, [], 'nothing was dispatched at all');
});

// M4.4.5B-S2.0b (approved change): the van-stock request no longer reads its token from the store (it reuses the run's session ticket), so
// the switch is injected in a request interceptor instead: after the request has taken its credentials, before it is dispatched.
test('V5 in a full run the engine passes the run account to the van-stock request: a switch while the van-stock request is being prepared is refused before dispatch and the run stops cleanly', async () => {
  const w = world(); w.addQueueItem('orders:req-1', 'acct-A'); w.addQueueItem('orders:legacy', null);
  const before = w.queueSnapshot();
  let switched = false;
  w.api.addRequestInterceptor(({ url }) => { if (!switched && url.includes('/mobile/van-stock')) { switched = true; w.signIn('acct-B', 'TOKEN-B'); } });
  await w.engine.sync(); // must not throw: an account change ends the run quietly
  assert.equal(switched, true, 'the account switch happened inside the van-stock request, before its dispatch');
  assert.deepEqual(w.urls(), ['/api/sync/bootstrap'], 'van stock was refused; neither the route nor the push was requested'); assert.deepEqual(w.sentWith('TOKEN-B'), []);
  assert.ok(!w.writes.includes('vanStockSnapshot:v1') && !w.writes.includes('routeToday:v1') && !w.writes.includes('last_sync_timestamp'), 'no later pull write and no "last sync" stamp');
  assert.match(lastMessage(w), /Account changed/); assert.equal(w.queueSnapshot(), before, 'no queue item was modified: no retry count, request id, payload or status change');
  assert.ok(w.queue.every((q) => q.updated === 0));
});

/* ============================ Test 3: epoch change, same account ============================ */
test('V6 an older run cannot dispatch its van-stock request after a new session of the SAME account was established (epoch), and nothing later runs', async () => {
  const w = world(); w.hooks.onPrune = async () => { w.hooks.onPrune = null; w.signIn('acct-A', 'TOKEN-A2'); }; // logout and login of the same account while the run is between stages
  await w.engine.sync();
  assert.deepEqual(w.urls(), ['/api/sync/bootstrap'], 'no van-stock request for the older run'); assert.deepEqual(w.sentWith('TOKEN-A2'), []);
  assert.ok(!w.writes.includes('vanStockSnapshot:v1')); assert.match(lastMessage(w), /Account changed/);
});

test('V7 at the request level the epoch is enforced too: a bound request whose session is replaced while it waits is refused even though the account id is the same', async () => {
  const w = world(); w.hooks.onTokenRead = async () => { w.hooks.onTokenRead = null; w.signIn('acct-A', 'TOKEN-A2'); };
  await assert.rejects(w.stockOps.loadVanLines({ boundAccountId: 'acct-A' }), isAccountChanged); assert.deepEqual(w.fetchCalls, []);
});

/* ============================ Test 4: the pull stops safely ============================ */
test('V8 a refusal inside the route stage (formerly swallowed by a log-only catch) now stops the run: no write of the old response, no push, queue untouched', async () => {
  const w = world(); w.addQueueItem('orders:req-2', 'acct-A'); const before = w.queueSnapshot();
  w.hooks.afterResponse = async (url) => { if (url.includes('/api/mobile/van-stock')) w.signIn('acct-B', 'TOKEN-B'); }; // the account changes while the van-stock response is in flight
  await w.engine.sync();
  assert.ok(!w.writes.includes('vanStockSnapshot:v1'), 'the van-stock response of A is not written once the account changed');
  assert.ok(!w.urls().includes('/api/mobile/route/today'), 'the route is not requested'); assert.ok(!w.urls().includes('/api/sync/push'), 'nothing is pushed');
  assert.ok(!w.writes.includes('routeToday:v1')); assert.equal(w.queueSnapshot(), before); assert.match(lastMessage(w), /Account changed/);
});

test('V9 a bootstrap response that arrives after the account changed is never written (existing S1 protection stays intact)', async () => {
  const w = world(); w.hooks.afterResponse = async (url) => { if (url.includes('/api/sync/bootstrap')) w.signIn('acct-B', 'TOKEN-B'); };
  await w.engine.sync(); assert.deepEqual(w.repoCalls, [], 'no repository write'); assert.deepEqual(w.urls(), ['/api/sync/bootstrap']); assert.match(lastMessage(w), /Account changed/);
});

/* ============================ audit of the request graph ============================ */
test('V10 request graph of the pull (audit): exactly three network requests are reachable and every one is bound to the run account', () => {
  const engine = fs.readFileSync(path.join(SRC, 'services', 'syncEngine.ts'), 'utf8').replace(/\r/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const stock = fs.readFileSync(path.join(SRC, 'services', 'stockOps.ts'), 'utf8').replace(/\r/g, '');
  const pull = engine.slice(engine.indexOf('private async pullFromServer()'), engine.indexOf('private async pushToServer()'));
  assert.equal((pull.match(/fetch\(/g) || []).length, 1, 'one raw fetch helper (bootstrap and route), preceded by a session assertion');
  assert.match(pull, /const fetchJSON = async \(endpoint: string\) => \{\s*this\.assertRunSession\(sessionState, run\);\s*const res = await fetch\(/);
  assert.deepEqual([...pull.matchAll(/fetchJSON\(`?'?([^'`)?]+)/g)].map((m) => m[1]), ['/api/sync/bootstrap', '/api/mobile/route/today']);
  assert.equal((pull.match(/loadVanLines\(/g) || []).length, 1); assert.match(pull, /loadVanLines\(\{ boundAccountId: run\.accountId, beforeWrite: \(\) => this\.assertRunSession\(sessionState, run\) \}\)/);
  assert.doesNotMatch(pull, /apiClient\.request\(/, 'no other client request in the pull');
  assert.match(stock, /apiClient\.request\('\/mobile\/van-stock', \{ boundAccountId: options\.boundAccountId \}\)/);
  assert.equal((pull.match(/if \(this\.isAccountChanged\(e\)\) throw e;/g) || []).length, 2, 'both log-only catch blocks rethrow an account change');
  const guarded = pull.slice(pull.indexOf("setSyncStatus({ step: 'Van stock and route' })"));
  const beforeCall = guarded.slice(0, guarded.indexOf('const van = await'));
  const lastAssertion = beforeCall.lastIndexOf('this.assertRunSession(sessionState, run);');
  assert.ok(lastAssertion >= 0, 'a session assertion precedes the van-stock request');
  assert.doesNotMatch(beforeCall.slice(lastAssertion), /await /, 'nothing is awaited between the final session assertion and the van-stock request');
});

test('V11 scope limits: the van-stock API contract, the cache key and format, and the other callers of loadVanLines are unchanged', () => {
  const stock = fs.readFileSync(path.join(SRC, 'services', 'stockOps.ts'), 'utf8').replace(/\r/g, '');
  assert.match(stock, /const SNAPSHOT_KEY = 'vanStockSnapshot:v1';/); assert.match(stock, /const lines = rows\.map\(toLine\)\.filter\(\(l: VanLine\) => l\.quantity !== 0\);/); assert.match(stock, /await AsyncStorage\.setItem\(SNAPSHOT_KEY, JSON\.stringify\(lines\)\);/);
  assert.match(stock, /export async function loadVanLines\(options: \{ boundAccountId\?: string; beforeWrite\?: \(\) => void \} = \{\}\)/);
  for (const f of [['screens', 'stock', 'StockScreens.tsx'], ['services', 'api.ts']]) assert.match(fs.readFileSync(path.join(SRC, ...f), 'utf8'), /loadVanLines\(\)/, `${f.join('/')} still calls it unbound (foreground, user-driven)`);
  assert.match(fs.readFileSync(path.join(SRC, 'database', 'schema.ts'), 'utf8'), /version: 2,/ /* v2 (2026-12-24) adds only promotions.rule_config, see essential-gaps-mobile.test.js */);
});
