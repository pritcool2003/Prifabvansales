/**
 * M4.3F phase 2: warehouse transfers (document type WT), end to end.
 * First-use creation under concurrency, unique numbers, series counter, no partial documents, rollback, no duplicate stock
 * movement through approve / dispatch / receive, API responses. Real API process for HTTP; in-process calls where a failure has
 * to be injected. Isolated per-file scratch database only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const inv = require('./services/inventoryService');
const auditService = require('./services/auditService');
const { startApi, caller, login } = require('./test-api');

const run = `wt${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const range = (n, from = 1) => Array.from({ length: n }, (_, i) => from + i);
const fmt = (n) => `WT-${String(n).padStart(5, '0')}`;
let srv; let call; let adminUser; let adminToken; let acctToken; let src; let dst; let products;
const creds = {};

const mkUser = async (role) => {
  const email = `${uniq(role.toLowerCase())}@example.com`; const password = `Pw-${run}-Aa1!`;
  const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 10), name: role, role } });
  creds[role] = { email, password, id: u.id }; return u;
};
const stockAt = async (warehouseId, productId) => (await db.prisma.warehouseStock.findMany({ where: { warehouseId, productId } })).reduce((a, r) => a + r.quantity, 0);
const resetWT = async () => { // numbers are unique per document, so a "first use" needs the earlier transfers gone too (nothing was dispatched yet when this is used)
  await db.prisma.stockTransferItem.deleteMany({}); await db.prisma.stockTransfer.deleteMany({});
  await db.prisma.documentSeries.deleteMany({ where: { type: 'WT' } });
};
const wtSeries = () => db.prisma.documentSeries.findMany({ where: { type: 'WT' } });

test.before(async () => {
  await db.initializeData();
  const admin = await mkUser('ADMIN'); adminUser = { userId: admin.id, role: 'ADMIN' }; await mkUser('ACCOUNTANT');
  src = await db.prisma.warehouse.create({ data: { name: uniq('SRC') } }); dst = await db.prisma.warehouse.create({ data: { name: uniq('DST') } });
  products = await Promise.all(range(20).map((i) => db.prisma.product.create({ data: { itemCode: uniq('P'), name: `WT ${i}`, price: 10, stockQuantity: 0 } })));
  for (const p of products) await inv.postGrn({ warehouseId: src.id, items: [{ productId: p.id, quantity: 5 }] }, adminUser); // 5 units of each product at the source
  await db.prisma.documentSeries.deleteMany({ where: { type: 'WT' } });
  srv = await startApi(); call = caller(srv);
  adminToken = await login(call, creds.ADMIN.email, creds.ADMIN.password); acctToken = await login(call, creds.ACCOUNTANT.email, creds.ACCOUNTANT.password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('HTTP: 20 simultaneous first-use creations: all 201, WT-00001..00020 unique, one series row with the right counter, one line each, nothing moved', { timeout: 120000 }, async () => {
  assert.equal((await wtSeries()).length, 0, 'precondition: no WT series yet');
  const before = await Promise.all(products.map((p) => stockAt(src.id, p.id)));
  const ledgerBefore = await db.prisma.stockLedger.count();
  const res = await Promise.all(products.map((p) => call('POST', '/api/inventory/warehouse-transfers', adminToken, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: p.id, quantity: 2 }] })));
  assert.deepEqual(res.map((r) => r.status), Array(20).fill(201), JSON.stringify(res.filter((r) => r.status !== 201).slice(0, 2)) + '\n' + srv.output().split(/\r?\n/).filter((l) => /P20\d\d|Unable to start|Error|ECONN|timed out|Timeout/.test(l)).slice(0, 6).join('\n').slice(0, 1500));
  assert.deepEqual(res.map((r) => r.body.transferNumber).sort(), range(20).map(fmt).sort(), 'unique and consecutive');
  for (const r of res) { assert.equal(r.body.status, 'PENDING'); assert.equal(r.body.items.length, 1); assert.equal(r.body.sourceWarehouseId, src.id); }
  const s = await wtSeries(); assert.equal(s.length, 1, 'exactly one series row'); assert.deepEqual([s[0].prefix, s[0].padding, s[0].nextNo, s[0].active, s[0].branch], ['WT-', 5, 21, true, 'MAIN']);
  assert.equal(await db.prisma.stockTransfer.count(), 20); assert.equal(await db.prisma.stockTransferItem.count(), 20, 'every document has exactly its own line: no partial documents');
  assert.equal(await db.prisma.stockLedger.count(), ledgerBefore, 'creating a transfer posts no stock movement');
  assert.deepEqual(await Promise.all(products.map((p) => stockAt(src.id, p.id))), before, 'source stock untouched');
  assert.equal(await stockAt(dst.id, products[0].id), 0, 'target stock untouched');
  assert.equal(await db.prisma.auditLog.count({ where: { entity: 'StockTransfer', action: 'WH_TRANSFER_CREATED' } }), 20);
  assert.doesNotMatch(srv.output(), /P2002|Unique constraint failed/, 'no unique-constraint error in the server log');
});

test('HTTP: rejected requests leave no document, no number consumed and no series change', async () => {
  const counter = (await wtSeries())[0].nextNo; const docs = await db.prisma.stockTransfer.count();
  const same = await call('POST', '/api/inventory/warehouse-transfers', adminToken, { sourceWarehouseId: src.id, targetWarehouseId: src.id, items: [{ productId: products[0].id, quantity: 1 }] });
  const empty = await call('POST', '/api/inventory/warehouse-transfers', adminToken, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [] });
  const bad = await call('POST', '/api/inventory/warehouse-transfers', adminToken, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: products[0].id, quantity: 0 }] });
  const tooMuch = await call('POST', '/api/inventory/warehouse-transfers', adminToken, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: products[0].id, quantity: 999 }] });
  const noAuth = await call('POST', '/api/inventory/warehouse-transfers', null, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: products[0].id, quantity: 1 }] });
  assert.deepEqual([same.status, same.body.code], [400, 'SAME_WAREHOUSE']); assert.deepEqual([empty.status, empty.body.code], [400, 'ITEMS_REQUIRED']);
  assert.deepEqual([bad.status, bad.body.code], [400, 'INVALID_QUANTITY']); assert.equal(tooMuch.status, 409); assert.equal(noAuth.status, 403, 'no Authorization header: stopped by the CSRF guard');
  assert.equal((await wtSeries())[0].nextNo, counter, 'counter unchanged'); assert.equal(await db.prisma.stockTransfer.count(), docs, 'no document created');
});

test('rollback: 20 simultaneous first-use creations where every second one fails after the document row exists: no partial documents, committed numbers exactly 1..10', { timeout: 120000 }, async () => {
  await resetWT();
  const original = auditService.record; let n = 0; let failed = 0;
  auditService.record = async (...args) => { n += 1; if (n % 2 === 0) { failed += 1; throw new Error('injected failure after the document was created'); } return original.apply(auditService, args); };
  let results;
  try {
    results = await Promise.allSettled(products.map((p) => inv.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: p.id, quantity: 1 }] }, adminUser)));
  } finally { auditService.record = original; }
  const ok = results.filter((r) => r.status === 'fulfilled'); const bad = results.filter((r) => r.status === 'rejected');
  const unexpected = bad.filter((r) => !/injected failure/.test(r.reason.message)); assert.equal(unexpected.length, 0, 'unexpected failures besides the injected ones: ' + unexpected.slice(0, 3).map((r) => `${r.reason.code || ''} ${String(r.reason.message).split('\n').pop()}`).join(' | '));
  assert.equal(ok.length, 10); assert.equal(bad.length, 10); assert.equal(failed, 10);
  assert.ok(bad.every((r) => /injected failure/.test(r.reason.message)), 'only the injected failures fail');
  assert.deepEqual(ok.map((r) => r.value.transferNumber).sort(), range(10).map(fmt).sort(), 'committed numbers are unique, consecutive and no committed number is reissued');
  assert.equal(await db.prisma.stockTransfer.count(), 10, 'no document for the failed ones'); assert.equal(await db.prisma.stockTransferItem.count(), 10, 'no orphan lines');
  assert.equal(await db.prisma.auditLog.count({ where: { entity: 'StockTransfer', action: 'WH_TRANSFER_CREATED', entityId: { in: ok.map((r) => r.value.id) } } }), 10);
  const s = await wtSeries(); assert.equal(s.length, 1); assert.equal(s[0].nextNo, 11, 'failed reservations were rolled back with their documents');
});

test('rollback: a failed FIRST use leaves no series behind and the next first use starts at WT-00001', async () => {
  await resetWT();
  const original = auditService.record; auditService.record = async () => { throw new Error('injected failure'); };
  try { await assert.rejects(inv.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: products[0].id, quantity: 1 }] }, adminUser), /injected failure/); }
  finally { auditService.record = original; }
  assert.equal((await wtSeries()).length, 0, 'the provisioning was rolled back with the document'); assert.equal(await db.prisma.stockTransfer.count(), 0);
  const r = await call('POST', '/api/inventory/warehouse-transfers', adminToken, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: products[0].id, quantity: 1 }] });
  assert.equal(r.status, 201); assert.equal(r.body.transferNumber, fmt(1));
});

test('lifecycle: maker-checker, 5 simultaneous dispatches and 5 simultaneous receipts move stock exactly once; replays are refused; ledger has no duplicates', { timeout: 120000 }, async () => {
  const p = products[0]; const srcBefore = await stockAt(src.id, p.id); const dstBefore = await stockAt(dst.id, p.id);
  const created = await call('POST', '/api/inventory/warehouse-transfers', acctToken, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: p.id, quantity: 2 }] });
  assert.equal(created.status, 201, JSON.stringify(created.body)); const id = created.body.id;
  const self = await call('POST', `/api/inventory/warehouse-transfers/${id}/approve`, acctToken);
  assert.deepEqual([self.status, self.body.code], [403, 'SELF_APPROVAL'], 'the creator cannot approve (non-admin)');
  const early = await call('POST', `/api/inventory/warehouse-transfers/${id}/dispatch`, adminToken); assert.equal(early.status, 409, 'cannot dispatch before approval');
  const approved = await call('POST', `/api/inventory/warehouse-transfers/${id}/approve`, adminToken); assert.equal(approved.status, 201); assert.equal(approved.body.status, 'APPROVED'); // every successful POST answers 201 in this API
  const refs = () => db.prisma.stockLedger.findMany({ where: { referenceType: 'STOCK_TRANSFER', referenceId: id } });
  assert.equal((await refs()).length, 0, 'nothing moved before dispatch');

  const d = await Promise.all(range(5).map(() => call('POST', `/api/inventory/warehouse-transfers/${id}/dispatch`, adminToken)));
  assert.equal(d.filter((r) => r.status === 201).length, 1, `exactly one dispatch succeeds: ${JSON.stringify(d.map((r) => r.status))}`);
  assert.ok(d.filter((r) => r.status !== 201).every((r) => r.status === 409 && r.body.code === 'INVALID_STATE'), 'the others are refused as invalid state');
  assert.equal((await refs()).length, 1, 'exactly one dispatch ledger entry'); assert.equal(await stockAt(src.id, p.id), srcBefore - 2, 'source decreased exactly once');
  assert.equal(await stockAt(dst.id, p.id), dstBefore, 'target unchanged until receipt');

  const r = await Promise.all(range(5).map(() => call('POST', `/api/inventory/warehouse-transfers/${id}/receive`, adminToken, {})));
  assert.equal(r.filter((x) => x.status === 201).length, 1, `exactly one receipt succeeds: ${JSON.stringify(r.map((x) => x.status))}`);
  assert.equal((await refs()).length, 2, 'one dispatch plus one receipt entry, no duplicates'); assert.equal(await stockAt(dst.id, p.id), dstBefore + 2, 'target increased exactly once');
  const final = await db.prisma.stockTransfer.findUnique({ where: { id }, include: { items: true } });
  assert.equal(final.status, 'RECEIVED'); assert.deepEqual([final.items[0].dispatchedQty, final.items[0].receivedQty], [2, 2]);
  const replay = await call('POST', `/api/inventory/warehouse-transfers/${id}/receive`, adminToken, {}); assert.equal(replay.status, 409);
  const replayD = await call('POST', `/api/inventory/warehouse-transfers/${id}/dispatch`, adminToken); assert.equal(replayD.status, 409);
  assert.equal((await refs()).length, 2, 'replays added nothing'); assert.equal(new Set((await refs()).map((x) => x.idempotencyKey)).size, 2, 'distinct idempotency keys');
});

/**
 * P2028 (M-A campaign 2026-12-09, run 4: 7 of 20 simultaneous creations answered HTTP 500 "Unable to start a transaction in the given time").
 * createWarehouseTransfer reserves its number from the one WT series row, which stays locked until the transaction commits. With Prisma's default
 * 2 s maxWait, a creation still waiting for a pool connection after 2 s was refused. One connection holds the WT row lock for 3 s (the reservation's
 * own statement shape, value unchanged); at 2.5 s it counts, from inside its own transaction, the creations blocked on a lock: the others are still
 * waiting for a connection. 3 s, not 4 s: the transaction timeout stays Prisma's 5 s default and the queued transactions run inside it.
 */
