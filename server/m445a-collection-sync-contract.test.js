/**
 * M4.4.5A: contract and offline-safety tests for collections pushed through /api/sync/push (the path the mobile app uses).
 * TESTS ONLY: they pin down what the server does TODAY (multi-invoice, partial, on-account, rejections, replay, key reuse,
 * in-progress keys) so M4.4.5B/C can change the mobile app without guessing. No application behaviour is changed here.
 *
 * Every file run by scripts/run-tests.js gets its OWN scratch database; this file refuses to run against anything else
 * (see the isolation guard in test.before). Financial contracts are asserted on database rows (collections, invoice status,
 * audit rows, outbox events, customer balance), not only on HTTP status codes.
 */
const crypto = require('crypto');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKit, num, balance, db } = require('./m441-helpers');
const { hashRequest } = require('./services/idempotencyService');

const kit = createKit('m445a');
let sales; let acct; let salesId; let territory; let otherTerritory;

test.before(async () => {
  // Isolation guard: only the per-file scratch database created by scripts/run-tests.js (vansales_t_*), never port 5432.
  const url = new URL(process.env.DATABASE_URL || 'postgresql://none/none');
  assert.match(url.pathname.slice(1), /^vansales_t_/, `refusing to run against database "${url.pathname.slice(1)}"`);
  assert.notEqual(url.port || '5432', '5432', 'refusing to run on the default PostgreSQL port');
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'scratch databases are local only');
  await kit.start({ acct: 'ACCOUNTANT', sales: 'SALESMAN', sales2: 'SALESMAN' });
  territory = await db.prisma.territory.create({ data: { name: kit.uniq('TERR') } });
  otherTerritory = await db.prisma.territory.create({ data: { name: kit.uniq('TERR') } });
  await db.prisma.user.update({ where: { id: kit.creds.sales.id }, data: { territoryId: territory.id } });
  sales = kit.tokens.sales; acct = kit.tokens.acct; salesId = kit.creds.sales.id;
});
test.after(() => kit.stop());

/* ---------- fixtures ---------- */
const cust = (extra = {}) => kit.customer({ territoryId: territory.id, ...extra });
const inv = async (c, total, { owner = salesId, createdAt } = {}) => {
  const order = await db.prisma.order.create({ data: { customerId: c.id, orderNumber: kit.uniq('O'), totalAmount: total, salesmanId: owner } });
  return db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: kit.uniq('I'), subtotal: total, grandTotal: total, ...(createdAt ? { createdAt } : {}) } });
};
const rowsOf = (c) => db.prisma.collection.findMany({ where: { customerId: c.id }, orderBy: { receiptNo: 'asc' } });
const statusOf = async (i) => (await db.prisma.invoice.findUnique({ where: { id: i.id } })).status;
const net = async (c) => (await balance(kit, acct, c.id));
/** Numeric strings become numbers so a first response and its replay can be compared by value. */
const numeric = (o) => JSON.parse(JSON.stringify(o), (k, v) => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v));
const money = (n) => Math.round(Number(n) * 100) / 100;
/** The operation exactly as the mobile sync engine sends it (payload carries the same clientRequestId). */
const push = async (payload, key = kit.uniq('REQ'), token = sales) => {
  const r = await kit.call('POST', '/api/sync/push', token, { operations: [{ entity: 'collections', action: 'create', clientRequestId: key, payload: { ...payload, clientRequestId: key } }] });
  return { http: r.status, key, ...r.body.results[0] };
};
/** Everything a rejected or replayed push must leave untouched. */
const snapshot = async (c, invoices) => JSON.stringify({
  rows: (await rowsOf(c)).map((r) => [r.receiptNo, r.invoiceId, num(r.amount), r.clientRequestId, r.deletedAt]),
  invoices: await Promise.all(invoices.map(async (i) => [i.id, await statusOf(i)])),
  balance: (await net(c)).netBalance,
  audits: await db.prisma.auditLog.count({ where: { entity: 'Collection', entityId: { in: (await rowsOf(c)).map((r) => r.id) } } })
});
// receipt numbers look like RC-25-00009 (series prefix, year, running number); extra lines of one receipt append -2, -3 ...
const receiptNumber = (receiptNo) => Number(receiptNo.match(/^RC-\d+-(\d+)/)[1]);

