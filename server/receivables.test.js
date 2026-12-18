/**
 * Receivables / PDC / audit integration tests.
 * Requires DATABASE_URL pointing at a disposable Postgres with migrations applied.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const receivables = require('./services/receivables');
const collectionService = require('./services/collectionService');
const pdcService = require('./services/pdcService');

const { planAllocation } = receivables;
const run = `rt${Date.now()}`;
let admin;
let adminUser;
let seq = 0;

test.before(async () => {
  await db.initializeData(); // M4.3D: wait for the default series/settings before this file seeds overlapping series
  admin = await db.prisma.user.create({ data: { email: `${run}-admin@example.com`, password: 'x', name: 'Admin', role: 'ADMIN' } });
  adminUser = { userId: admin.id, role: 'ADMIN' };
  await db.prisma.documentSeries.upsert({
    where: { type_branch_active: { type: 'RC', branch: 'MAIN', active: true } },
    update: {},
    create: { type: 'RC', branch: 'MAIN', prefix: 'RC-', padding: 6, nextNo: 1, active: true }
  });
});

test.after(async () => {
  await db.prisma.$disconnect();
});

async function makeCustomer() {
  seq += 1;
  return db.prisma.customer.create({ data: { customerCode: `${run}-C${seq}`, name: `Cust ${seq}` } });
}

async function makeInvoice(customer, grandTotal, createdAt) {
  seq += 1;
  const order = await db.prisma.order.create({ data: { customerId: customer.id, orderNumber: `${run}-O${seq}`, totalAmount: grandTotal } });
  return db.prisma.invoice.create({
    data: { orderId: order.id, invoiceNo: `${run}-I${seq}`, subtotal: grandTotal, grandTotal, ...(createdAt ? { createdAt } : {}) }
  });
}

const reload = (id) => db.prisma.invoice.findUnique({ where: { id }, include: receivables.PAID_INCLUDE });
const statusOf = async (id) => (await reload(id)).status;

/* ---------------- pure allocation logic ---------------- */
test('planAllocation: fils arithmetic avoids float drift', () => {
  const plan = planAllocation(0.3, [{ id: 'a', outstanding: 0.1, createdAt: 1 }, { id: 'b', outstanding: 0.2, createdAt: 2 }], { auto: true });
  assert.deepEqual(plan.allocations, [{ invoiceId: 'a', amount: 0.1 }, { invoiceId: 'b', amount: 0.2 }]);
  assert.equal(plan.onAccount, 0);
});

test('planAllocation: auto is FIFO and leftover goes on account only when allowed', () => {
  const inv = [{ id: 'new', outstanding: 50, createdAt: '2026-02-01' }, { id: 'old', outstanding: 40, createdAt: '2026-01-01' }];
  const plan = planAllocation(100, inv, { auto: true, allowOnAccount: true });
  assert.deepEqual(plan.allocations, [{ invoiceId: 'old', amount: 40 }, { invoiceId: 'new', amount: 50 }]);
  assert.equal(plan.onAccount, 10);
  assert.throws(() => planAllocation(100, inv, { auto: true }), (e) => e.code === 'UNALLOCATED_REMAINDER');
});

test('planAllocation: explicit lines are validated', () => {
  const inv = [{ id: 'a', outstanding: 30, createdAt: 1 }];
  assert.throws(() => planAllocation(50, inv, { explicit: [{ invoiceId: 'a', amount: 40 }] }), (e) => e.code === 'DUPLICATE_PAYMENT');
  assert.throws(() => planAllocation(50, inv, { explicit: [{ invoiceId: 'zzz', amount: 1 }] }), (e) => e.code === 'INVOICE_NOT_FOUND');
  assert.throws(() => planAllocation(50, inv, { explicit: [{ invoiceId: 'a', amount: 10 }, { invoiceId: 'a', amount: 10 }] }), (e) => e.code === 'DUPLICATE_ALLOCATION');
  assert.throws(() => planAllocation(5, inv, { explicit: [{ invoiceId: 'a', amount: 10 }] }), (e) => e.code === 'ALLOCATION_EXCEEDS_RECEIPT');
  assert.throws(() => planAllocation(0, inv, { auto: true }), (e) => e.code === 'INVALID_AMOUNT');
});

/* ---------------- single-invoice (legacy contract) ---------------- */
test('partial then full payment moves invoice OPEN -> PARTIALLY_PAID -> PAID; overpay rejected', async () => {
  const customer = await makeCustomer();
  const inv = await makeInvoice(customer, 105.0);

  const first = await collectionService.createCollection({ customer_id: customer.id, invoice_id: inv.id, method: 'CASH', amount: 40 }, adminUser);
  assert.equal(await statusOf(inv.id), 'PARTIALLY_PAID');
  assert.equal(first.outstandingBalance, 65);

  await assert.rejects(
    collectionService.createCollection({ customer_id: customer.id, invoice_id: inv.id, method: 'CASH', amount: 65.01 }, adminUser),
    (e) => e.statusCode === 409
  );

  await collectionService.createCollection({ customer_id: customer.id, invoice_id: inv.id, method: 'BANK_TRANSFER', amount: 65, ref_no: 'TRX1' }, adminUser);
  assert.equal(await statusOf(inv.id), 'PAID');

  const rows = await db.prisma.collection.findMany({ where: { invoiceId: inv.id }, orderBy: { createdAt: 'asc' } });
  assert.equal(rows[1].method, 'BANK_TRANSFER', 'bank transfer must be stored as BANK_TRANSFER (was previously coerced to UPI)');
});

