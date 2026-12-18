/**
 * Takeover 2026-12-18: customer creation by salesmen and retry-safety of customer / van-transfer creation.
 *  - a salesman cannot set credit terms, ERP code, customer code or status (office decisions); the customer is placed in the
 *    salesman's territory so the salesman can see it afterwards;
 *  - POST /api/customers and POST /api/van-transfers replay the first document for a repeated clientRequestId.
 * Run through scripts/run-tests.js (isolated scratch database, real API process).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');

const run = `tct${Date.now()}`;
let srv; let call; let territory; const tok = {}; const ids = {};
let product;

test.before(async () => {
  await db.initializeData();
  const log = console.log; console.log = () => {}; try { await seedDocumentSeries({ apply: true }); } finally { console.log = log; } // CUST and ST series (go-live step)
  territory = await db.prisma.territory.create({ data: { name: `${run}-T` } });
  for (const [k, role] of [['admin', 'ADMIN'], ['salesA', 'SALESMAN'], ['salesB', 'SALESMAN']]) {
    const email = `${run}-${k}@example.com`; const password = `Pw-${run}-${k}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `TCT ${k}`, role, ...(role === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    ids[k] = u.id; tok[k] = { email, password };
  }
  product = await db.prisma.product.create({ data: { itemCode: `${run}-P`, name: `${run} product`, price: 5 } });
  await db.prisma.vanStock.create({ data: { salesmanId: ids.salesA, productId: product.id, batchKey: 'NO_BATCH', quantity: 50 } });
  srv = await startApi(); call = caller(srv);
  for (const k of Object.keys(tok)) tok[k] = await login(call, tok[k].email, tok[k].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('salesman-created customer: credit terms, ERP code, customer code and status are ignored; territory is the salesman\'s; visible to the salesman', async () => {
  const r = await call('POST', '/api/customers', tok.salesA, { name: `${run} shop`, creditLimit: 999999, creditDays: 365, rebate: 50, erpCode: 'HACK', customerCode: 'MANUAL-1', status: 'inactive' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const c = await db.prisma.customer.findUnique({ where: { id: r.body.id } });
  const visible = await call('GET', `/api/customers/${c.id}`, tok.salesA);
  assert.deepEqual({ creditLimit: Number(c.creditLimit), creditDays: c.creditDays, rebate: Number(c.rebate), erpCode: c.erpCode, codeFromSeries: c.customerCode !== 'MANUAL-1', territory: c.territoryId === territory.id, visible: visible.status },
    { creditLimit: 0, creditDays: 30, rebate: 0, erpCode: null, codeFromSeries: true, territory: true, visible: 200 });
});

test('office-created customer keeps the credit terms it was given', async () => {
  const r = await call('POST', '/api/customers', tok.admin, { name: `${run} office`, creditLimit: 5000 });
  assert.equal(r.status, 201); assert.equal(Number((await db.prisma.customer.findUnique({ where: { id: r.body.id } })).creditLimit), 5000);
});

test('POST /api/van-transfers with a clientRequestId: a retry returns the same transfer; a different body under the same key is refused', async () => {
  const body = { fromSalesmanId: ids.salesA, toSalesmanId: ids.salesB, reason: 'retry-safety test', items: [{ productId: product.id, quantity: 2 }], clientRequestId: `${run}-vt1` };
  const before = await db.prisma.vanTransfer.count();
  const a = await call('POST', '/api/van-transfers', tok.admin, body);
  const b = await call('POST', '/api/van-transfers', tok.admin, body);
  const c = await call('POST', '/api/van-transfers', tok.admin, { ...body, items: [{ productId: product.id, quantity: 3 }] });
  assert.deepEqual([a.status, b.status, b.body.id === a.body.id, b.body.transferNumber === a.body.transferNumber, c.status, c.body.code, (await db.prisma.vanTransfer.count()) - before],
    [201, 201, true, true, 409, 'IDEMPOTENCY_KEY_REUSED', 1]);
});
