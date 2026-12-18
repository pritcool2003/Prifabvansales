/**
 * P2028 for sales orders (orderService.createOrder). The order transaction reserves its number from the one SO series row, which stays locked until
 * the transaction commits. With Prisma's default 2 s maxWait, a request still waiting for a pool connection after 2 s was refused with
 * "Unable to start a transaction in the given time". Disposable, isolated PostgreSQL database only (scripts/run-tests.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const orderService = require('./services/orderService');

const run = `sop${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const signal = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

test.before(async () => { await db.initializeData(); }); // the default SO series exists before this file reads it
test.after(async () => { await db.prisma.$disconnect(); });

test('P2028: 20 confirmed van sales queued behind a 4 s lock on the SO series row all succeed with unique consecutive numbers, correct items and stock; nothing partial is left', { timeout: 60000 }, async () => {
  const N = 20; const START_QTY = 5; const OBSERVE_AT_MS = 2500; const HOLD_MS = 4000; // observed after Prisma's default 2 s start limit
  const series = await db.prisma.documentSeries.findFirst({ where: { type: 'SO', branch: 'MAIN', active: true } });
  assert.ok(series, 'the default SO series exists');
  const customer = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'P2028 Customer' } });
  const product = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'P2028 Product', price: 100, stockQuantity: 0 } });
  // one salesman per order with his own van stock: the only row all orders share is the SO series row
  const salesmen = [];
  for (let i = 0; i < N; i++) {
    const s = await db.prisma.user.create({ data: { email: `${uniq('sm')}@example.com`, password: 'x', name: `S${i}`, role: 'SALESMAN' } });
    await db.prisma.vanStock.create({ data: { salesmanId: s.id, productId: product.id, batchKey: 'NO_BATCH', quantity: START_QTY } });
    salesmen.push(s);
  }
  const admin = await db.prisma.user.create({ data: { email: `${uniq('adm')}@example.com`, password: 'x', name: 'Admin', role: 'ADMIN' } });
  const ctx = { userId: admin.id, id: admin.id, role: 'ADMIN' };
  const payload = (s) => ({ customer_id: customer.id, salesman_id: s.id, status: 'CONFIRMED', total_amount: 100, order_items: [{ productId: product.id, quantity: 1, unitPrice: 100 }] });

  const locked = signal(); const observe = signal(); const release = signal();
  let lockWaiters = null;
  // One connection takes the SO series row lock with the reservation's own statement shape (value unchanged) and, from inside its own transaction,
  // counts the order transactions blocked on a lock. Orders not blocked on the lock are still waiting for a connection.
  const holder = db.prisma.$transaction(async (t) => {
    await t.$executeRaw`UPDATE document_series SET next_no = next_no WHERE id = ${series.id}`;
    locked.resolve();
    await observe.promise;
    const [row] = await t.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active' AND wait_event_type = 'Lock'`;
    lockWaiters = row.n;
    await release.promise;
  }, { timeout: 20000, maxWait: 10000 }).then(() => null, (error) => error);
  const early = await Promise.race([locked.promise.then(() => null), holder]);
  assert.equal(early, null, 'the lock holder took the SO series row lock');
  const t0 = Date.now();
  const orders = Promise.allSettled(salesmen.map((s) => orderService.createOrder(payload(s), ctx, { isOfflineSync: false })));
  try {
    await sleep(OBSERVE_AT_MS); observe.resolve();
    for (let i = 0; i < 100 && lockWaiters === null; i++) await sleep(50); // bounded: the observation runs on the holder's own connection
    await sleep(Math.max(0, HOLD_MS - (Date.now() - t0)));
  } finally { observe.resolve(); release.resolve(); }
  assert.equal(await holder, null, 'the lock holder committed');
  const results = await orders; const elapsed = Date.now() - t0;
  const rejected = results.filter((r) => r.status === 'rejected').map((r) => String(r.reason && r.reason.message).split('\n').pop());

  // precondition: the lock was contended AND, after 2.5 s, some orders had not even started their transaction (they were waiting for a connection)
  assert.ok(Number.isInteger(lockWaiters) && lockWaiters >= 1 && lockWaiters < N, `order transactions blocked on the SO series lock at ${OBSERVE_AT_MS} ms: ${lockWaiters} (the other ${N - lockWaiters} were waiting for a connection)`);
  // nothing partial, whatever happened: every salesman has exactly one order and one unit less if his order succeeded, none and full stock otherwise
  const ok = new Set(results.map((r, i) => (r.status === 'fulfilled' ? salesmen[i].id : null)).filter(Boolean));
  for (const s of salesmen) {
    const theirs = await db.prisma.order.findMany({ where: { salesmanId: s.id }, include: { orderItems: true } });
    const stock = await db.prisma.vanStock.findFirst({ where: { salesmanId: s.id, productId: product.id } });
    assert.equal(theirs.length, ok.has(s.id) ? 1 : 0, `orders of salesman ${s.name}`);
    assert.equal(stock.quantity, START_QTY - (ok.has(s.id) ? 1 : 0), `van stock of salesman ${s.name}`);
  }
  assert.deepEqual(rejected, [], `${rejected.length} of ${N} orders failed: ${rejected.slice(0, 3).join(' | ')}`);

  const fmt = (n) => `${series.prefix}${String(n).padStart(series.padding, '0')}`;
  const got = results.map((r) => r.value);
  assert.deepEqual(got.map((o) => o.orderNumber).sort(), Array.from({ length: N }, (_, i) => fmt(series.nextNo + i)).sort(), 'order numbers unique and consecutive, format unchanged');
  for (const [i, o] of got.entries()) {
    assert.equal(o.status, 'CONFIRMED'); assert.equal(o.orderType, 'VAN_SALE'); assert.equal(o.salesmanId, salesmen[i].id); assert.equal(o.customerId, customer.id);
    assert.equal(o.orderItems.length, 1); assert.equal(o.orderItems[0].productId, product.id); assert.equal(o.orderItems[0].quantity, 1);
    assert.equal(Number(o.orderItems[0].unitPrice), 100); assert.equal(Number(o.orderItems[0].totalPrice), 100);
  }
  assert.ok(elapsed >= HOLD_MS, `every order finished only after the lock was released (${elapsed} ms)`);
  const after = await db.prisma.documentSeries.findUnique({ where: { id: series.id } });
  assert.equal(after.nextNo, series.nextNo + N, 'the SO counter moved exactly 20');
});