/* ---------- 0. the checking tool itself ---------- */
test('S0 negative control: the snapshot used by the "nothing changed" assertions does detect a created receipt, an invoice status change and a balance change', async () => {
  const c = await cust(); const A = await inv(c, 100); const empty = await snapshot(c, [A]);
  assert.equal(empty, await snapshot(c, [A]), 'stable while nothing happens');
  assert.equal((await push({ customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 100 })).status, 'synced');
  const after = JSON.parse(await snapshot(c, [A])); const was = JSON.parse(empty);
  assert.notDeepEqual(after.rows, was.rows); assert.notDeepEqual(after.invoices, was.invoices); assert.notEqual(after.balance, was.balance); assert.notEqual(after.audits, was.audits);
});

/* ---------- 1. multi-invoice with explicit amounts ---------- */
test('S1 multi-invoice receipt through the sync push: one row per invoice, one receipt number, invoices settle correctly, ledger and audit agree', async () => {
  const c = await cust(); const A = await inv(c, 100); const B = await inv(c, 60); const C = await inv(c, 50);
  const r = await push({ customer_id: c.id, method: 'CASH', amount: 150, ref_no: 'RCPT-S1', allocations: [{ invoice_id: A.id, amount: 100 }, { invoice_id: B.id, amount: 50 }] });
  assert.equal(r.status, 'synced', JSON.stringify(r)); assert.equal(r.statusCode, 201); assert.equal(r.replayed, false);

  const rows = await rowsOf(c); assert.equal(rows.length, 2);
  const byInvoice = Object.fromEntries(rows.map((x) => [x.invoiceId, num(x.amount)]));
  assert.deepEqual(byInvoice, { [A.id]: 100, [B.id]: 50 });
  assert.match(rows[0].receiptNo, /^RC-\d+-\d+$/); assert.equal(rows[1].receiptNo, `${rows[0].receiptNo}-2`, 'second line carries the -2 suffix of the same receipt number');
  assert.equal(rows[0].clientRequestId, r.key, 'only the first line carries the idempotency key'); assert.equal(rows[1].clientRequestId, null);
  assert.deepEqual(rows.map((x) => [x.method, x.refNo, x.receivedById, x.deletedAt]), [['CASH', 'RCPT-S1', salesId, null], ['CASH', 'RCPT-S1', salesId, null]]);
  assert.deepEqual([await statusOf(A), await statusOf(B), await statusOf(C)], ['PAID', 'PARTIALLY_PAID', 'OPEN']);
  const bal = await net(c); assert.deepEqual([money(bal.invoiceOutstanding), money(bal.unappliedOnAccount), money(bal.netBalance)], [60, 0, 60], 'B 10 + C 50 still owed');

  const audits = await db.prisma.auditLog.findMany({ where: { entity: 'Collection', entityId: rows[0].id, action: 'RECEIPT_POSTED' } });
  assert.equal(audits.length, 1); assert.deepEqual(audits[0].diffJson.allocations, [{ invoiceId: A.id, amount: 100 }, { invoiceId: B.id, amount: 50 }]); assert.equal(audits[0].diffJson.onAccount, 0);
  assert.equal(await db.prisma.integrationOutboxEvent.count({ where: { aggregateType: 'Collection', aggregateId: { in: rows.map((x) => x.id) } } }), 2, 'one outbox event per line');

  // response mapping the mobile reconciliation will rely on
  const res = r.resource;
  assert.equal(res.id, rows[0].id, 'resource.id is the FIRST line only'); assert.equal(res.receiptNo, rows[0].receiptNo); assert.equal(res.invoiceId, A.id);
  assert.deepEqual(res.receipt, { receiptNo: rows[0].receiptNo, allocations: [{ invoiceId: A.id, amount: 100 }, { invoiceId: B.id, amount: 50 }], onAccount: 0, lines: 2 });
  assert.equal(Number(res.amount), 100, 'resource.amount is the first line (a Decimal serialised as a string), not the receipt total');
  assert.equal(Number(res.outstandingBalance), 0, 'outstandingBalance describes the first invoice only');
  assert.equal('status' in res, false, 'the response has no status field: the mobile engine therefore records SYNCED');
});

