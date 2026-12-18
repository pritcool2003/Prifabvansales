/**
 * P2028 for the three paths that reserve from the one RC series row: collections (collectionService.createCollection), PDC capture
 * (pdcService.receive) and PDC realisation (pdcService.realize, through postReceipt). The row stays locked until the reserving transaction
 * commits; with Prisma's default 2 s maxWait, a request still waiting for a pool connection after 2 s was refused with
 * "Unable to start a transaction in the given time". Disposable, isolated PostgreSQL database only (scripts/run-tests.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const receivables = require('./services/receivables');
const collectionService = require('./services/collectionService');
const pdcService = require('./services/pdcService');

const run = `rcp${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const signal = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const N = 20; const AMOUNT = 100; const OBSERVE_AT_MS = 2500; const HOLD_MS = 4000; // observed after Prisma's default 2 s start limit
let adminUser; let rc;

test.before(async () => {
  await db.initializeData(); // the default RC series exists before this file reads it
  const admin = await db.prisma.user.create({ data: { email: `${uniq('adm')}@example.com`, password: 'x', name: 'Admin', role: 'ADMIN' } });
  adminUser = { userId: admin.id, role: 'ADMIN' };
  rc = await db.prisma.documentSeries.findFirst({ where: { type: 'RC', branch: 'MAIN', active: true } });
  assert.ok(rc, 'the default RC series exists');
});
test.after(async () => { await db.prisma.$disconnect(); });

const counter = async () => (await db.prisma.documentSeries.findUnique({ where: { id: rc.id } })).nextNo;
const fmt = (n) => `${rc.prefix}${String(n).padStart(rc.padding, '0')}`;
const customer = () => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('Customer ') } });
async function invoiceFor(c) {
  const order = await db.prisma.order.create({ data: { customerId: c.id, orderNumber: uniq('O'), totalAmount: AMOUNT } });
  return db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: uniq('I'), subtotal: AMOUNT, grandTotal: AMOUNT } });
}
const invoiceState = async (id) => {
  const inv = await db.prisma.invoice.findUnique({ where: { id }, include: { ...receivables.PAID_INCLUDE, order: true } });
  return { status: inv.status, outstanding: receivables.invoiceOutstanding(inv), paymentStatus: inv.order.paymentStatus };
};

/**
 * One connection takes the RC row lock with the reservation's own statement shape (value unchanged), starts `fire`, and at 2.5 s counts, from inside
 * its own transaction, the transactions blocked on a lock. Those not blocked on the lock are still waiting for a connection. Released at 4 s.
 */
async function contend(fire) {
  const locked = signal(); const observe = signal(); const release = signal();
  let lockWaiters = null;
  const holder = db.prisma.$transaction(async (t) => {
    await t.$executeRaw`UPDATE document_series SET next_no = next_no WHERE id = ${rc.id}`;
    locked.resolve();
    await observe.promise;
    const [row] = await t.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active' AND wait_event_type = 'Lock'`;
    lockWaiters = row.n;
    await release.promise;
  }, { timeout: 20000, maxWait: 10000 }).then(() => null, (error) => error);
  const early = await Promise.race([locked.promise.then(() => null), holder]);
  assert.equal(early, null, 'the lock holder took the RC row lock');
  const t0 = Date.now();
  const running = Promise.allSettled(fire());
  try {
    await sleep(OBSERVE_AT_MS); observe.resolve();
    for (let i = 0; i < 100 && lockWaiters === null; i++) await sleep(50); // bounded: the observation runs on the holder's own connection
    await sleep(Math.max(0, HOLD_MS - (Date.now() - t0)));
  } finally { observe.resolve(); release.resolve(); }
  assert.equal(await holder, null, 'the lock holder committed');
  const results = await running; const elapsed = Date.now() - t0;
  const rejected = results.filter((r) => r.status === 'rejected').map((r) => String(r.reason && r.reason.message).split('\n').pop());
  // precondition: the lock was contended AND, after 2.5 s, some operations had not even started their transaction (they were waiting for a connection)
  assert.ok(Number.isInteger(lockWaiters) && lockWaiters >= 1 && lockWaiters < N, `transactions blocked on the RC lock at ${OBSERVE_AT_MS} ms: ${lockWaiters} (the other ${N - lockWaiters} were waiting for a connection)`);
  return { results, rejected, elapsed, ok: results.map((r) => r.status === 'fulfilled') };
}

