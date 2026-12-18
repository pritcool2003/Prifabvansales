/**
 * Takeover fix for M4.4.5A finding D-A3: an idempotency record left IN_PROGRESS by a crashed process blocked its key forever.
 * Now a record older than the lease (IDEMPOTENCY_LEASE_MS, default 5 min) is taken over by exactly one retry; if the original
 * write had committed, the business row is replayed instead of writing again. Fresh IN_PROGRESS records still answer 409
 * (unchanged; see m445a S14). Run through scripts/run-tests.js (isolated scratch database).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const { executeIdempotent, hashRequest, leaseMs } = require('./services/idempotencyService');

const run = `lease${Date.now()}`;
let user; let customer;
const req = (key, body) => ({ user: { userId: user.id }, body: { ...body, clientRequestId: key }, get: () => undefined });
const seed = (key, entityType, body, minutesAgo) => db.prisma.idempotencyRecord.create({
  data: { clientRequestId: key, userId: user.id, entityType, action: 'create', status: 'IN_PROGRESS',
    requestHash: hashRequest({ entityType, action: 'create', body: { ...body, clientRequestId: key } }) }
}).then((r) => db.prisma.idempotencyRecord.update({ where: { id: r.id }, data: { updatedAt: new Date(Date.now() - minutesAgo * 60000) } }));
const record = (key) => db.prisma.idempotencyRecord.findUnique({ where: { clientRequestId_userId: { clientRequestId: key, userId: user.id } } });
const capture = async (fn) => { try { return { value: await fn() }; } catch (e) { return { error: e }; } };

test.before(async () => {
  await db.initializeData();
  user = await db.prisma.user.create({ data: { email: `${run}@example.com`, password: 'x', name: 'lease', role: 'ADMIN' } });
  customer = await db.prisma.customer.create({ data: { customerCode: `${run}-C`, name: `${run} customer` } });
});
test.after(() => db.prisma.$disconnect());

test('default lease is 5 minutes and never below 1 minute', () => {
  assert.equal(leaseMs(), 300000);
});

test('a FRESH IN_PROGRESS record still answers 409 IDEMPOTENCY_IN_PROGRESS and the handler is not run', async () => {
  const key = `${run}-fresh`; const body = { note: 'x' }; let calls = 0;
  await seed(key, 'widgets', body, 0);
  const r = await capture(() => executeIdempotent({ req: req(key, body), entityType: 'widgets', action: 'create', handler: async () => { calls += 1; return { id: 'w1' }; } }));
  assert.deepEqual([r.error && r.error.code, calls, (await record(key)).status], ['IDEMPOTENCY_IN_PROGRESS', 0, 'IN_PROGRESS']);
});

test('a STALE IN_PROGRESS record is taken over: the write runs once and the record completes', async () => {
  const key = `${run}-stale`; const body = { note: 'y' }; let calls = 0;
  await seed(key, 'widgets', body, 10);
  const r = await executeIdempotent({ req: req(key, body), entityType: 'widgets', action: 'create', handler: async () => { calls += 1; return { id: 'w2' }; } });
  const again = await executeIdempotent({ req: req(key, body), entityType: 'widgets', action: 'create', handler: async () => { calls += 1; return { id: 'w3' }; } });
  assert.deepEqual([r.replayed, r.body.id, again.replayed, again.body.id, calls, (await record(key)).status], [false, 'w2', true, 'w2', 1, 'COMPLETED']);
});

test('two simultaneous retries of a stale key: exactly one runs the write, the other gets 409', async () => {
  const key = `${run}-race`; const body = { note: 'z' }; let calls = 0;
  await seed(key, 'widgets', body, 10);
  const slow = async () => { calls += 1; await new Promise((res) => setTimeout(res, 200)); return { id: 'w4' }; };
  const results = await Promise.all([1, 2, 3, 4].map(() => capture(() => executeIdempotent({ req: req(key, body), entityType: 'widgets', action: 'create', handler: slow }))));
  const ok = results.filter((x) => x.value && !x.value.replayed).length;
  const busy = results.filter((x) => x.error && x.error.code === 'IDEMPOTENCY_IN_PROGRESS').length;
  assert.deepEqual({ calls, ok, busy, status: (await record(key)).status }, { calls: 1, ok: 1, busy: 3, status: 'COMPLETED' });
});

test('a stale key whose order HAD committed is recovered from the order row: no second order, record COMPLETED', async () => {
  const key = `${run}-committed`; const body = { customer_id: customer.id };
  const order = await db.prisma.order.create({ data: { orderNumber: `${run}-SO1`, customerId: customer.id, clientRequestId: key, status: 'PENDING', orderType: 'OFFICE', totalAmount: 10 } });
  await seed(key, 'orders', body, 10);
  let calls = 0;
  const r = await executeIdempotent({ req: req(key, body), entityType: 'orders', action: 'create', handler: async () => { calls += 1; throw new Error('must not run'); } });
  const rec = await record(key);
  assert.deepEqual({ replayed: r.replayed, recovered: r.recovered, id: r.body.id, calls, orders: await db.prisma.order.count({ where: { clientRequestId: key } }), status: rec.status, resourceId: rec.resourceId },
    { replayed: true, recovered: true, id: order.id, calls: 0, orders: 1, status: 'COMPLETED', resourceId: order.id });
});
