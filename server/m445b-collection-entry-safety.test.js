/**
 * M4.4.5B (test-first): server-authority contract for safe single-invoice entry, against the REAL API on a scratch database.
 * Proves: the statement endpoint really delivers what the mobile form needs; a stale cached balance can pass the client check but
 * the SERVER still decides (and changes nothing when it refuses); amounts the client accepts are stored exactly; an in-progress key
 * is retried with the same key and payload until it can complete, with exactly one receipt; the real server results are classified
 * as the mobile sync engine now treats them. No application behaviour is changed by this file.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const { createKit, num, balance, db } = require('./m441-helpers');
const { hashRequest } = require('./services/idempotencyService');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const transpile = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
const entry = (() => { const ctx = { exports: {}, module: { exports: {} } }; vm.runInNewContext(transpile(fs.readFileSync(path.join(SRC, 'services', 'collectionEntry.ts'), 'utf8')), ctx); return ctx.exports; })();
const engineSrc = fs.readFileSync(path.join(SRC, 'services', 'syncEngine.ts'), 'utf8').replace(/\r/g, '');
const classifier = (() => {
  const bodies = ['isNetworkOrTransientError', 'isBusinessConflict'].map((n) => engineSrc.match(new RegExp(`    private ${n}\\([\\s\\S]*?\\n    \\}\\n`))[0]);
  const ctx = { exports: {} }; vm.runInNewContext(transpile(`class Engine {\n${bodies.join('\n')}\n}\nexports.Engine = Engine;`), ctx);
  const e = new ctx.exports.Engine();
  // exactly how executeSyncAction turns a push result into the error the classifier sees
  const asError = (r) => Object.assign(new Error(r.error), { code: r.code, details: r.details, status: r.statusCode });
  return { conflict: (r) => e.isBusinessConflict(asError(r)), transient: (r) => e.isNetworkOrTransientError(asError(r)) };
})();

const kit = createKit('m445b');
let sales; let acct; let salesId; let territory;
test.before(async () => {
  const url = new URL(process.env.DATABASE_URL || 'postgresql://none/none');
  assert.match(url.pathname.slice(1), /^vansales_t_/, `refusing to run against database "${url.pathname.slice(1)}"`);
  assert.notEqual(url.port || '5432', '5432'); assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname));
  await kit.start({ acct: 'ACCOUNTANT', sales: 'SALESMAN', sales2: 'SALESMAN' });
  territory = await db.prisma.territory.create({ data: { name: kit.uniq('TERR') } });
  await db.prisma.user.update({ where: { id: kit.creds.sales.id }, data: { territoryId: territory.id } });
  sales = kit.tokens.sales; acct = kit.tokens.acct; salesId = kit.creds.sales.id;
});
test.after(() => kit.stop());

const cust = () => kit.customer({ territoryId: territory.id });
const inv = async (c, total, owner = salesId) => {
  const order = await db.prisma.order.create({ data: { customerId: c.id, orderNumber: kit.uniq('O'), totalAmount: total, salesmanId: owner } });
  return db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: kit.uniq('I'), subtotal: total, grandTotal: total } });
};
const rowsOf = (c) => db.prisma.collection.findMany({ where: { customerId: c.id }, orderBy: { receiptNo: 'asc' } });
const statusOf = async (i) => (await db.prisma.invoice.findUnique({ where: { id: i.id } })).status;
const snapshot = async (c, invoices) => JSON.stringify({ rows: (await rowsOf(c)).map((r) => [r.receiptNo, r.invoiceId, num(r.amount), r.clientRequestId]), invoices: await Promise.all(invoices.map(async (i) => [i.id, await statusOf(i)])), net: (await balance(kit, acct, c.id)).netBalance });
/** The "cached statement" the mobile app would hold: exactly what the server returned. */
const statement = async (c) => (await kit.call('GET', `/api/mobile/customers/${c.id}/statement`, sales)).body;
const push = async (payload, key = kit.uniq('REQ')) => {
  const r = await kit.call('POST', '/api/sync/push', sales, { operations: [{ entity: 'collections', action: 'create', clientRequestId: key, payload: { ...payload, clientRequestId: key } }] });
  return { key, ...r.body.results[0] };
};

