/**
 * M4.3F phase 4: return numbering (document type RT, prefix RET-).
 * createSalesReturn reserves its number with the ROOT client (autocommit) and then creates the return in a separate statement,
 * so a failure between the two leaves a gap in the sequence but never a duplicate. These tests pin down that behaviour and the
 * invariants that must always hold: unique numbers, concurrent first use, validation before numbering, idempotent retry through
 * the sync path. Isolated per-file scratch database only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const returnService = require('./services/returnService');
const { executeIdempotent } = require('./services/idempotencyService');
const { startApi, caller, login } = require('./test-api');

const run = `rt${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const range = (n, from = 1) => Array.from({ length: n }, (_, i) => from + i);
const fmt = (n) => `RET-${String(n).padStart(5, '0')}`;
let srv; let call; let token; let adminCtx; let customer; let product;

const rtSeries = () => db.prisma.documentSeries.findMany({ where: { type: 'RT' } });
const resetRT = async () => { await db.prisma.returnItem.deleteMany({}); await db.prisma.salesReturn.deleteMany({}); await db.prisma.documentSeries.deleteMany({ where: { type: 'RT' } }); };
const payload = (extra = {}) => ({ customerId: customer.id, reason: 'launch test', items: [{ productId: product.id, quantity: 1 }], ...extra });

test.before(async () => {
  await db.initializeData();
  const email = `${uniq('adm')}@example.com`; const password = `Pw-${run}-Aa1!`;
  const admin = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 10), name: 'RT Admin', role: 'ADMIN' } });
  adminCtx = { userId: admin.id, role: 'ADMIN' };
  customer = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Return Customer' } });
  product = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'RT product', price: 10, stockQuantity: 0 } });
  await db.prisma.documentSeries.deleteMany({ where: { type: 'RT' } });
  srv = await startApi(); call = caller(srv); token = await login(call, email, password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('service: 20 simultaneous first-use creations: all succeed, RET-00001..00020 unique, one series row, one row per return', { timeout: 120000 }, async () => {
  assert.equal((await rtSeries()).length, 0, 'precondition');
  const results = await Promise.allSettled(range(20).map(() => returnService.createSalesReturn(payload(), adminCtx)));
  const bad = results.filter((r) => r.status === 'rejected');
  assert.equal(bad.length, 0, bad.map((r) => String(r.reason.message).split('\n').pop()).slice(0, 3).join(' | '));
  assert.deepEqual(results.map((r) => r.value.returnNumber).sort(), range(20).map(fmt).sort(), 'unique and consecutive');
  const s = await rtSeries(); assert.equal(s.length, 1); assert.deepEqual([s[0].prefix, s[0].padding, s[0].nextNo], ['RET-', 5, 21]);
  assert.equal(await db.prisma.salesReturn.count(), 20); assert.equal(await db.prisma.returnItem.count(), 20, 'every return has its own line');
});

test('HTTP: 20 simultaneous POST /api/returns on a fresh series: all 201, unique numbers, nothing lost', { timeout: 120000 }, async () => {
  await resetRT();
  const res = await Promise.all(range(20).map(() => call('POST', '/api/returns', token, { customer_id: customer.id, reason: 'http test', items: [{ product_id: product.id, quantity: 1 }] })));
  assert.deepEqual(res.map((r) => r.status), Array(20).fill(201), JSON.stringify(res.filter((r) => r.status !== 201).slice(0, 2)));
  assert.deepEqual(res.map((r) => r.body.returnNumber).sort(), range(20).map(fmt).sort());
  assert.equal(await db.prisma.salesReturn.count(), 20); assert.equal((await rtSeries())[0].nextNo, 21);
  assert.doesNotMatch(srv.output(), /P2002|Unique constraint failed/);
});

test('validation failures happen BEFORE numbering: no number is consumed and nothing is created', async () => {
  const counter = (await rtSeries())[0].nextNo; const docs = await db.prisma.salesReturn.count();
  await assert.rejects(returnService.createSalesReturn({ customerId: customer.id, items: [] }, adminCtx), /non-empty|required/i);
  await assert.rejects(returnService.createSalesReturn({ items: [{ productId: product.id, quantity: 1 }] }, adminCtx), /Customer ID is required/);
  const http = await call('POST', '/api/returns', token, { customer_id: '00000000-0000-0000-0000-00000000dead', items: [{ product_id: product.id, quantity: 1 }] });
  assert.equal(http.status, 404);
  assert.equal((await rtSeries())[0].nextNo, counter, 'counter unchanged'); assert.equal(await db.prisma.salesReturn.count(), docs);
});

test('characterisation: a failure AFTER the number was reserved leaves exactly one gap, never a duplicate and never a reused number', async () => {
  await resetRT();
  const first = await returnService.createSalesReturn(payload(), adminCtx); assert.equal(first.returnNumber, fmt(1));
  const boom = new Error('injected failure while saving the return');
  const failingClient = { product: db.prisma.product, documentSeries: db.prisma.documentSeries, invoice: db.prisma.invoice, returnItem: db.prisma.returnItem, salesReturn: { create: async () => { throw boom; } } };
  await assert.rejects(returnService.createSalesReturn(payload(), adminCtx, { prisma: failingClient }), (e) => e === boom);
  assert.equal((await rtSeries())[0].nextNo, 3, 'RET-00002 was consumed by the failed attempt (committed immediately: autocommit)');
  assert.equal(await db.prisma.salesReturn.count({ where: { returnNumber: fmt(2) } }), 0, 'no return exists with the burned number');
  const third = await returnService.createSalesReturn(payload(), adminCtx);
  assert.equal(third.returnNumber, fmt(3), 'the next return continues after the gap: the burned number is never reused');
  const all = (await db.prisma.salesReturn.findMany({ select: { returnNumber: true } })).map((r) => r.returnNumber).sort();
  assert.deepEqual(all, [fmt(1), fmt(3)]); assert.equal(new Set(all).size, all.length, 'no duplicates');
});

test('direct creation twice with the same clientRequestId: exactly one return exists, the second attempt fails, numbers stay unique', async () => {
  await resetRT(); const id = uniq('crid');
  const a = await returnService.createSalesReturn(payload({ clientRequestId: id }), adminCtx);
  await assert.rejects(returnService.createSalesReturn(payload({ clientRequestId: id }), adminCtx), (e) => e.code === 'P2002', 'the unique index on client_request_id stops the duplicate');
  assert.equal(await db.prisma.salesReturn.count({ where: { clientRequestId: id } }), 1);
  const b = await returnService.createSalesReturn(payload(), adminCtx);
  assert.notEqual(a.returnNumber, b.returnNumber); assert.deepEqual([a.returnNumber, b.returnNumber], [fmt(1), fmt(3)], 'the failed duplicate attempt burned RET-00002 (documented gap); never a duplicate number');
});

const syncReturn = (id, extra = {}) => call('POST', '/api/sync/push', token, { operations: [{ entity: 'returns', action: 'create', clientRequestId: id, payload: { customerId: customer.id, reason: 'sync test', items: [{ productId: product.id, quantity: 1 }], ...extra } }] });

test('sync path (what the mobile app uses) is idempotent: the same operation pushed twice creates one return, the replay burns no number', { timeout: 60000 }, async () => {
  await resetRT(); const id = uniq('sync');
  const r1 = await syncReturn(id); assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const res1 = r1.body.results[0]; assert.equal(res1.status, 'synced', JSON.stringify(res1)); assert.equal(res1.replayed, false);
  const counter = (await rtSeries())[0].nextNo; assert.equal(counter, 2);
  const r2 = await syncReturn(id); const res2 = r2.body.results[0];
  assert.equal(res2.status, 'synced'); assert.equal(res2.replayed, true, 'second push is a replay of the stored answer');
  assert.equal(res2.resource.returnNumber, res1.resource.returnNumber, 'same return number replayed');
  assert.equal((await rtSeries())[0].nextNo, counter, 'the replay consumed no number'); assert.equal(await db.prisma.salesReturn.count({ where: { clientRequestId: id } }), 1);
  const reused = await syncReturn(id, { reason: 'a different payload under the same key' }); assert.equal(reused.body.results[0].status, 'failed'); assert.equal(reused.body.results[0].code, 'IDEMPOTENCY_KEY_REUSED');
  assert.equal(await db.prisma.salesReturn.count(), 1, 'a reused key with another payload creates nothing');
});

test('sync path under concurrency: 5 simultaneous pushes of the same operation create exactly one return and no duplicate number', { timeout: 60000 }, async () => {
  await resetRT(); const id = uniq('simul');
  const res = await Promise.all(range(5).map(() => syncReturn(id)));
  const results = res.map((r) => r.body.results[0]);
  assert.ok(res.every((r) => [200, 207].includes(r.status)), JSON.stringify(res.map((r) => r.status))); // 207 Multi-Status = at least one operation was told to retry later (the sync contract)
  assert.equal(await db.prisma.salesReturn.count({ where: { clientRequestId: id } }), 1, 'exactly one return created');
  assert.equal(results.filter((r) => r.status === 'synced' && r.replayed === false).length, 1, `exactly one real execution: ${JSON.stringify(results.map((r) => [r.status, r.replayed, r.code]))}`);
  assert.ok(results.filter((r) => !(r.status === 'synced' && r.replayed === false)).every((r) => r.code === 'IDEMPOTENCY_IN_PROGRESS' || (r.status === 'synced' && r.replayed === true)), `the others are replays or told to retry later: ${JSON.stringify(results.map((r) => [r.status, r.replayed, r.code, r.statusCode]))}`);
  assert.equal((await rtSeries())[0].nextNo, 2, 'only one number consumed');
  // (Prisma logs every failed query itself, even one the service handles, so the server log is not evidence; what callers receive is.)
  assert.ok(results.every((r) => r.code !== 'P2002' && r.statusCode !== 500), `no raw unique violation or 500 reaches any caller: ${JSON.stringify(results.map((r) => [r.code, r.statusCode]))}`);
});

test('idempotency service: 20 simultaneous executions of one key run the handler once; the others replay or are told to retry later; no raw P2002 reaches the caller (10 rounds)', { timeout: 120000 }, async () => {
  for (let round = 1; round <= 10; round++) {
    const key = uniq('idem'); let executions = 0;
    const req = { user: { userId: adminCtx.userId }, body: { clientRequestId: key, value: round }, get: () => undefined };
    const results = await Promise.allSettled(range(20).map(() => executeIdempotent({ req, entityType: 'returns', action: 'create', handler: async () => { executions += 1; await new Promise((r) => setTimeout(r, 40)); return { id: `doc-${key}` }; } })));
    assert.equal(executions, 1, `round ${round}: the handler ran ${executions} times`);
    const outcomes = results.map((r) => (r.status === 'fulfilled' ? (r.value.replayed ? 'replayed' : 'executed') : (r.reason.code || r.reason.name)));
    assert.equal(outcomes.filter((o) => o === 'executed').length, 1, `round ${round}: ${JSON.stringify(outcomes)}`);
    assert.ok(outcomes.every((o) => ['executed', 'replayed', 'IDEMPOTENCY_IN_PROGRESS'].includes(o)), `round ${round}: unexpected outcome in ${JSON.stringify(outcomes)}`);
    const rec = await db.prisma.idempotencyRecord.findMany({ where: { clientRequestId: key } }); assert.equal(rec.length, 1); assert.equal(rec[0].status, 'COMPLETED');
  }
});

test('idempotency service: a P2002 that is NOT this key (no such record) is not hidden', async () => {
  const original = db.prisma.idempotencyRecord.create; const boom = Object.assign(new Error('unique violation on something else'), { code: 'P2002' });
  const key = uniq('idem-other'); const req = { user: { userId: adminCtx.userId }, body: { clientRequestId: key }, get: () => undefined };
  const model = db.prisma.idempotencyRecord; const saved = model.create;
  try { model.create = async () => { throw boom; }; await assert.rejects(executeIdempotent({ req, entityType: 'returns', action: 'create', handler: async () => ({ id: 'x' }) }), (e) => e === boom); }
  finally { model.create = saved; }
  assert.equal(await db.prisma.idempotencyRecord.count({ where: { clientRequestId: key } }), 0);
});