test('concurrent payments cannot overpay one invoice', async () => {
  const customer = await makeCustomer();
  const inv = await makeInvoice(customer, 100);
  const attempt = () => collectionService.createCollection({ customer_id: customer.id, invoice_id: inv.id, method: 'CASH', amount: 100 }, adminUser);
  const results = await Promise.allSettled([attempt(), attempt(), attempt()]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const paid = receivables.invoicePaid(await reload(inv.id));
  assert.equal(paid, 100);
});

test('post-dated cheque cannot be recorded as an immediate collection', async () => {
  const customer = await makeCustomer();
  const inv = await makeInvoice(customer, 100);
  await assert.rejects(
    collectionService.createCollection({ customer_id: customer.id, invoice_id: inv.id, method: 'CHEQUE', amount: 100, ref_no: '1', collected_at: new Date(Date.now() + 10 * 86400000).toISOString() }, adminUser),
    (e) => e.code === 'PDC_REQUIRED'
  );
});

/* ---------------- multi-invoice, on-account ---------------- */
test('auto-allocate spreads FIFO, remainder is on-account, then applied later; balance stays consistent', async () => {
  const customer = await makeCustomer();
  const older = await makeInvoice(customer, 60, new Date('2026-01-01'));
  const newer = await makeInvoice(customer, 80, new Date('2026-02-01'));
  const third = await makeInvoice(customer, 50, new Date('2026-03-01'));

  const result = await collectionService.createCollection(
    { customer_id: customer.id, method: 'CASH', amount: 200, auto_allocate: true, allow_on_account: true }, adminUser
  );
  assert.equal(result.receipt.onAccount, 10, 'leftover after 60+80+50=190 is 10');
  assert.equal(await statusOf(older.id), 'PAID');
  assert.equal(await statusOf(newer.id), 'PAID');
  assert.equal(await statusOf(third.id), 'PAID');

  let bal = await receivables.getCustomerBalance(customer.id);
  assert.equal(bal.invoiceOutstanding, 0);
  assert.equal(bal.unappliedOnAccount, 10);
  assert.equal(bal.netBalance, -10);

  // new invoice, apply the 10 on-account to it
  const fresh = await makeInvoice(customer, 25);
  const onAccountRow = await db.prisma.collection.findFirst({ where: { customerId: customer.id, invoiceId: null } });
  await assert.rejects(collectionService.applyOnAccount(onAccountRow.id, { allocations: [{ invoice_id: fresh.id, amount: 10.01 }] }, adminUser), (e) => e.code === 'EXCEEDS_UNAPPLIED');
  await collectionService.applyOnAccount(onAccountRow.id, { allocations: [{ invoice_id: fresh.id, amount: 10 }] }, adminUser);
  assert.equal(await statusOf(fresh.id), 'PARTIALLY_PAID');
  bal = await receivables.getCustomerBalance(customer.id);
  assert.equal(bal.unappliedOnAccount, 0);
  assert.equal(bal.invoiceOutstanding, 15);
  assert.equal(bal.netBalance, 15);
});

test('pure on-account receipt (no invoice) is recorded and counted as customer credit', async () => {
  const customer = await makeCustomer();
  const r = await collectionService.createCollection({ customer_id: customer.id, method: 'CARD', amount: 75 }, adminUser);
  assert.equal(r.invoiceId, null);
  const bal = await receivables.getCustomerBalance(customer.id);
  assert.equal(bal.unappliedOnAccount, 75);
});

test('reversing a receipt reopens the invoice and writes an attributed audit row', async () => {
  const customer = await makeCustomer();
  const inv = await makeInvoice(customer, 100);
  const c = await collectionService.createCollection({ customer_id: customer.id, invoice_id: inv.id, method: 'CASH', amount: 100 }, adminUser);
  assert.equal(await statusOf(inv.id), 'PAID');
  await assert.rejects(collectionService.reverseCollection(c.id, '  ', adminUser), (e) => e.code === 'REASON_REQUIRED');
  await collectionService.reverseCollection(c.id, 'entered in error', adminUser);
  assert.equal(await statusOf(inv.id), 'OPEN');

  const audits = await db.prisma.auditLog.findMany({ where: { entity: 'Collection', entityId: c.id }, orderBy: { id: 'asc' } });
  assert.deepEqual(audits.map((a) => a.action), ['RECEIPT_POSTED', 'COLLECTION_REVERSED']);
  assert.ok(audits.every((a) => a.userId === admin.id), 'audit rows carry the acting user id');
  assert.equal(audits[1].diffJson.reason, 'entered in error');
});

/* ---------------- PDC lifecycle ---------------- */
const pdcBase = (customer, extra = {}) => ({
  customer_id: customer.id, cheque_no: `CH${++seq}`, bank_name: 'ENBD', amount: 100,
  due_date: new Date(Date.now() - 86400000).toISOString(), ...extra
});

test('PDC: receive -> deposit -> realize applies planned allocation; invoice unchanged until realized', async () => {
  const customer = await makeCustomer();
  const inv = await makeInvoice(customer, 100);
  const pdc = await pdcService.receive(pdcBase(customer, { allocations: [{ invoice_id: inv.id, amount: 100 }] }), adminUser);
  assert.equal(pdc.status, 'PENDING');
  assert.equal(await statusOf(inv.id), 'OPEN', 'a cheque in hand must not reduce outstanding');
  assert.equal((await receivables.getCustomerBalance(customer.id)).pdcInHand, 100);

  await assert.rejects(pdcService.realize(pdc.id, adminUser), (e) => e.code === 'INVALID_PDC_TRANSITION');
  await pdcService.deposit(pdc.id, { deposit_ref: 'DEP1' }, adminUser);
  const out = await pdcService.realize(pdc.id, adminUser);
  assert.equal(out.pdc.status, 'REALIZED');
  assert.equal(await statusOf(inv.id), 'PAID');
  await assert.rejects(pdcService.realize(pdc.id, adminUser), (e) => e.code === 'INVALID_PDC_TRANSITION');

  const lines = await db.prisma.collection.findMany({ where: { pdcId: pdc.id } });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].method, 'CHEQUE');
});

