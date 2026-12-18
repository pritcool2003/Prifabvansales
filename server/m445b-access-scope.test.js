/**
 * M4.4.5B access-control correction (database tests, REAL API, per-file scratch database only).
 * A SALESMAN must receive invoice-level and receipt-level detail only for what that salesman owns or collected, on customers the
 * salesman could also collect from; customer-wide balance and aging stay intact; office roles keep full access; nothing about
 * collection creation, idempotency or financial posting changes.
 * Run ONLY through scripts/run-tests.js (the isolation guard in test.before refuses anything else).
 */
const crypto = require('crypto');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKit, num, db } = require('./m441-helpers');

const kit = createKit('m445acc');
let T1; let T2; let sales; let sales2; let acct; let admin; let salesId; let sales2Id; let adminId;

test.before(async () => {
  const url = new URL(process.env.DATABASE_URL || 'postgresql://none/none');
  assert.match(url.pathname.slice(1), /^vansales_t_/, `refusing to run against database "${url.pathname.slice(1)}"`);
  assert.notEqual(url.port || '5432', '5432'); assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname));
  await kit.start({ acct: 'ACCOUNTANT', admin: 'ADMIN', sup: 'SUPERVISOR', aud: 'AUDITOR', wh: 'WAREHOUSE', sales: 'SALESMAN', sales2: 'SALESMAN', salesBeat: 'SALESMAN', salesNoTerr: 'SALESMAN' });
  T1 = await db.prisma.territory.create({ data: { name: kit.uniq('T1') } }); T2 = await db.prisma.territory.create({ data: { name: kit.uniq('T2') } });
  for (const k of ['sales', 'sales2', 'salesBeat']) await db.prisma.user.update({ where: { id: kit.creds[k].id }, data: { territoryId: T1.id } });
  ({ sales, sales2, acct, admin } = { sales: kit.tokens.sales, sales2: kit.tokens.sales2, acct: kit.tokens.acct, admin: kit.tokens.admin });
  salesId = kit.creds.sales.id; sales2Id = kit.creds.sales2.id; adminId = kit.creds.admin.id;
});
test.after(() => kit.stop());

const cust = (territory = T1) => kit.customer({ territoryId: territory.id });
const inv = async (c, total, owner, createdAt) => {
  const order = await db.prisma.order.create({ data: { customerId: c.id, orderNumber: kit.uniq('O'), totalAmount: total, ...(owner ? { salesmanId: owner } : {}) } });
  return db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: kit.uniq('I'), subtotal: total, grandTotal: total, ...(createdAt ? { createdAt } : {}) } });
};
const push = async (token, payload, key = kit.uniq('REQ')) => {
  const r = await kit.call('POST', '/api/sync/push', token, { operations: [{ entity: 'collections', action: 'create', clientRequestId: key, payload: { ...payload, clientRequestId: key } }] });
  return { key, ...r.body.results[0] };
};
const statement = (token, c, query = '') => kit.call('GET', `/api/mobile/customers/${c.id}/statement${query}`, token);
const ledger = (token, c, query = '') => kit.call('GET', `/api/mobile/customers/${c.id}/ledger${query}`, token);
const keysDeep = (o, acc = new Set()) => { if (Array.isArray(o)) o.forEach((x) => keysDeep(x, acc)); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { acc.add(k); keysDeep(v, acc); } return acc; };
const FORBIDDEN_KEYS = /^(receivedById|clientRequestId|pdcId|salesmanId|appliedById|userId|order|deletedAt|allocations|updatedAt)$/;