/* ---------- 2. partial allocation and on-account remainder ---------- */
test('S2 partial allocation with allow_on_account: the remainder becomes an on-account row (no invoice) in the same receipt', async () => {
  const c = await cust(); const A = await inv(c, 100);
  const r = await push({ customer_id: c.id, method: 'BANK_TRANSFER', amount: 80, ref_no: 'TRX-S2', allocations: [{ invoice_id: A.id, amount: 30 }], allow_on_account: true });
  assert.equal(r.status, 'synced', JSON.stringify(r));
  const rows = await rowsOf(c); assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((x) => [x.invoiceId, num(x.amount)]), [[A.id, 30], [null, 50]], 'invoice line first, on-account line last');
  assert.equal(rows[1].receiptNo, `${rows[0].receiptNo}-2`); assert.equal(rows[1].clientRequestId, null);
  assert.equal(await statusOf(A), 'PARTIALLY_PAID');
  const bal = await net(c); assert.deepEqual([money(bal.invoiceOutstanding), money(bal.unappliedOnAccount), money(bal.netBalance)], [70, 50, 20]);
  assert.deepEqual(r.resource.receipt, { receiptNo: rows[0].receiptNo, allocations: [{ invoiceId: A.id, amount: 30 }], onAccount: 50, lines: 2 });
  assert.equal(r.resource.invoiceId, A.id, 'resource describes the invoice line; the on-account amount is only visible in receipt.onAccount');
});

test('S3 a partial allocation WITHOUT allow_on_account is rejected whole (409 UNALLOCATED_REMAINDER): no rows, no status change, no audit', async () => {
  const c = await cust(); const A = await inv(c, 100); const before = await snapshot(c, [A]);
  const r = await push({ customer_id: c.id, method: 'CASH', amount: 80, allocations: [{ invoice_id: A.id, amount: 30 }] });
  assert.deepEqual([r.status, r.statusCode, r.code], ['failed', 409, 'UNALLOCATED_REMAINDER'], JSON.stringify(r));
  assert.equal(await snapshot(c, [A]), before);
  // the failed key is re-executable with the same payload (a FAILED idempotency record re-runs) and fails the same way
  const again = await push({ customer_id: c.id, method: 'CASH', amount: 80, allocations: [{ invoice_id: A.id, amount: 30 }] }, r.key);
  assert.deepEqual([again.status, again.statusCode, again.code], ['failed', 409, 'UNALLOCATED_REMAINDER']);
  assert.equal(await snapshot(c, [A]), before);
});

test('S4 auto_allocate is FIFO by invoice date, the leftover goes on account when allowed, all in one receipt', async () => {
  const c = await cust(); const day = 86400000;
  const A = await inv(c, 100, { createdAt: new Date(Date.now() - 2 * day) }); const B = await inv(c, 60, { createdAt: new Date(Date.now() - day) });
  const r = await push({ customer_id: c.id, method: 'CASH', amount: 170, auto_allocate: true, allow_on_account: true });
  assert.equal(r.status, 'synced', JSON.stringify(r));
  const rows = await rowsOf(c); assert.deepEqual(rows.map((x) => [x.invoiceId, num(x.amount)]), [[A.id, 100], [B.id, 60], [null, 10]]);
  assert.deepEqual(rows.map((x) => x.receiptNo), [rows[0].receiptNo, `${rows[0].receiptNo}-2`, `${rows[0].receiptNo}-3`]);
  assert.deepEqual([await statusOf(A), await statusOf(B)], ['PAID', 'PAID']);
  const bal = await net(c); assert.deepEqual([money(bal.invoiceOutstanding), money(bal.unappliedOnAccount), money(bal.netBalance)], [0, 10, -10]);
  assert.equal(r.resource.receipt.lines, 3);
});

/* ---------- 3. pure on-account ---------- */
test('S5 pure on-account receipt through the sync push (no invoice, no allocations): one row with a null invoice, counted as customer credit', async () => {
  const c = await cust(); const A = await inv(c, 100);
  const r = await push({ customer_id: c.id, method: 'BANK_TRANSFER', amount: 75, ref_no: 'TRX-S5' });
  assert.equal(r.status, 'synced', JSON.stringify(r));
  const rows = await rowsOf(c); assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].invoiceId, num(rows[0].amount), rows[0].method, rows[0].refNo, rows[0].clientRequestId], [null, 75, 'BANK_TRANSFER', 'TRX-S5', r.key]);
  assert.equal(await statusOf(A), 'OPEN', 'no invoice is touched');
  const bal = await net(c); assert.deepEqual([money(bal.invoiceOutstanding), money(bal.unappliedOnAccount), money(bal.netBalance)], [100, 75, 25]);
  assert.equal(r.resource.invoiceId, null); assert.equal(r.resource.outstandingBalance, undefined, 'no outstandingBalance for an on-account receipt');
  assert.deepEqual(r.resource.receipt, { receiptNo: rows[0].receiptNo, allocations: [], onAccount: 75, lines: 1 });
  const audit = await db.prisma.auditLog.findMany({ where: { entity: 'Collection', entityId: rows[0].id, action: 'RECEIPT_POSTED' } });
  assert.equal(audit.length, 1); assert.equal(audit[0].diffJson.onAccount, 75);
});