test('P2028: 20 creations queued behind a 3 s lock on the WT series row all succeed with unique consecutive numbers; one line and one audit entry each; nothing partial', { timeout: 60000 }, async () => {
  const N = 20; const OBSERVE_AT_MS = 2500; const HOLD_MS = 3000; // observed after Prisma's default 2 s start limit
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const signal = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
  const series = (await wtSeries())[0];
  assert.ok(series, 'precondition: the WT series exists (created by the earlier tests)');
  const docsBefore = await db.prisma.stockTransfer.count(); const linesBefore = await db.prisma.stockTransferItem.count();
  const ledgerBefore = await db.prisma.stockLedger.count(); const stockBefore = await Promise.all(products.map((p) => stockAt(src.id, p.id)));
  const auditBefore = await db.prisma.auditLog.count({ where: { entity: 'StockTransfer', action: 'WH_TRANSFER_CREATED' } });

  const locked = signal(); const observe = signal(); const release = signal();
  let lockWaiters = null;
  const holder = db.prisma.$transaction(async (t) => {
    await t.$executeRaw`UPDATE document_series SET next_no = next_no WHERE id = ${series.id}`;
    locked.resolve();
    await observe.promise;
    const [row] = await t.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active' AND wait_event_type = 'Lock'`;
    lockWaiters = row.n;
    await release.promise;
  }, { timeout: 20000, maxWait: 10000 }).then(() => null, (error) => error);
  const early = await Promise.race([locked.promise.then(() => null), holder]);
  assert.equal(early, null, 'the lock holder took the WT series row lock');
  const t0 = Date.now();
  const creations = Promise.allSettled(products.map((p) => inv.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: p.id, quantity: 1 }] }, adminUser)));
  try {
    await sleep(OBSERVE_AT_MS); observe.resolve();
    for (let i = 0; i < 100 && lockWaiters === null; i++) await sleep(50); // bounded: the observation runs on the holder's own connection
    await sleep(Math.max(0, HOLD_MS - (Date.now() - t0)));
  } finally { observe.resolve(); release.resolve(); }
  assert.equal(await holder, null, 'the lock holder committed');
  const results = await creations; const elapsed = Date.now() - t0;
  const rejected = results.filter((r) => r.status === 'rejected').map((r) => `${r.reason && r.reason.code ? r.reason.code + ' ' : ''}${String(r.reason && r.reason.message).split('\n').pop()}`);

  // precondition: the lock was contended AND, after 2.5 s, some creations had not even started their transaction (they were waiting for a connection)
  assert.ok(Number.isInteger(lockWaiters) && lockWaiters >= 1 && lockWaiters < N, `creations blocked on the WT series lock at ${OBSERVE_AT_MS} ms: ${lockWaiters} (the other ${N - lockWaiters} were waiting for a connection)`);
  const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  // nothing partial, whatever happened: exactly one document and one line per successful creation, none for a failed one
  assert.equal(await db.prisma.stockTransfer.count(), docsBefore + ok.length, 'documents = successful creations');
  assert.equal(await db.prisma.stockTransferItem.count(), linesBefore + ok.length, 'lines = successful creations: no orphan lines');
  assert.equal((await db.prisma.documentSeries.findUnique({ where: { id: series.id } })).nextNo, series.nextNo + ok.length, 'counter moved once per committed document: failed reservations rolled back');
  assert.deepEqual(rejected, [], `${rejected.length} of ${N} creations failed: ${rejected.slice(0, 3).join(' | ')}`);

  assert.deepEqual(ok.map((r) => r.transferNumber).sort(), range(N, series.nextNo).map(fmt).sort(), 'numbers unique and consecutive from the counter, format unchanged');
  for (const [i, r] of ok.entries()) {
    assert.equal(r.status, 'PENDING'); assert.equal(r.sourceWarehouseId, src.id); assert.equal(r.targetWarehouseId, dst.id);
    assert.equal(r.items.length, 1); assert.equal(r.items[0].productId, products[i].id); assert.equal(r.items[0].quantity, 1);
  }
  assert.equal(await db.prisma.auditLog.count({ where: { entity: 'StockTransfer', action: 'WH_TRANSFER_CREATED' } }), auditBefore + N, 'one audit entry per document');
  assert.equal(await db.prisma.stockLedger.count(), ledgerBefore, 'creating a transfer posts no stock movement');
  assert.deepEqual(await Promise.all(products.map((p) => stockAt(src.id, p.id))), stockBefore, 'source stock untouched');
  assert.equal((await wtSeries()).length, 1, 'still exactly one WT series row');
  assert.ok(elapsed >= HOLD_MS, `every creation finished only after the lock was released (${elapsed} ms)`);
});