/** The reference customer: own, colleague's, ownerless and admin-owned invoices plus receipts by two salesmen. */
async function world() {
  const c = await cust(); const day = 86400000;
  const A = await inv(c, 100, salesId, new Date(Date.now() - 3 * day)); const B = await inv(c, 60, salesId, new Date(Date.now() - 2 * day));
  const C = await inv(c, 70, sales2Id, new Date(Date.now() - 40 * day)); const D = await inv(c, 30, null, new Date(Date.now() - 70 * day)); const E = await inv(c, 25, adminId, new Date(Date.now() - 100 * day));
  assert.equal((await push(sales, { customer_id: c.id, invoice_id: B.id, method: 'CASH', amount: 20, ref_no: 'OWN-1' })).status, 'synced');
  const colleague = await push(sales2, { customer_id: c.id, invoice_id: C.id, method: 'CASH', amount: 20, ref_no: 'COLL-1' }); assert.equal(colleague.status, 'synced');
  const ownCredit = await push(sales, { customer_id: c.id, method: 'BANK_TRANSFER', amount: 15, ref_no: 'OWN-ACC' }); assert.equal(ownCredit.status, 'synced');
  const theirCredit = await push(sales2, { customer_id: c.id, method: 'BANK_TRANSFER', amount: 12, ref_no: 'COLL-ACC' }); assert.equal(theirCredit.status, 'synced');
  return { c, A, B, C, D, E };
}

test('P1 salesman statement: openInvoices holds ONLY the salesman\'s own open invoices, with their outstanding balances', async () => {
  const { c, A, B } = await world();
  const r = await statement(sales, c); assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.openInvoices.map((i) => [i.id, i.outstanding]), [[A.id, 100], [B.id, 40]]);
});

test('P2 other salesmen\'s open invoices (colleague, ownerless, admin-owned) appear ONLY as an anonymous aggregate: nothing identifying anywhere in the body', async () => {
  const { c, C, D, E } = await world();
  const r = await statement(sales, c); const body = JSON.stringify(r.body);
  assert.deepEqual(Object.keys(r.body.otherOpenInvoices).sort(), ['count', 'outstanding']);
  assert.deepEqual([r.body.otherOpenInvoices.count, num(r.body.otherOpenInvoices.outstanding)], [3, 50 + 30 + 25]);
  for (const hidden of [C, D, E]) for (const needle of [hidden.id, hidden.invoiceNo, hidden.orderId]) assert.ok(!body.includes(needle), `leaked ${needle}`);
  for (const id of [sales2Id, adminId]) assert.ok(!body.includes(id), 'no salesman identity');
  const aggregateOnly = await statement(sales, await (async () => { const x = await cust(); await inv(x, 10, sales2Id); return x; })());
  assert.deepEqual([aggregateOnly.body.openInvoices.length, aggregateOnly.body.otherOpenInvoices.count], [0, 1], 'the aggregate cannot be used to pick an invoice: there is no id in it');
});

test('P3 customer-wide balance and aging stay correct and identical to what the office sees; the server still computes them', async () => {
  const { c } = await world();
  const own = (await statement(sales, c)).body; const office = (await statement(acct, c)).body;
  assert.deepEqual(own.balance, office.balance); assert.deepEqual(own.aging, office.aging);
  assert.equal(own.balance.invoiceOutstanding, 100 + 40 + 50 + 30 + 25); assert.equal(own.balance.unappliedOnAccount, 27); assert.equal(own.balance.netBalance, 245 - 27);
  assert.equal(own.balance.openInvoiceCount, 5);
  assert.deepEqual(own.aging, { current: 140, d31_60: 50, d61_90: 30, over90: 25 }, 'A 100 + B 40 current, colleague 50, ownerless 30, admin-owned 25: all customer-wide');
  assert.equal(Object.values(own.aging).reduce((a, b) => a + b, 0), 245, 'aging buckets still add up to the customer-wide outstanding');
  assert.equal(office.openInvoices.length, 5); assert.equal('otherOpenInvoices' in office, false, 'office view unchanged');
});