/* ---------- 4. over-allocation and invalid input ---------- */
const bad = [
  ['an allocation larger than the invoice outstanding', (c, i) => ({ amount: 150, allocations: [{ invoice_id: i.A.id, amount: 150 }] }), 409, 'DUPLICATE_PAYMENT'],
  ['allocations that add up to more than the receipt', (c, i) => ({ amount: 50, allocations: [{ invoice_id: i.A.id, amount: 30 }, { invoice_id: i.B.id, amount: 30 }] }), 400, 'ALLOCATION_EXCEEDS_RECEIPT'],
  ['the same invoice twice in one receipt', (c, i) => ({ amount: 20, allocations: [{ invoice_id: i.A.id, amount: 10 }, { invoice_id: i.A.id, amount: 10 }] }), 400, 'DUPLICATE_ALLOCATION'],
  ['a zero allocation', (c, i) => ({ amount: 10, allocations: [{ invoice_id: i.A.id, amount: 0 }] }), 400, 'INVALID_ALLOCATION'],
  ['a negative allocation', (c, i) => ({ amount: 10, allocations: [{ invoice_id: i.A.id, amount: -5 }] }), 400, 'INVALID_ALLOCATION'],
  ['a zero receipt amount', (c, i) => ({ amount: 0, allocations: [{ invoice_id: i.A.id, amount: 10 }] }), 400, 'INVALID_COLLECTION'],
  ['a missing customer', (c, i) => ({ customer_id: undefined, amount: 10, allocations: [{ invoice_id: i.A.id, amount: 10 }] }), 400, 'INVALID_COLLECTION'],
  ['an unknown invoice', () => ({ amount: 10, allocations: [{ invoice_id: crypto.randomUUID(), amount: 10 }] }), 404, 'INVOICE_NOT_FOUND'],
  ['an invoice that belongs to another customer', (c, i) => ({ amount: 10, allocations: [{ invoice_id: i.foreign.id, amount: 10 }] }), 404, 'INVOICE_NOT_FOUND'],
  ['an invoice of another salesman', (c, i) => ({ amount: 10, allocations: [{ invoice_id: i.otherSalesman.id, amount: 10 }] }), 404, 'INVOICE_NOT_FOUND'],
  ['one valid line and one over-outstanding line (the whole receipt is refused, the valid line is not kept)', (c, i) => ({ amount: 110, allocations: [{ invoice_id: i.A.id, amount: 50 }, { invoice_id: i.B.id, amount: 60 }] }), 409, 'DUPLICATE_PAYMENT'],
  ['an unsupported payment method', (c, i) => ({ method: 'GOLD', amount: 10, allocations: [{ invoice_id: i.A.id, amount: 10 }] }), 400, 'INVALID_METHOD'],
  ['a CHEQUE dated more than 24 hours ahead', (c, i) => ({ method: 'CHEQUE', collected_at: new Date(Date.now() + 3 * 86400000).toISOString(), amount: 10, allocations: [{ invoice_id: i.A.id, amount: 10 }] }), 400, 'PDC_REQUIRED'],
  ['an on-account receipt for an unknown customer', () => ({ customer_id: crypto.randomUUID(), amount: 10 }), 404, 'CUSTOMER_NOT_FOUND'],
  ['an on-account receipt for a customer outside the salesman territory', (c, i) => ({ customer_id: i.outsider.id, amount: 10 }), 404, 'CUSTOMER_NOT_FOUND'],
  ['a single-invoice receipt above the outstanding (legacy shape)', (c, i) => ({ invoice_id: i.A.id, amount: 101 }), 409, 'DUPLICATE_PAYMENT']
];
for (const [name, build, statusCode, code] of bad) {
  test(`S6 rejected: ${name} -> ${statusCode} ${code}, and nothing is created or changed`, async () => {
    const c = await cust(); const A = await inv(c, 100); const B = await inv(c, 40);
    const stranger = await cust(); const foreign = await inv(stranger, 90);
    const otherSalesman = await inv(c, 70, { owner: kit.creds.sales2.id });
    const outsider = await kit.customer({ territoryId: otherTerritory.id });
    const before = await snapshot(c, [A, B, otherSalesman]); const strangerBefore = await snapshot(stranger, [foreign]);
    const body = { customer_id: c.id, method: 'CASH', ...build(c, { A, B, foreign, otherSalesman, outsider }) };
    const r = await push(body);
    assert.deepEqual([r.status, r.statusCode, r.code], ['failed', statusCode, code], JSON.stringify(r));
    assert.equal(await snapshot(c, [A, B, otherSalesman]), before, 'no row, no invoice status change, no balance change, no audit');
    assert.equal(await snapshot(stranger, [foreign]), strangerBefore);
    assert.equal(await db.prisma.collection.count({ where: { clientRequestId: r.key } }), 0);
  });
}