test('P2028 collections: 20 receipts queued behind a 4 s lock on the RC row all succeed with correct allocations and consecutive numbers; nothing partial is left', { timeout: 90000 }, async () => {
  const customers = []; const invoices = [];
  for (let i = 0; i < N; i++) { const c = await customer(); customers.push(c); invoices.push(await invoiceFor(c)); }
  const start = await counter();
  const { results, rejected, elapsed, ok } = await contend(() => customers.map((c, i) =>
    collectionService.createCollection({ customer_id: c.id, invoice_id: invoices[i].id, method: 'CASH', amount: AMOUNT }, adminUser)));
  // nothing partial, whatever happened, and the counter moved only for committed receipts
  for (let i = 0; i < N; i++) {
    const rows = await db.prisma.collection.findMany({ where: { customerId: customers[i].id } });
    assert.equal(rows.length, ok[i] ? 1 : 0, `collections of customer ${i}`);
    assert.deepEqual(await invoiceState(invoices[i].id), ok[i] ? { status: 'PAID', outstanding: 0, paymentStatus: 'PAID' } : { status: 'OPEN', outstanding: AMOUNT, paymentStatus: 'UNPAID' }, `invoice ${i}`);
  }
  assert.equal(await counter(), start + ok.filter(Boolean).length, 'the RC counter moved only for committed receipts');
  assert.deepEqual(rejected, [], `${rejected.length} of ${N} collections failed: ${rejected.slice(0, 3).join(' | ')}`);

  const got = results.map((r) => r.value);
  assert.deepEqual(got.map((x) => x.receipt.receiptNo).sort(), Array.from({ length: N }, (_, k) => fmt(start + k)).sort(), 'RC numbers unique and consecutive, format unchanged');
  for (const [i, x] of got.entries()) {
    assert.equal(x.customerId, customers[i].id); assert.equal(x.invoiceId, invoices[i].id); assert.equal(Number(x.amount), AMOUNT); assert.equal(x.method, 'CASH');
    assert.equal(x.receiptNo, x.receipt.receiptNo); assert.equal(x.receipt.lines, 1); assert.equal(Number(x.receipt.onAccount), 0); assert.equal(x.outstandingBalance, 0);
  }
  assert.ok(elapsed >= HOLD_MS, `every receipt finished only after the lock was released (${elapsed} ms)`);
  assert.equal(await counter(), start + N, 'the RC counter moved exactly 20');
});

test('P2028 PDC capture: 20 captures queued behind a 4 s lock on the RC row all succeed with correct cheque details and consecutive numbers; nothing partial is left', { timeout: 90000 }, async () => {
  const customers = []; for (let i = 0; i < N; i++) customers.push(await customer());
  const due = new Date().toISOString();
  const cheque = (i) => `${run}-CHQ${i}`;
  const start = await counter();
  const { results, rejected, elapsed, ok } = await contend(() => customers.map((c, i) =>
    pdcService.receive({ customer_id: c.id, cheque_no: cheque(i), bank_name: 'Test Bank', amount: AMOUNT, due_date: due }, adminUser)));
  for (let i = 0; i < N; i++) assert.equal(await db.prisma.pDC.count({ where: { customerId: customers[i].id } }), ok[i] ? 1 : 0, `PDCs of customer ${i}`);
  assert.equal(await counter(), start + ok.filter(Boolean).length, 'the RC counter moved only for committed captures');
  assert.deepEqual(rejected, [], `${rejected.length} of ${N} PDC captures failed: ${rejected.slice(0, 3).join(' | ')}`);

  const got = results.map((r) => r.value);
  assert.deepEqual(got.map((p) => p.receiptNo).sort(), Array.from({ length: N }, (_, k) => fmt(start + k)).sort(), 'RC numbers unique and consecutive, format unchanged');
  for (const [i, p] of got.entries()) {
    assert.equal(p.status, 'PENDING'); assert.equal(p.customerId, customers[i].id); assert.equal(p.chequeNo, cheque(i)); assert.equal(p.bankName, 'Test Bank');
    assert.equal(Number(p.amount), AMOUNT); assert.equal(p.receivedById, adminUser.userId);
  }
  assert.ok(elapsed >= HOLD_MS, `every capture finished only after the lock was released (${elapsed} ms)`);
  assert.equal(await counter(), start + N, 'the RC counter moved exactly 20');
});