test('P4 salesman receives only the receipts he collected (recent and unapplied); the customer-wide effect of the others stays in the balance', async () => {
  const { c } = await world();
  const mine = await db.prisma.collection.findMany({ where: { customerId: c.id, receivedById: salesId } });
  const body = (await statement(sales, c)).body; const all = (await statement(acct, c)).body;
  assert.deepEqual(body.recentReceipts.map((x) => x.receiptNo).sort(), mine.map((x) => x.receiptNo).sort());
  assert.deepEqual(body.unappliedReceipts.map((x) => num(x.unapplied)), [15]);
  assert.equal(all.recentReceipts.length, 4); assert.equal(all.unappliedReceipts.length, 2);
  assert.equal(body.balance.unappliedOnAccount, 27, 'the colleague\'s on-account credit still reduces the customer-wide figure');
  assert.deepEqual([body.unappliedCredits.length, body.openDebits.length], [0, 0], 'customer-level note lists are withheld; their totals stay in balance');
  assert.ok(!JSON.stringify(body).includes('COLL-'), 'no colleague receipt number');
});

test('P5 salesman ledger: own invoices and own collections only; the office sees everything', async () => {
  const { c, A, B } = await world();
  const own = await ledger(sales, c); assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.deepEqual(own.body.invoices.map((i) => i.id).sort(), [A.id, B.id].sort());
  const mine = await db.prisma.collection.findMany({ where: { customerId: c.id, receivedById: salesId } });
  assert.deepEqual(own.body.collections.map((x) => x.id).sort(), mine.map((x) => x.id).sort());
  const office = await ledger(acct, c); assert.equal(office.body.invoices.length, 5); assert.equal(office.body.collections.length, 4);
  assert.ok(!JSON.stringify(own.body).includes('COLL-'));
});

test('P6 internal and unnecessary fields are absent for a salesman at every nesting level; ledger collection rows follow a whitelist', async () => {
  const { c } = await world();
  for (const r of [await statement(sales, c), await ledger(sales, c)]) {
    const found = [...keysDeep(r.body)].filter((k) => FORBIDDEN_KEYS.test(k)); assert.deepEqual(found, [], `forbidden keys: ${found}`);
  }
  const l = (await ledger(sales, c)).body;
  for (const row of l.collections) assert.deepEqual(Object.keys(row).sort(), ['amount', 'collectedAt', 'createdAt', 'id', 'invoiceId', 'method', 'receiptNo', 'refNo']);
  for (const row of l.invoices) assert.deepEqual(Object.keys(row).sort(), ['grandTotal', 'id', 'invoiceDate', 'invoiceNumber', 'outstanding', 'paid', 'status']);
  const s = (await statement(sales, c)).body;
  assert.deepEqual(Object.keys(s).sort(), ['aging', 'asOf', 'balance', 'customer', 'openDebits', 'openInvoices', 'otherOpenInvoices', 'recentReceipts', 'unappliedCredits', 'unappliedReceipts']);
  assert.deepEqual(Object.keys(s.customer).sort(), ['creditDays', 'creditLimit', 'id', 'isBlocked', 'name']);
  const office = await ledger(acct, c); assert.ok(office.body.collections.every((x) => 'receivedById' in x), 'office rows are unchanged raw rows');
});

test('P7 ADMIN and ACCOUNTANT keep full access: every invoice and receipt, any territory', async () => {
  const { c } = await world(); const far = await cust(T2); const farInv = await inv(far, 55, sales2Id);
  for (const token of [acct, admin]) {
    const s = await statement(token, c); assert.equal(s.status, 200); assert.equal(s.body.openInvoices.length, 5); assert.equal('otherOpenInvoices' in s.body, false);
    const l = await ledger(token, c); assert.equal(l.status, 200); assert.equal(l.body.invoices.length, 5);
    const x = await statement(token, far); assert.deepEqual([x.status, x.body.openInvoices.map((i) => i.id)], [200, [farInv.id]], 'office roles are not limited to a territory');
  }
});

test('P8 SUPERVISOR, AUDITOR and WAREHOUSE remain denied on the mobile statement and ledger; unauthenticated is refused', async () => {
  const { c } = await world();
  for (const key of ['sup', 'aud', 'wh']) for (const fn of [statement, ledger]) assert.equal((await fn(kit.tokens[key], c)).status, 403, `${key} ${fn.name}`);
  for (const fn of [statement, ledger]) assert.ok([401, 403].includes((await fn(undefined, c)).status));
});

