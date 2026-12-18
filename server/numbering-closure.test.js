/**
 * M4.3G: focused closure tests for the CUST and ST series (customer codes, van transfers), route-shadowing guard.
 * Runs in the per-file scratch database (and can be pointed at a restored copy of vansales: DATABASE_URL=... node --test).
 * Real API process for HTTP; in-process calls where a failure must be injected.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const inv = require('./services/inventoryService');
const auditService = require('./services/auditService');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');
const { startApi, caller, login } = require('./test-api');

const run = `nc${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const range = (n, from = 0) => Array.from({ length: n }, (_, i) => from + i);
const fmtC = (n) => `CUST-${String(n).padStart(4, '0')}`;
const fmtST = (n) => `ST-${String(n).padStart(5, '0')}`;
const quiet = async (fn) => { const log = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = log; } };
const serie = async (type) => db.prisma.documentSeries.findFirst({ where: { type, branch: 'MAIN', active: true } });
const creds = {}; let srv; let call; let tokens = {}; let salesA; let salesB; let product;

const mkUser = async (key, role) => {
  const email = `${uniq(key)}@example.com`; const password = `Pw-${run}-Aa1!`;
  const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 10), name: key, role } });
  creds[key] = { email, password, id: u.id }; return u;
};

test.before(async () => {
  await db.initializeData();
  await quiet(() => seedDocumentSeries({ apply: true })); // idempotent: no-op where ST and CUST already exist (e.g. a restored copy of vansales)
  await mkUser('admin', 'ADMIN'); await mkUser('supervisor', 'SUPERVISOR');
  salesA = await mkUser('salesA', 'SALESMAN'); salesB = await mkUser('salesB', 'SALESMAN');
  for (const s of [salesA, salesB]) await db.prisma.van.create({ data: { plateNumber: uniq('VAN'), salesmanId: s.id } });
  product = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'Closure product', price: 10, stockQuantity: 0 } });
  await db.prisma.vanStock.create({ data: { salesmanId: salesA.id, productId: product.id, batchKey: 'NO_BATCH', quantity: 500 } });
  srv = await startApi(); call = caller(srv);
  for (const k of ['admin', 'supervisor']) tokens[k] = await login(call, creds[k].email, creds[k].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

/* ------------------------------------------------------------------ route shadowing */
const mountPath = (layer) => { const m = String(layer.regexp.source).match(/^\^((?:\\\/[^\\\/()?]+)+)/); return m ? m[1].replace(/\\\//g, '/') : ''; };
const collect = (stack, prefix = '') => {
  const out = [];
  for (const layer of stack) {
    if (layer.route && typeof layer.route.path === 'string') { for (const m of Object.keys(layer.route.methods)) out.push({ method: m.toUpperCase(), path: prefix + layer.route.path }); }
    else if (layer.name === 'router' && layer.handle && layer.handle.stack) out.push(...collect(layer.handle.stack, prefix + mountPath(layer)));
  }
  return out;
};
/** A later route is shadowed when an earlier route of the same method has a ":param" where the later one has a literal (same length, every other segment matching). */
const findShadowed = (routes) => {
  const shadowed = [];
  for (let j = 0; j < routes.length; j++) for (let i = 0; i < j; i++) {
    const a = routes[i]; const b = routes[j]; if (a.method !== b.method) continue;
    const sa = a.path.split('/'); const sb = b.path.split('/'); if (sa.length !== sb.length) continue;
    let paramVsLiteral = false; let ok = true;
    for (let k = 0; k < sa.length && ok; k++) { if (sa[k] === sb[k]) continue; if (sa[k].startsWith(':') && !sb[k].startsWith(':')) { paramVsLiteral = true; continue; } if (sa[k].startsWith(':') && sb[k].startsWith(':')) continue; ok = false; }
    if (ok && paramVsLiteral) shadowed.push({ method: b.method, shadowedRoute: b.path, by: a.path });
  }
  return shadowed;
};

test('route shadowing guard: the detector flags the historical defect shape, and no route in the live app is shadowed by an earlier :param route', () => {
  const historical = findShadowed([{ method: 'GET', path: '/api/customers/:id' }, { method: 'GET', path: '/api/customers/generate-code' }]);
  assert.deepEqual(historical, [{ method: 'GET', shadowedRoute: '/api/customers/generate-code', by: '/api/customers/:id' }], 'the detector would have caught the M4.3F defect');
  assert.deepEqual(findShadowed([{ method: 'GET', path: '/api/customers/generate-code' }, { method: 'GET', path: '/api/customers/:id' }]), [], 'the right order is not flagged');
  assert.deepEqual(findShadowed([{ method: 'GET', path: '/api/a/:id' }, { method: 'POST', path: '/api/a/x' }]), [], 'different methods never shadow');
  const app = require('./index'); const routes = collect((app._router || app.router).stack);
  assert.ok(routes.length > 300, `the walker found the routes (${routes.length})`);
  assert.ok(routes.some((r) => r.method === 'GET' && r.path === '/api/customers/generate-code'), 'generate-code is registered');
  assert.ok(routes.some((r) => r.method === 'PUT' && r.path === '/api/van-transfers/:id/approve'), 'mounted routers are walked with their prefix');
  const live = findShadowed(routes);
  assert.deepEqual(live, [], `shadowed routes: ${JSON.stringify(live)}`);
});

/* ------------------------------------------------------------------ customer codes */
test('HTTP: GET /api/customers/generate-code is reachable (not captured by /:id) and reserves consecutive CUST codes', async () => {
  const n = (await serie('CUST')).nextNo;
  const g1 = await call('GET', '/api/customers/generate-code', tokens.admin); const g2 = await call('GET', '/api/customers/generate-code', tokens.admin);
  assert.deepEqual([g1.status, g1.body.customerCode], [200, fmtC(n)]); assert.deepEqual([g2.status, g2.body.customerCode], [200, fmtC(n + 1)]);
  assert.equal((await serie('CUST')).nextNo, n + 2, 'generating reserves the number (a generated but unused code is a gap by design)');
});

test('HTTP: a customer created without a code gets the next CUST code; 20 simultaneous creations get unique consecutive codes', { timeout: 120000 }, async () => {
  const n = (await serie('CUST')).nextNo;
  const one = await call('POST', '/api/customers', tokens.admin, { name: 'Closure Customer 1' });
  assert.equal(one.status, 201, JSON.stringify(one.body)); assert.equal(one.body.customerCode, fmtC(n));
  const before = await db.prisma.customer.count();
  const res = await Promise.all(range(20).map((i) => call('POST', '/api/customers', tokens.admin, { name: `Closure Customer ${i + 2}` })));
  assert.deepEqual(res.map((r) => r.status), Array(20).fill(201), JSON.stringify(res.filter((r) => r.status !== 201).slice(0, 2)));
  assert.deepEqual(res.map((r) => r.body.customerCode).sort(), range(20, n + 1).map(fmtC).sort(), 'unique and consecutive');
  assert.equal(await db.prisma.customer.count(), before + 20); assert.equal((await serie('CUST')).nextNo, n + 21);
});

test('rollback: a failed create (code collides with an existing manual code) reserves nothing; the supported admin fix (PATCH /api/series) unblocks it', { timeout: 60000 }, async () => {
  const s = await serie('CUST'); const n = s.nextNo;
  const manual = await call('POST', '/api/customers', tokens.admin, { name: 'Manual Code Customer', customerCode: fmtC(n) }); assert.equal(manual.status, 201, 'an explicit code is accepted and does not touch the series');
  assert.equal((await serie('CUST')).nextNo, n);
  const customers = await db.prisma.customer.count();
  const blocked = await call('POST', '/api/customers', tokens.admin, { name: 'Blocked By Collision' });
  // Takeover 2026-12-18: the collision is reported as 409 DUPLICATE_CUSTOMER naming the remedy (was an opaque HTTP 500).
  assert.equal(blocked.status, 409, 'the next code collides with the manual one: the create fails');
  assert.equal(blocked.body.code, 'DUPLICATE_CUSTOMER'); assert.match(blocked.body.error, /PATCH \/api\/series/, 'the response names the supported remedy');
  assert.equal(await db.prisma.customer.count(), customers, 'no partial customer'); assert.equal((await serie('CUST')).nextNo, n, 'the reservation was rolled back with the failed create (so the series stays blocked until moved)');
  const fix = await call('PATCH', `/api/series/${s.id}`, tokens.admin, { next_no: n + 1 }); assert.equal(fix.status, 200, JSON.stringify(fix.body));
  const ok = await call('POST', '/api/customers', tokens.admin, { name: 'Unblocked' }); assert.equal(ok.status, 201); assert.equal(ok.body.customerCode, fmtC(n + 1));
});

test('duplicate-request behaviour (customers): without a key the same body twice creates two customers; with a clientRequestId the retry replays the first customer', async () => {
  const body = { name: 'Duplicate Request Customer', phone: '+971500000000' };
  const a = await call('POST', '/api/customers', tokens.admin, body); const b = await call('POST', '/api/customers', tokens.admin, body);
  assert.deepEqual([a.status, b.status], [201, 201]); assert.notEqual(a.body.customerCode, b.body.customerCode); assert.notEqual(a.body.id, b.body.id);
  // Takeover 2026-12-18: POST /api/customers honours clientRequestId / Idempotency-Key.
  const keyed = { ...body, name: 'Keyed Customer', clientRequestId: `closure-cust-${Date.now()}` };
  const before = await db.prisma.customer.count();
  const k1 = await call('POST', '/api/customers', tokens.admin, keyed); const k2 = await call('POST', '/api/customers', tokens.admin, keyed);
  assert.deepEqual([k1.status, k2.status, k2.body.id === k1.body.id, k2.body.customerCode === k1.body.customerCode, (await db.prisma.customer.count()) - before], [201, 201, true, true, 1]);
});

/* ------------------------------------------------------------------ van transfers (ST) */
const vtBody = (qty = 1, extra = {}) => ({ fromSalesmanId: salesA.id, toSalesmanId: salesB.id, reason: 'closure test', items: [{ productId: product.id, quantity: qty }], ...extra });
const vanQty = async (salesmanId) => (await db.prisma.vanStock.findMany({ where: { salesmanId, productId: product.id } })).reduce((a, r) => a + r.quantity, 0);

test('HTTP: 20 simultaneous van transfers get unique consecutive ST numbers from the ST series; one item each; no stock moved at creation', { timeout: 120000 }, async () => {
  const n = (await serie('ST')).nextNo; const [a0, b0] = [await vanQty(salesA.id), await vanQty(salesB.id)]; const docs = await db.prisma.vanTransfer.count();
  const res = await Promise.all(range(20).map(() => call('POST', '/api/van-transfers', tokens.admin, vtBody(1))));
  assert.deepEqual(res.map((r) => r.status), Array(20).fill(201), JSON.stringify(res.filter((r) => r.status !== 201).slice(0, 2)));
  assert.deepEqual(res.map((r) => r.body.transferNumber).sort(), range(20, n).map(fmtST).sort(), 'unique and consecutive');
  for (const r of res) { assert.equal(r.body.status, 'PENDING'); assert.equal(r.body.items.length, 1); }
  assert.equal(await db.prisma.vanTransfer.count(), docs + 20); assert.equal((await serie('ST')).nextNo, n + 20);
  assert.deepEqual([await vanQty(salesA.id), await vanQty(salesB.id)], [a0, b0], 'creating a transfer moves no stock');
});

test('HTTP: rejected van-transfer requests leave no document and consume no number', async () => {
  const n = (await serie('ST')).nextNo; const docs = await db.prisma.vanTransfer.count();
  const same = await call('POST', '/api/van-transfers', tokens.admin, vtBody(1, { toSalesmanId: salesA.id }));
  const empty = await call('POST', '/api/van-transfers', tokens.admin, vtBody(1, { items: [] }));
  const zero = await call('POST', '/api/van-transfers', tokens.admin, vtBody(0));
  const noTo = await call('POST', '/api/van-transfers', tokens.admin, { fromSalesmanId: salesA.id, items: [{ productId: product.id, quantity: 1 }] });
  assert.deepEqual([same.status, same.body.code], [400, 'SAME_VAN']); assert.deepEqual([empty.status, empty.body.code], [400, 'ITEMS_REQUIRED']);
  assert.deepEqual([zero.status, zero.body.code], [400, 'INVALID_QUANTITY']); assert.deepEqual([noTo.status, noTo.body.code], [400, 'SALESMAN_REQUIRED']);
  assert.equal((await serie('ST')).nextNo, n, 'no number consumed'); assert.equal(await db.prisma.vanTransfer.count(), docs);
});

test('rollback: 20 simultaneous van transfers where every second one fails after the document exists: no partial documents, committed numbers consecutive, counter advances only for them', { timeout: 120000 }, async () => {
  const n = (await serie('ST')).nextNo; const docs = await db.prisma.vanTransfer.count(); const items = await db.prisma.vanTransferItem.count();
  const original = auditService.record; let calls = 0;
  auditService.record = async (...args) => { calls += 1; if (calls % 2 === 0) throw new Error('injected failure after the document was created'); return original.apply(auditService, args); };
  let results;
  try { results = await Promise.allSettled(range(20).map(() => inv.createVanTransfer(vtBody(1), { userId: creds.admin.id, role: 'ADMIN' }))); } finally { auditService.record = original; }
  const ok = results.filter((r) => r.status === 'fulfilled'); const bad = results.filter((r) => r.status === 'rejected');
  const unexpected = bad.filter((r) => !/injected failure/.test(r.reason.message)); assert.equal(unexpected.length, 0, 'unexpected: ' + unexpected.slice(0, 3).map((r) => `${r.reason.code || ''} ${String(r.reason.message).split('\n').pop()}`).join(' | '));
  assert.equal(ok.length, 10); assert.equal(bad.length, 10);
  assert.deepEqual(ok.map((r) => r.value.transferNumber).sort(), range(10, n).map(fmtST).sort(), 'committed numbers consecutive and unique');
  assert.equal(await db.prisma.vanTransfer.count(), docs + 10); assert.equal(await db.prisma.vanTransferItem.count(), items + 10, 'no orphan lines'); assert.equal((await serie('ST')).nextNo, n + 10);
});

test('lifecycle: approve once, complete exactly once under 5 simultaneous requests, stock moves once, replays and early completion refused', { timeout: 120000 }, async () => {
  const created = await call('POST', '/api/van-transfers', tokens.admin, vtBody(3)); assert.equal(created.status, 201); const id = created.body.id;
  const early = await call('PUT', `/api/van-transfers/${id}/complete`, tokens.admin); assert.deepEqual([early.status, early.body.code], [409, 'INVALID_STATE'], 'cannot complete before approval');
  const [a0, b0] = [await vanQty(salesA.id), await vanQty(salesB.id)];
  const approve = await call('PUT', `/api/van-transfers/${id}/approve`, tokens.supervisor); assert.equal(approve.status, 200); assert.equal(approve.body.status, 'APPROVED');
  const again = await call('PUT', `/api/van-transfers/${id}/approve`, tokens.supervisor); assert.deepEqual([again.status, again.body.code], [409, 'INVALID_STATE']);
  const done = await Promise.all(range(5).map(() => call('PUT', `/api/van-transfers/${id}/complete`, tokens.admin)));
  assert.equal(done.filter((r) => r.status === 200).length, 1, JSON.stringify(done.map((r) => [r.status, r.body.code])));
  assert.ok(done.filter((r) => r.status !== 200).every((r) => r.status === 409 && r.body.code === 'INVALID_STATE'));
  assert.deepEqual([await vanQty(salesA.id), await vanQty(salesB.id)], [a0 - 3, b0 + 3], 'stock moved exactly once');
  const entries = await db.prisma.stockLedger.count({ where: { referenceId: id } }); assert.ok(entries >= 1);
  const replay = await call('PUT', `/api/van-transfers/${id}/complete`, tokens.admin); assert.equal(replay.status, 409);
  assert.equal(await db.prisma.stockLedger.count({ where: { referenceId: id } }), entries, 'replay added no ledger entry'); assert.deepEqual([await vanQty(salesA.id), await vanQty(salesB.id)], [a0 - 3, b0 + 3]);
  assert.equal((await db.prisma.vanTransfer.findUnique({ where: { id } })).status, 'COMPLETED');
});

test('duplicate-request behaviour (van transfers): no idempotency key on POST /api/van-transfers, so the same body twice creates two transfers with two distinct ST numbers (characterisation)', async () => {
  const a = await call('POST', '/api/van-transfers', tokens.admin, vtBody(1)); const b = await call('POST', '/api/van-transfers', tokens.admin, vtBody(1));
  assert.deepEqual([a.status, b.status], [201, 201]); assert.notEqual(a.body.transferNumber, b.body.transferNumber); assert.notEqual(a.body.id, b.body.id);
});