test('E1 the statement endpoint delivers what the form needs: id, invoiceNo, numeric outstanding and status for every open invoice; settled invoices are absent', async () => {
  const c = await cust(); const A = await inv(c, 100); const B = await inv(c, 60); const P = await inv(c, 30);
  assert.equal((await push({ customer_id: c.id, invoice_id: B.id, method: 'CASH', amount: 20 })).status, 'synced');
  assert.equal((await push({ customer_id: c.id, invoice_id: P.id, method: 'CASH', amount: 30 })).status, 'synced');
  const st = await statement(c);
  assert.ok(Array.isArray(st.openInvoices) && st.asOf, 'openInvoices and asOf are present');
  const byId = Object.fromEntries(st.openInvoices.map((i) => [i.id, i]));
  assert.deepEqual(Object.keys(byId).sort(), [A.id, B.id].sort(), 'the paid invoice is not in the open list');
  assert.deepEqual([byId[A.id].outstanding, byId[A.id].status, typeof byId[A.id].outstanding], [100, 'OPEN', 'number']);
  assert.deepEqual([byId[B.id].outstanding, byId[B.id].status], [40, 'PARTIALLY_PAID']);
  assert.equal(typeof byId[A.id].invoiceNo, 'string');
  const picks = entry.selectableInvoices(st);
  assert.deepEqual(JSON.parse(JSON.stringify(picks.map((i) => [i.id, i.outstanding]).sort())), [[A.id, 100], [B.id, 40]].sort()); // plain copy: the vm realm has its own Array prototype
});

test('E2 server authority over a stale cached balance: the client accepts 80 against a cached 100, the server refuses it after the office took 70 (409 DUPLICATE_PAYMENT, outstanding 30) and changes nothing; a fresh statement then blocks it client-side', async () => {
  const c = await cust(); const A = await inv(c, 100);
  const cached = await statement(c); const cachedA = entry.selectableInvoices(cached).find((i) => i.id === A.id);
  assert.equal(entry.validateCollectionAmount('80', cachedA.outstanding).ok, true, 'the stale cache lets the client accept 80');
  assert.equal((await kit.call('POST', '/api/collections', acct, { customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 70 })).status, 201, 'the office records 70 meanwhile');
  const before = await snapshot(c, [A]);
  const r = await push({ customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 80 });
  assert.deepEqual([r.status, r.statusCode, r.code], ['failed', 409, 'DUPLICATE_PAYMENT'], JSON.stringify(r)); assert.equal(Number(r.details.outstanding), 30);
  assert.equal(await snapshot(c, [A]), before, 'nothing created, nothing changed'); assert.equal(await db.prisma.collection.count({ where: { clientRequestId: r.key } }), 0);
  assert.equal(classifier.conflict(r), true, 'DUPLICATE_PAYMENT is terminal');
  const fresh = await statement(c); const freshA = entry.selectableInvoices(fresh).find((i) => i.id === A.id);
  assert.equal(freshA.outstanding, 30); assert.equal(entry.validateCollectionAmount('80', freshA.outstanding).code, 'EXCEEDS_OUTSTANDING'); assert.equal(entry.validateCollectionAmount('30', freshA.outstanding).ok, true);
  const ok = await push({ customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 30 }); assert.equal(ok.status, 'synced'); assert.equal(await statusOf(A), 'PAID');
});

test('E3 a cached invoice that the office has since settled is refused by the server (409 INVOICE_ALREADY_SETTLED, nothing changes) and disappears from the fresh statement', async () => {
  const c = await cust(); const B = await inv(c, 40);
  const cached = await statement(c); assert.ok(entry.selectableInvoices(cached).some((i) => i.id === B.id));
  assert.equal((await kit.call('POST', '/api/collections', acct, { customer_id: c.id, invoice_id: B.id, method: 'CASH', amount: 40 })).status, 201);
  const before = await snapshot(c, [B]);
  const r = await push({ customer_id: c.id, invoice_id: B.id, method: 'CASH', amount: 10 });
  assert.deepEqual([r.status, r.statusCode, r.code], ['failed', 409, 'INVOICE_ALREADY_SETTLED']); assert.equal(classifier.conflict(r), true);
  assert.equal(await snapshot(c, [B]), before);
  assert.ok(!entry.selectableInvoices(await statement(c)).some((i) => i.id === B.id));
});

test('E4 (UPDATED by the access-control correction; was the documented limitation that the statement listed another salesman invoice): the colleague invoice is NOT offered, it is only counted anonymously, and the server still refuses a collection on it (404 INVOICE_NOT_FOUND)', async () => {
  const c = await cust(); const mine = await inv(c, 50); const theirs = await inv(c, 70, kit.creds.sales2.id);
  const st = await statement(c); const ids = entry.selectableInvoices(st).map((i) => i.id);
  assert.ok(ids.includes(mine.id), 'the salesman own invoice is offered'); assert.ok(!ids.includes(theirs.id), 'the other salesman invoice is not offered');
  assert.ok(!JSON.stringify(st).includes(theirs.invoiceNo), 'its number does not reach the device');
  assert.deepEqual([st.otherOpenInvoices.count, st.otherOpenInvoices.outstanding], [1, 70], 'only an anonymous aggregate');
  const before = await snapshot(c, [mine, theirs]);
  const r = await push({ customer_id: c.id, invoice_id: theirs.id, method: 'CASH', amount: 10 });
  assert.deepEqual([r.status, r.statusCode, r.code], ['failed', 404, 'INVOICE_NOT_FOUND']); assert.equal(classifier.conflict(r), true);
  assert.equal(await snapshot(c, [mine, theirs]), before);
});