test('P9 customer territory restriction: another territory, no territory and unknown customers give 404 for a salesman', async () => {
  const { c } = await world(); const far = await cust(T2); await inv(far, 40, sales2Id);
  assert.equal((await statement(sales, c)).status, 200);
  for (const target of [far, { id: crypto.randomUUID() }]) for (const fn of [statement, ledger]) assert.equal((await fn(sales, target)).status, 404);
  for (const fn of [statement, ledger]) assert.equal((await fn(kit.tokens.salesNoTerr, c)).status, 404, 'a salesman without a territory cannot collect, so no invoice detail either');
});

test('P10 beat plan versus territory: the STRICTER rule applies (customer on the beat plan AND in the salesman territory); the discrepancy is documented, not widened', async () => {
  const token = kit.tokens.salesBeat; const beatId = kit.creds.salesBeat.id;
  const inTerr = await cust(T1); const outTerr = await cust(T2); await inv(inTerr, 10, beatId); await inv(outTerr, 10, beatId);
  const plan = await db.prisma.beatPlan.create({ data: { name: kit.uniq('BP'), salesmanId: beatId, startDate: new Date(), isActive: true, items: { create: [{ customerId: outTerr.id, dayOfWeek: 'MONDAY' }] } } });
  assert.equal((await statement(token, outTerr)).status, 404, 'on the beat plan but outside the territory: the collection rule refuses, so no detail');
  assert.equal((await statement(token, inTerr)).status, 404, 'in the territory but not on the active beat plan: the reading scope excludes it');
  await db.prisma.beatPlanItem.create({ data: { beatPlanId: plan.id, customerId: inTerr.id, dayOfWeek: 'TUESDAY' } });
  assert.equal((await statement(token, inTerr)).status, 200); assert.equal((await ledger(token, inTerr)).status, 200);
  assert.equal((await statement(token, outTerr)).status, 404, 'still refused');
});

test('P11 identifier tampering cannot disclose another salesman\'s data: query parameters, invoice ids and other print/list routes', async () => {
  const { c, A, B, C } = await world();
  const tampered = (await statement(sales, c, `?salesmanId=${sales2Id}&ownerSalesmanId=${sales2Id}&invoiceId=${C.id}&customerId=${C.id}`)).body;
  assert.deepEqual(tampered.openInvoices.map((i) => i.id), [A.id, B.id]); // own invoices only, whatever the query says
  assert.ok(!JSON.stringify(tampered).includes(C.invoiceNo));
  assert.equal((await kit.call('GET', `/api/mobile/print/invoices/${C.id}`, sales)).status, 404);
  const listed = (await kit.call('GET', '/api/mobile/invoices', sales)).body.data.map((i) => i.id); assert.ok(listed.includes(A.id) && !listed.includes(C.id));
  assert.equal((await ledger(sales, c, `?salesmanId=${sales2Id}`)).body.invoices.some((i) => i.id === C.id), false);
});

test('P12 collection creation, idempotency and financial effect are intact: own invoice collectable and replay-safe, a colleague\'s refused (404), statement and others-aggregate follow', async () => {
  const { c, A, C } = await world();
  const before = (await statement(acct, c)).body.balance;
  const first = await push(sales, { customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 40, ref_no: 'OWN-2' }); assert.equal(first.status, 'synced', JSON.stringify(first));
  const replay = await push(sales, { customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 40, ref_no: 'OWN-2' }, first.key); assert.equal(replay.replayed, true);
  assert.equal(await db.prisma.collection.count({ where: { clientRequestId: first.key } }), 1);
  const foreign = await push(sales, { customer_id: c.id, invoice_id: C.id, method: 'CASH', amount: 5 }); assert.deepEqual([foreign.status, foreign.statusCode, foreign.code], ['failed', 404, 'INVOICE_NOT_FOUND']);
  const s = (await statement(sales, c)).body;
  assert.equal(s.openInvoices.find((i) => i.id === A.id).outstanding, 60); assert.equal(s.balance.invoiceOutstanding, before.invoiceOutstanding - 40);
  assert.equal(s.otherOpenInvoices.count, 3); assert.equal(s.recentReceipts.length, 3);
});
