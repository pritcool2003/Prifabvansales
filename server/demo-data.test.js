/**
 * Demo sample data (2026-12-24): load through the real API, keep or remove exactly what was added, real data untouched.
 * Run through scripts/run-tests.js (isolated database, real API process).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');
const svc = require('./services/demoDataService');

let srv; let call; let admin; let acctTok; const real = {};
const ok = (r, label, codes = [200, 201]) => { assert.ok(codes.includes(r.status), `${label}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 600)}${r.status >= 500 && srv ? `\nserver: ${srv.output().slice(-1500)}` : ""}`); return r.body; };
const countAll = async () => ({
  users: await db.prisma.user.count(), customers: await db.prisma.customer.count(), products: await db.prisma.product.count(),
  orders: await db.prisma.order.count(), invoices: await db.prisma.invoice.count(), collections: await db.prisma.collection.count(),
  warehouses: await db.prisma.warehouse.count(), territories: await db.prisma.territory.count(), stockLedger: await db.prisma.stockLedger.count(),
  vanStock: await db.prisma.vanStock.count(), outbox: await db.prisma.integrationOutboxEvent.count(), beatPlanItems: await db.prisma.beatPlanItem.count(), series: (await db.prisma.documentSeries.findMany({ orderBy: { id: 'asc' } })).map((s) => s.nextNo).join(',').replace(/(,1)+$/, ''),
});

test.before(async () => {
  await db.initializeData();
  const log = console.log; console.log = () => {}; try { await seedDocumentSeries({ apply: true }); } finally { console.log = log; }
  for (const [k, role] of [['admin', 'ADMIN'], ['acct', 'ACCOUNTANT']]) {
    const email = `real-${k}@example.com`; const password = `Real-${k}-Pw-2026!`;
    real[k] = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `Real ${k}`, role } });
    real[`${k}Login`] = { email, password };
  }
  srv = await startApi(); call = caller(srv);
  admin = await login(call, real.adminLogin.email, real.adminLogin.password);
  acctTok = await login(call, real.acctLogin.email, real.acctLogin.password);
  real.territory = await db.prisma.territory.create({ data: { name: 'Real Sharjah' } });
  real.customer = ok(await call('POST', '/api/customers', admin, { name: 'Real Customer LLC', creditLimit: 1000, territoryId: real.territory.id }), 'real customer');
  real.product = ok(await call('POST', '/api/products', admin, { itemCode: 'REAL-001', name: 'Real Product', price: 4, cost: 2, vatPercentage: 5 }), 'real product');
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('only an admin can use demo data', async () => {
  assert.equal((await call('GET', '/api/demo-data', acctTok)).status, 403);
  assert.equal((await call('POST', '/api/demo-data/load', acctTok, {})).status, 403);
  const st = ok(await call('GET', '/api/demo-data', admin), 'status');
  assert.deepEqual([st.loaded, st.allowed], [false, true]);
});

test('loading is refused on a production server and when e-invoices go to a real provider', () => {
  const env = { ...process.env };
  try {
    process.env.NODE_ENV = 'production'; delete process.env.ALLOW_DEMO_DATA;
    assert.equal(svc.loadAllowed().allowed, false);
    process.env.ALLOW_DEMO_DATA = 'true'; assert.equal(svc.loadAllowed().allowed, true);
    process.env.NODE_ENV = 'test'; process.env.EINVOICE_ASP_MODE = 'http';
    assert.equal(svc.loadAllowed().allowed, false);
  } finally { for (const k of ['NODE_ENV', 'ALLOW_DEMO_DATA', 'EINVOICE_ASP_MODE']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; } }
});

let before; let loaded;
test('load creates a working data set through the real flows; a second load is refused', async () => {
  before = await countAll();
  loaded = ok(await call('POST', '/api/demo-data/load', admin, {}), 'load');
  assert.equal(loaded.logins.length, 5);
  assert.match(loaded.password, /^Demo-/);
  assert.equal(loaded.created.customers, 10);
  const st = ok(await call('GET', '/api/demo-data', admin), 'status');
  assert.equal(st.loaded, true);
  assert.equal(st.batch.summary.password, undefined, 'the password is not stored');
  const again = await call('POST', '/api/demo-data/load', admin, {});
  assert.deepEqual([again.status, again.body.code], [409, 'DEMO_ALREADY_LOADED']);

  // The demo salesman signs in with the one-time password and sees his demo customers and van stock
  const sm = loaded.logins.find((u) => u.role === 'SALESMAN');
  const smTok = await login(call, sm.email, loaded.password);
  const smUser = await db.prisma.user.findUnique({ where: { email: sm.email } });
  const van = await db.prisma.vanStock.findMany({ where: { salesmanId: smUser.id } });
  assert.ok(van.reduce((a, r) => a + r.quantity, 0) > 200, 'van is loaded');
  const plan = await db.prisma.beatPlanItem.count({ where: { beatPlan: { salesmanId: smUser.id } } });
  assert.equal(plan, 35);
  const invs = await db.prisma.invoice.findMany({ where: { order: { customer: { customerCode: { startsWith: `DEMO-${loaded.tag}` } } } } });
  assert.equal(invs.length, 4);
  assert.ok(invs.every((i) => Number(i.grandTotal) > 0));
  assert.equal(await db.prisma.salesReturn.count({ where: { customer: { customerCode: { startsWith: `DEMO-${loaded.tag}` } } } }), 1);
  // A tester's own phone order for a demo customer (made after loading) is test data too
  const cust = await db.prisma.customer.findFirst({ where: { customerCode: `DEMO-${loaded.tag}-C03` } });
  const prod = await db.prisma.product.findFirst({ where: { itemCode: `DEMO-${loaded.tag}-P05` } });
  const push = ok(await call('POST', '/api/sync/push', smTok, { operations: [{ entity: 'orders', action: 'create', clientRequestId: 'tester-1', payload: { customer_id: cust.id, status: 'CONFIRMED', clientRequestId: 'tester-1', order_items: [{ product_id: prod.id, quantity: 2, unit_price: 6, list_price: 6, discount: 0 }] } }] }), 'tester order');
  assert.equal(push.results[0].status, 'synced');
});

test('a real invoice with a demo product line blocks removal and nothing changes', async () => {
  const prod = await db.prisma.product.findFirst({ where: { itemCode: `DEMO-${loaded.tag}-P01` } });
  const order = await db.prisma.order.create({ data: { customerId: real.customer.id, orderNumber: 'REAL-ORD-1', totalAmount: 10.5 } });
  const inv = await db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: 'REAL-INV-1', subtotal: 10, taxTotal: 0.5, grandTotal: 10.5, invoiceItems: { create: [{ productId: prod.id, qty: 1, price: 10, total: 10.5 }] } } });
  const pv = ok(await call('GET', '/api/demo-data/removal-preview', admin), 'preview');
  assert.equal(pv.blocked, true);
  assert.ok(pv.blockers.some((b) => b.table === 'invoice_items' && b.realParentId === inv.id), JSON.stringify(pv.blockers));
  const mid = await countAll();
  const r = await call('POST', '/api/demo-data/remove', admin, { confirm: svc.CONFIRM_REMOVE });
  assert.deepEqual([r.status, r.body.code], [409, 'DEMO_IN_REAL_DOCUMENTS']);
  assert.deepEqual(await countAll(), mid, 'nothing was removed');
  await db.prisma.invoice.delete({ where: { id: inv.id } });
  await db.prisma.order.delete({ where: { id: order.id } });
});

test('remove deletes exactly what demo data added; real data stays; a real customer moved into a demo territory keeps its record', async () => {
  const demoTerr = await db.prisma.territory.findFirst({ where: { name: { startsWith: 'Demo Deira' } } });
  await db.prisma.customer.update({ where: { id: real.customer.id }, data: { territoryId: demoTerr.id } });
  const pv = ok(await call('GET', '/api/demo-data/removal-preview', admin), 'preview');
  assert.equal(pv.blocked, false);
  assert.ok(pv.clear.some((c) => c.table === 'customers' && c.column === 'territory_id' && c.rows === 1), JSON.stringify(pv.clear));
  assert.ok(pv.remove.orders >= 5 && pv.remove.invoices === 4, JSON.stringify(pv.remove));
  assert.ok(pv.remove.integration_outbox_events > 0, 'unsent ERP exports of demo documents are listed for removal');
  assert.equal((await call('POST', '/api/demo-data/remove', admin, { confirm: 'yes' })).status, 400, 'needs the typed confirmation');
  const auditBefore = await db.prisma.auditLog.count();
  const out = ok(await call('POST', '/api/demo-data/remove', admin, { confirm: svc.CONFIRM_REMOVE }), 'remove');
  assert.ok(out.removed > 100, String(out.removed));
  const after = await countAll();
  assert.deepEqual({ ...after, territories: after.territories }, { ...before, territories: before.territories }, 'every table is back to the counts before loading (document numbers given back too)');
  const c = await db.prisma.customer.findUnique({ where: { id: real.customer.id } });
  assert.deepEqual([c.name, c.territoryId], ['Real Customer LLC', null]);
  assert.ok(await db.prisma.product.findUnique({ where: { id: real.product.id } }));
  assert.ok(await db.prisma.auditLog.count() >= auditBefore, 'audit log rows are kept (demo users cleared from them)');
  assert.equal(await db.prisma.demoDataRecord.count(), 0);
  const st = ok(await call('GET', '/api/demo-data', admin), 'status');
  assert.deepEqual([st.loaded, st.last.status], [false, 'REMOVED']);
});

test('keep turns demo data into ordinary data; it can then not be removed as a batch', async () => {
  const l = ok(await call('POST', '/api/demo-data/load', admin, {}), 'load again');
  assert.notEqual(l.tag, loaded.tag);
  assert.equal((await call('POST', '/api/demo-data/keep', admin, { confirm: 'ok' })).status, 400);
  ok(await call('POST', '/api/demo-data/keep', admin, { confirm: svc.CONFIRM_KEEP }), 'keep');
  assert.equal(await db.prisma.customer.count({ where: { customerCode: { startsWith: `DEMO-${l.tag}` } } }), 10);
  assert.equal(await db.prisma.demoDataRecord.count(), 0);
  assert.equal((await call('POST', '/api/demo-data/remove', admin, { confirm: svc.CONFIRM_REMOVE })).status, 404);
  const st = ok(await call('GET', '/api/demo-data', admin), 'status');
  assert.deepEqual([st.loaded, st.last.status], [false, 'KEPT']);
});