test('S7 a settled invoice is refused (409 INVOICE_ALREADY_SETTLED) and a reference already used on the invoice is refused (409 DUPLICATE_PAYMENT) in the single-invoice shape', async () => {
  const c = await cust(); const A = await inv(c, 100); const B = await inv(c, 250);
  assert.equal((await push({ customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 100 })).status, 'synced');
  assert.equal(await statusOf(A), 'PAID');
  const settled = await push({ customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 10 });
  assert.deepEqual([settled.status, settled.statusCode, settled.code], ['failed', 409, 'INVOICE_ALREADY_SETTLED']);
  assert.equal((await push({ customer_id: c.id, invoice_id: B.id, method: 'BANK_TRANSFER', amount: 100, ref_no: 'TRX-S7' })).status, 'synced');
  const dup = await push({ customer_id: c.id, invoice_id: B.id, method: 'BANK_TRANSFER', amount: 50, ref_no: 'TRX-S7' });
  assert.deepEqual([dup.status, dup.statusCode, dup.code], ['failed', 409, 'DUPLICATE_PAYMENT']);
  assert.equal((await rowsOf(c)).length, 2, 'only the two accepted receipts exist');
  assert.equal(await statusOf(B), 'PARTIALLY_PAID');
});

/* ---------- 5. precision ---------- */
test('S8 precision: allocations are summed in whole fils (0.10 + 0.20 = 0.30 exactly) and the server rounds a 3-decimal amount to 2 places (10.005 -> 10.01)', async () => {
  const c = await cust(); const A = await inv(c, 1);
  const r = await push({ customer_id: c.id, method: 'CASH', amount: 0.3, allocations: [{ invoice_id: A.id, amount: 0.1 }, { invoice_id: A.id, amount: 0.2 }] });
  assert.deepEqual([r.status, r.code], ['failed', 'DUPLICATE_ALLOCATION'], 'same invoice twice is refused even when the sum is exact');
  const B = await inv(c, 1); const C = await inv(c, 1);
  const ok = await push({ customer_id: c.id, method: 'CASH', amount: 0.3, allocations: [{ invoice_id: B.id, amount: 0.1 }, { invoice_id: C.id, amount: 0.2 }] });
  assert.equal(ok.status, 'synced', JSON.stringify(ok));
  const rows = await rowsOf(c); assert.deepEqual(rows.map((x) => num(x.amount)).sort(), [0.1, 0.2]);
  assert.equal(money((await net(c)).invoiceOutstanding), 2.7, 'A 1.00 (untouched) + B 0.90 + C 0.80');
  const c2 = await cust(); const D = await inv(c2, 50);
  const rounded = await push({ customer_id: c2.id, invoice_id: D.id, method: 'CASH', amount: 10.005 });
  assert.equal(rounded.status, 'synced', JSON.stringify(rounded));
  assert.equal(num((await rowsOf(c2))[0].amount), 10.01, 'the SERVER rounds silently: a client that must not round has to refuse more than 2 decimals itself');
  assert.equal(money((await net(c2)).invoiceOutstanding), 39.99);
});