test('P2028 PDC realisation: 20 realisations queued behind a 4 s lock on the RC row all succeed; receipts, invoices and orders are consistent; nothing partial is left', { timeout: 120000 }, async () => {
  const customers = []; const invoices = []; const pdcs = [];
  const due = new Date().toISOString();
  for (let i = 0; i < N; i++) { // captured and deposited one by one, before the measurement
    const c = await customer(); const inv = await invoiceFor(c);
    const p = await pdcService.receive({ customer_id: c.id, cheque_no: `${run}-RCHQ${i}`, bank_name: 'Test Bank', amount: AMOUNT, due_date: due, allocations: [{ invoice_id: inv.id, amount: AMOUNT }] }, adminUser);
    await pdcService.deposit(p.id, {}, adminUser);
    customers.push(c); invoices.push(inv); pdcs.push(p);
  }
  const start = await counter();
  const { results, rejected, elapsed, ok } = await contend(() => pdcs.map((p) => pdcService.realize(p.id, adminUser)));
  for (let i = 0; i < N; i++) {
    const row = await db.prisma.pDC.findUnique({ where: { id: pdcs[i].id } });
    const cols = await db.prisma.collection.findMany({ where: { pdcId: pdcs[i].id } });
    assert.equal(row.status, ok[i] ? 'REALIZED' : 'DEPOSITED', `PDC ${i}`); assert.equal(cols.length, ok[i] ? 1 : 0, `receipt lines of PDC ${i}`);
    assert.deepEqual(await invoiceState(invoices[i].id), ok[i] ? { status: 'PAID', outstanding: 0, paymentStatus: 'PAID' } : { status: 'OPEN', outstanding: AMOUNT, paymentStatus: 'UNPAID' }, `invoice ${i}`);
  }
  assert.equal(await counter(), start + ok.filter(Boolean).length, 'the RC counter moved only for committed realisations');
  assert.deepEqual(rejected, [], `${rejected.length} of ${N} PDC realisations failed: ${rejected.slice(0, 3).join(' | ')}`);

  const got = results.map((r) => r.value);
  assert.deepEqual(got.map((x) => x.receipt.receiptNo).sort(), Array.from({ length: N }, (_, k) => fmt(start + k)).sort(), 'RC numbers unique and consecutive, format unchanged');
  for (const [i, x] of got.entries()) {
    assert.equal(x.pdc.status, 'REALIZED'); assert.ok(x.pdc.realizedAt, 'realised at'); assert.equal(Number(x.receipt.onAccount), 0);
    assert.deepEqual(x.receipt.allocations.map((a) => [a.invoiceId, Number(a.amount)]), [[invoices[i].id, AMOUNT]]);
    const [line] = await db.prisma.collection.findMany({ where: { pdcId: pdcs[i].id } });
    assert.equal(line.receiptNo, x.receipt.receiptNo); assert.equal(line.invoiceId, invoices[i].id); assert.equal(line.customerId, customers[i].id);
    assert.equal(Number(line.amount), AMOUNT); assert.equal(line.method, 'CHEQUE'); assert.equal(line.refNo, `${run}-RCHQ${i}`);
  }
  assert.ok(elapsed >= HOLD_MS, `every realisation finished only after the lock was released (${elapsed} ms)`);
  assert.equal(await counter(), start + N, 'the RC counter moved exactly 20');
});