test('PDC: cannot deposit before due date; duplicate cheque rejected', async () => {
  const customer = await makeCustomer();
  const data = pdcBase(customer, { due_date: new Date(Date.now() + 7 * 86400000).toISOString() });
  const pdc = await pdcService.receive(data, adminUser);
  await assert.rejects(pdcService.deposit(pdc.id, {}, adminUser), (e) => e.code === 'PDC_NOT_DUE');
  await assert.rejects(pdcService.receive(data, adminUser), (e) => e.code === 'DUPLICATE_CHEQUE');
});

test('PDC: bounce after realization reverses receipts and reopens invoice; bounce before realization has no financial effect', async () => {
  const customer = await makeCustomer();
  const inv = await makeInvoice(customer, 100);
  const pdc = await pdcService.receive(pdcBase(customer, { allocations: [{ invoice_id: inv.id, amount: 100 }] }), adminUser);
  await pdcService.deposit(pdc.id, {}, adminUser);
  await pdcService.realize(pdc.id, adminUser);
  await assert.rejects(pdcService.bounce(pdc.id, {}, adminUser), (e) => e.code === 'REASON_REQUIRED');
  const bounced = await pdcService.bounce(pdc.id, { reason: 'insufficient funds', charges: 50 }, adminUser);
  assert.equal(bounced.pdc.status, 'BOUNCED');
  assert.equal(bounced.reversedLines, 1);
  assert.equal(await statusOf(inv.id), 'OPEN');
  assert.equal(Number(bounced.pdc.bounceCharges), 50);

  const inv2 = await makeInvoice(customer, 100);
  const pdc2 = await pdcService.receive(pdcBase(customer, { allocations: [{ invoice_id: inv2.id, amount: 100 }] }), adminUser);
  await pdcService.deposit(pdc2.id, {}, adminUser);
  const b2 = await pdcService.bounce(pdc2.id, { reason: 'stopped by drawer' }, adminUser);
  assert.equal(b2.reversedLines, 0);
  assert.equal(await statusOf(inv2.id), 'OPEN');
});

test('PDC: realize with invoice already paid elsewhere puts clipped remainder on account', async () => {
  const customer = await makeCustomer();
  const inv = await makeInvoice(customer, 100);
  const pdc = await pdcService.receive(pdcBase(customer, { amount: 100, allocations: [{ invoice_id: inv.id, amount: 100 }] }), adminUser);
  await collectionService.createCollection({ customer_id: customer.id, invoice_id: inv.id, method: 'CASH', amount: 70 }, adminUser);
  await pdcService.deposit(pdc.id, {}, adminUser);
  const out = await pdcService.realize(pdc.id, adminUser);
  assert.equal(await statusOf(inv.id), 'PAID');
  assert.equal(out.receipt.onAccount, 70);
  assert.equal((await receivables.getCustomerBalance(customer.id)).unappliedOnAccount, 70);
});

test('PDC: cancel only from PENDING; every transition is audited', async () => {
  const customer = await makeCustomer();
  const pdc = await pdcService.receive(pdcBase(customer), adminUser);
  await pdcService.cancel(pdc.id, { reason: 'returned to customer' }, adminUser);
  await assert.rejects(pdcService.deposit(pdc.id, {}, adminUser), (e) => e.code === 'INVALID_PDC_TRANSITION');
  const audits = await db.prisma.auditLog.findMany({ where: { entity: 'PDC', entityId: pdc.id }, orderBy: { id: 'asc' } });
  assert.deepEqual(audits.map((a) => a.action), ['PDC_RECEIVED', 'PDC_CANCELLED']);
});