/* ---------- 6. replay ---------- */
test('S9 replaying the same key and payload creates nothing: no row, no receipt number, no audit, no outbox event, no status or balance change; the stored response comes back', async () => {
  const c = await cust(); const A = await inv(c, 100); const B = await inv(c, 60);
  const payload = { customer_id: c.id, method: 'CASH', amount: 150, ref_no: 'RCPT-S9', allocations: [{ invoice_id: A.id, amount: 100 }, { invoice_id: B.id, amount: 50 }] };
  const first = await push(payload); assert.equal(first.status, 'synced', JSON.stringify(first)); assert.equal(first.replayed, false);
  const rows = await rowsOf(c); const ids = rows.map((x) => x.id);
  const outbox = () => db.prisma.integrationOutboxEvent.count({ where: { aggregateType: 'Collection', aggregateId: { in: ids } } });
  const audits = () => db.prisma.auditLog.count({ where: { entity: 'Collection', entityId: { in: ids } } });
  const before = await snapshot(c, [A, B]); const [o1, a1] = [await outbox(), await audits()];
  for (let i = 0; i < 3; i += 1) {
    const again = await push(payload, first.key);
    assert.equal(again.status, 'synced'); assert.equal(again.replayed, true); assert.equal(again.statusCode, 201);
    assert.deepEqual(numeric(again.resource), numeric(first.resource), 'the replay returns the stored response (same values)');
  }
  // CHARACTERISATION: the first response serialises Decimal columns as strings, the replay (read back from the JSON column) as numbers.
  // Values are equal; the TYPES differ, so a client must coerce with Number() and must not compare raw responses.
  assert.equal(typeof first.resource.amount, 'string'); assert.equal(typeof (await push(payload, first.key)).resource.amount, 'number');
  assert.equal(await snapshot(c, [A, B]), before); assert.equal(await outbox(), o1); assert.equal(await audits(), a1);
  assert.equal(await db.prisma.collection.count({ where: { clientRequestId: first.key } }), 1);
  // the receipt number was not consumed by the replays: the next receipt takes the very next number
  const c2 = await cust(); const next = await push({ customer_id: c2.id, method: 'CASH', amount: 5 });
  assert.equal(receiptNumber(next.resource.receiptNo), receiptNumber(first.resource.receiptNo) + 1);
});

test('S10 the same key sent directly to POST /api/collections (the online-only mobile path) replays the push result instead of creating a second receipt', async () => {
  const c = await cust(); const A = await inv(c, 100);
  const payload = { customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 40 };
  const first = await push(payload); assert.equal(first.status, 'synced');
  const before = await snapshot(c, [A]);
  const direct = await kit.call('POST', '/api/collections', sales, { ...payload, clientRequestId: first.key });
  assert.equal(direct.status, 201); assert.equal(direct.body.receiptNo, first.resource.receiptNo); assert.equal(direct.body.id, first.resource.id);
  assert.equal(await snapshot(c, [A]), before);
});

test('S11 the single-invoice request exactly as the mobile app builds it (snake_case, deviceTimestamp, notes, collected_at): created once, replayed safely, outstandingBalance returned', async () => {
  const c = await cust(); const A = await inv(c, 250);
  const payload = { customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 100, ref_no: 'RCPT-S11', collected_at: new Date().toISOString(), notes: 'van collection', deviceTimestamp: new Date().toISOString() };
  const first = await push(payload); assert.equal(first.status, 'synced', JSON.stringify(first));
  const rows = await rowsOf(c); assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].invoiceId, num(rows[0].amount), rows[0].refNo, rows[0].clientRequestId], [A.id, 100, 'RCPT-S11', first.key]);
  assert.equal(Number(first.resource.outstandingBalance), 150); assert.deepEqual(first.resource.receipt.allocations, [{ invoiceId: A.id, amount: 100 }]);
  assert.equal(await statusOf(A), 'PARTIALLY_PAID');
  const again = await push(payload, first.key); assert.equal(again.replayed, true); assert.equal((await rowsOf(c)).length, 1);
  // the stored queue payload must stay frozen: a retry that regenerates deviceTimestamp is a DIFFERENT payload for the server
  const regenerated = await push({ ...payload, deviceTimestamp: new Date(Date.now() + 5000).toISOString() }, first.key);
  assert.deepEqual([regenerated.status, regenerated.statusCode, regenerated.code], ['failed', 409, 'IDEMPOTENCY_KEY_REUSED']);
  assert.equal((await rowsOf(c)).length, 1);
});