test('E5 every amount the client validator accepts (at most 2 decimals, within the balance) is stored by the server exactly as typed; amounts it rejects are the ones the server would alter or refuse', async () => {
  const c = await cust(); const A = await inv(c, 1000);
  let paid = 0;
  for (const raw of ['0.01', '0.1', '0.29', '1.15', '10.05', '33.33', '99.99', '250']) {
    const check = entry.validateCollectionAmount(raw, 1000 - paid); assert.equal(check.ok, true, raw);
    const r = await push({ customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: check.amount }); assert.equal(r.status, 'synced', `${raw}: ${JSON.stringify(r)}`);
    paid = Math.round((paid + check.amount) * 100) / 100;
    const row = (await rowsOf(c)).find((x) => x.clientRequestId === r.key); assert.equal(num(row.amount), check.amount, `${raw} stored exactly`);
  }
  assert.equal(Math.round(num((await balance(kit, acct, c.id)).invoiceOutstanding) * 100) / 100, Math.round((1000 - paid) * 100) / 100);
  assert.equal(entry.validateCollectionAmount('10.005', 1000).ok, false, 'the client refuses what the server would silently round (10.005 -> 10.01, see M4.4.5A S8)');
});

test('E6 an in-progress key is retried with the SAME key and payload: every attempt gets 409 IDEMPOTENCY_IN_PROGRESS (classified transient, nothing created), and once the key is released the same request creates exactly one receipt', async () => {
  const c = await cust(); const A = await inv(c, 100); const key = kit.uniq('INPROG');
  const payload = { customer_id: c.id, invoice_id: A.id, method: 'CASH', amount: 25, deviceTimestamp: new Date().toISOString() };
  await db.prisma.idempotencyRecord.create({ data: { clientRequestId: key, userId: salesId, entityType: 'collections', action: 'create', requestHash: hashRequest({ entityType: 'collections', action: 'create', body: { ...payload, clientRequestId: key } }), status: 'IN_PROGRESS' } });
  const before = await snapshot(c, [A]);
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const r = await push(payload, key);
    assert.deepEqual([r.status, r.statusCode, r.code], ['failed', 409, 'IDEMPOTENCY_IN_PROGRESS'], `attempt ${attempt}: ${JSON.stringify(r)}`);
    assert.equal(classifier.conflict(r), false, 'not a terminal conflict'); assert.equal(classifier.transient(r), true, 'retryable');
  }
  assert.equal(await snapshot(c, [A]), before, 'five bounded attempts created and changed nothing');
  await db.prisma.idempotencyRecord.update({ where: { clientRequestId_userId: { clientRequestId: key, userId: salesId } }, data: { status: 'FAILED' } }); // the other attempt ended; the server released the key
  const done = await push(payload, key); assert.equal(done.status, 'synced', JSON.stringify(done)); assert.equal(done.replayed, false);
  const rows = await rowsOf(c); assert.equal(rows.length, 1); assert.deepEqual([rows[0].clientRequestId, num(rows[0].amount)], [key, 25]);
  assert.equal((await push(payload, key)).replayed, true); assert.equal((await rowsOf(c)).length, 1);
});

test('E7 the other terminal results the engine will see are all conflicts: settled, duplicate reference, key reuse, remainder, allocation errors', async () => {
  const c = await cust(); const A = await inv(c, 100); const B = await inv(c, 100);
  const key = kit.uniq('K'); assert.equal((await push({ customer_id: c.id, invoice_id: A.id, method: 'BANK_TRANSFER', amount: 10, ref_no: 'TRX-E7' }, key)).status, 'synced');
  const results = [
    await push({ customer_id: c.id, invoice_id: A.id, method: 'BANK_TRANSFER', amount: 5, ref_no: 'TRX-E7' }),
    await push({ customer_id: c.id, invoice_id: A.id, method: 'BANK_TRANSFER', amount: 11, ref_no: 'TRX-E7' }, key),
    await push({ customer_id: c.id, method: 'CASH', amount: 50, allocations: [{ invoice_id: B.id, amount: 20 }] }),
    await push({ customer_id: c.id, method: 'CASH', amount: 10, allocations: [{ invoice_id: B.id, amount: 20 }] })
  ];
  assert.deepEqual(results.map((r) => r.code), ['DUPLICATE_PAYMENT', 'IDEMPOTENCY_KEY_REUSED', 'UNALLOCATED_REMAINDER', 'ALLOCATION_EXCEEDS_RECEIPT']);
  for (const r of results) { assert.equal(classifier.conflict(r), true, r.code); assert.equal(classifier.transient(r), false, r.code); }
});