/* ---------- 7. key reuse ---------- */
test('S12 the same key with a different payload is rejected (409 IDEMPOTENCY_KEY_REUSED) and changes nothing; so is the same key with a different allocation split', async () => {
  const c = await cust(); const A = await inv(c, 100); const B = await inv(c, 60);
  const payload = { customer_id: c.id, method: 'CASH', amount: 150, allocations: [{ invoice_id: A.id, amount: 100 }, { invoice_id: B.id, amount: 50 }] };
  const first = await push(payload); assert.equal(first.status, 'synced');
  const before = await snapshot(c, [A, B]);
  for (const changed of [{ ...payload, amount: 160 }, { ...payload, allocations: [{ invoice_id: A.id, amount: 90 }, { invoice_id: B.id, amount: 60 }] }, { ...payload, method: 'CARD' }, { ...payload, ref_no: 'OTHER' }]) {
    const r = await push(changed, first.key);
    assert.deepEqual([r.status, r.statusCode, r.code], ['failed', 409, 'IDEMPOTENCY_KEY_REUSED'], JSON.stringify(changed));
  }
  assert.equal(await snapshot(c, [A, B]), before);
});

test('S13 CHARACTERISATION: the key is scoped per user, but Collection.clientRequestId is globally unique, so the same key from ANOTHER user must not create a second financial record', async (t) => {
  const c = await cust(); const A = await inv(c, 100);
  const payload = { customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 40 };
  const first = await push(payload); assert.equal(first.status, 'synced');
  const before = await snapshot(c, [A]);
  const other = await push(payload, first.key, acct);
  t.diagnostic(`observed result for the same key from a second user: status=${other.status} statusCode=${other.statusCode} code=${other.code}`);
  assert.equal(other.status, 'failed'); assert.ok(other.statusCode >= 400);
  assert.equal(await snapshot(c, [A]), before, 'no second receipt, no balance effect');
});

/* ---------- 8. in-progress keys ---------- */
const seedRecord = (key, payload, status, userId = salesId) => db.prisma.idempotencyRecord.create({
  data: { clientRequestId: key, userId, entityType: 'collections', action: 'create', requestHash: hashRequest({ entityType: 'collections', action: 'create', body: { ...payload, clientRequestId: key } }), status }
});

test('S14 a key left IN_PROGRESS is answered 409 IDEMPOTENCY_IN_PROGRESS on every retry and nothing is created (the server never clears it by itself)', async () => {
  const c = await cust(); const A = await inv(c, 100); const key = kit.uniq('STUCK');
  const payload = { customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 25 };
  await seedRecord(key, payload, 'IN_PROGRESS'); const before = await snapshot(c, [A]);
  for (let i = 0; i < 3; i += 1) {
    const r = await push(payload, key);
    assert.deepEqual([r.status, r.statusCode, r.code], ['failed', 409, 'IDEMPOTENCY_IN_PROGRESS'], JSON.stringify(r));
  }
  const direct = await kit.call('POST', '/api/collections', sales, { ...payload, clientRequestId: key });
  assert.equal(direct.status, 409); assert.equal(direct.body.code, 'IDEMPOTENCY_IN_PROGRESS');
  assert.equal((await db.prisma.idempotencyRecord.findUnique({ where: { clientRequestId_userId: { clientRequestId: key, userId: salesId } } })).status, 'IN_PROGRESS', 'still stuck: no automatic recovery exists server-side');
  assert.equal(await snapshot(c, [A]), before);
});

test('S15 a key whose record is FAILED is executed again with the same key and payload, creating exactly one receipt and completing the record', async () => {
  const c = await cust(); const A = await inv(c, 100); const key = kit.uniq('RETRY');
  const payload = { customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 25 };
  await seedRecord(key, payload, 'FAILED');
  const r = await push(payload, key); assert.equal(r.status, 'synced', JSON.stringify(r)); assert.equal(r.replayed, false);
  assert.equal((await rowsOf(c)).length, 1);
  assert.equal((await db.prisma.idempotencyRecord.findUnique({ where: { clientRequestId_userId: { clientRequestId: key, userId: salesId } } })).status, 'COMPLETED');
  assert.equal((await push(payload, key)).replayed, true); assert.equal((await rowsOf(c)).length, 1);
});
