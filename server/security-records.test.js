/**
 * Security review (2026-12-25): record-level access and writable fields. Uses the demo data set, which has two salesmen with
 * separate customers. Run through scripts/run-tests.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');

let srv; let call; const tok = {}; const u = {}; const x = {};
const ok = (r, label) => { assert.ok([200, 201].includes(r.status), `${label}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };

test.before(async () => {
  await db.initializeData();
  const log = console.log; console.log = () => {}; try { await seedDocumentSeries({ apply: true }); } finally { console.log = log; }
  await db.prisma.user.create({ data: { email: 'rec-admin@example.com', password: await bcrypt.hash('Rec-admin-Pw-2026!', 4), name: 'Rec admin', role: 'ADMIN' } });
  srv = await startApi(); call = caller(srv);
  tok.admin = await login(call, 'rec-admin@example.com', 'Rec-admin-Pw-2026!');
  const d = ok(await call('POST', '/api/demo-data/load', tok.admin, {}), 'demo data');
  for (const l of d.logins) { const k = l.email.split('.')[0]; tok[k] = await login(call, l.email, d.password); u[k] = await db.prisma.user.findUnique({ where: { email: l.email } }); }
  x.order = await db.prisma.order.findFirst({ where: { salesmanId: u.salesman1.id }, include: { customer: true } });
  x.invoice = await db.prisma.invoice.findFirst({ where: { orderId: x.order.id } });
  x.delivery = await db.prisma.delivery.create({ data: { invoiceId: x.invoice.id } });
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('a salesman cannot change credit terms, status, territory or GPS of his own customer', async () => {
  const id = x.order.customerId; const url = `/api/customers/${id}`;
  for (const body of [{ creditLimit: 999999 }, { creditDays: 365 }, { isBlocked: true }, { status: 'inactive' }, { territoryId: null }, { latitude: 25.1 }, { geofenceRadius: 90000 }, { rebate: 50 }]) {
    const r = await call('PUT', url, tok.salesman1, body);
    assert.deepEqual([r.status, r.body.code], [403, 'OFFICE_FIELDS'], JSON.stringify(body));
  }
  // operations and relations hidden in the body are not passed on
  ok(await call('PUT', url, tok.salesman1, { phone: '0501112233', currentBalance: 0, creditLimit: Number(x.order.customer.creditLimit), orders: { deleteMany: {} }, id: 'x' }), 'contact change with unchanged limit');
  const c = await db.prisma.customer.findUnique({ where: { id }, include: { orders: true } });
  assert.equal(c.phone, '0501112233');
  assert.equal(Number(c.creditLimit), Number(x.order.customer.creditLimit));
  assert.equal(Number(c.currentBalance), Number(x.order.customer.currentBalance));
  assert.ok(c.orders.length > 0);
});

test('the office can change credit terms, the change is audited, bad values are refused', async () => {
  const url = `/api/customers/${x.order.customerId}`;
  ok(await call('PUT', url, tok.accountant, { creditLimit: 7500, creditDays: 45 }), 'office change');
  const log = await db.prisma.auditLog.findFirst({ where: { entityId: x.order.customerId, action: 'CUSTOMER_CONTROLS_CHANGED' } });
  assert.ok(log, 'audited');
  assert.equal((await call('PUT', url, tok.accountant, { creditLimit: -5 })).status, 400);
  assert.equal((await call('PUT', url, tok.accountant, { creditLimit: 'lots' })).status, 400);
  assert.equal((await call('PUT', url, tok.accountant, { name: ' ' })).status, 400);
});

test("one salesman cannot reach another's records", async () => {
  const c = x.order.customerId; const o = x.order.id; const i = x.invoice.id; const d = x.delivery.id;
  for (const [m, p, b] of [['GET', `/api/customers/${c}`], ['PUT', `/api/customers/${c}`, { phone: '1' }], ['GET', `/api/customers/${c}/aging`], ['GET', `/api/orders/${o}`], ['PUT', `/api/orders/${o}`, { notes: 'x' }],
    ['GET', `/api/invoices/${i}`], ['GET', `/api/invoices/${i}/print`], ['GET', `/api/invoices/${i}/pdf`], ['GET', `/api/deliveries/${d}`], ['PATCH', `/api/deliveries/${d}`, { notes: 'x' }],
    ['PUT', `/api/deliveries/${d}/complete`, { signedBy: 'x' }], ['POST', '/api/deliveries', { invoiceId: i }], ['GET', `/api/merchandising/customer/${c}`]]) {
    assert.equal((await call(m, p, tok.salesman2, b)).status, 404, `${m} ${p}`);
  }
  assert.equal(ok(await call('GET', '/api/deliveries', tok.salesman2), 'list').length, 0);
  assert.equal(ok(await call('GET', '/api/deliveries', tok.salesman1), 'list').length, 1);
  assert.equal((await call('GET', `/api/invoices/${i}/print`, tok.salesman1)).status, 200);
});

test('deliveries: a driver can be assigned, sees it, and only managers or warehouse assign', async () => {
  const url = `/api/deliveries/${x.delivery.id}`;
  assert.equal((await call('PATCH', url, tok.salesman1, { driverId: u.salesman2.id })).status, 403);
  assert.equal((await call('PATCH', url, tok.warehouse, { driverId: u.accountant.id })).status, 404, 'an accountant is not a driver');
  assert.equal((await call('PATCH', url, tok.warehouse, { status: 'IN_TRANSIT' })).status, 400);
  ok(await call('PATCH', url, tok.warehouse, { driverId: u.salesman2.id }), 'assign');
  const seen = ok(await call('GET', url, tok.salesman2), 'driver reads it');
  assert.equal(seen.invoice.customer.name, x.order.customer.name);
  assert.equal(seen.invoice.invoiceNumber, x.invoice.invoiceNo);
  assert.equal(typeof seen.invoice.invoiceItems[0].total, 'number');
  assert.equal(seen.driver.name, 'Demo Salesman Ravi');
  assert.equal((await call('PATCH', '/api/deliveries/00000000-0000-0000-0000-000000000000', tok.admin, { notes: 'x' })).status, 404);
});

test('the notification bell shows a salesman only his own activity', async () => {
  const mine = ok(await call('GET', '/api/notifications', tok.salesman2), 'bell').notifications;
  assert.ok(!JSON.stringify(mine).match(/Ahmed|Storekeeper|Accountant|Rec admin/), JSON.stringify(mine).slice(0, 400));
  assert.ok(!mine.some((n) => ['approval', 'compliance', 'stock'].includes(n.type)));
  assert.ok(ok(await call('GET', '/api/notifications', tok.admin), 'bell').notifications.length > 0);
});

test('a van and its salesman are changed by managers only; categories and suppliers take only their own fields', async () => {
  const van = await db.prisma.van.findFirst({ where: { salesmanId: u.salesman1.id } });
  assert.equal((await call('PUT', `/api/vehicles/${van.id}`, tok.salesman2, { salesmanId: u.salesman2.id })).status, 403);
  const cat = ok(await call('POST', '/api/categories', tok.admin, { name: 'Dairy', id: 'chosen-id', products: { connect: [] } }), 'category');
  assert.notEqual(cat.id, 'chosen-id');
  ok(await call('PUT', `/api/categories/${cat.id}`, tok.admin, { description: 'Milk' }), 'category update');
  assert.equal((await call('POST', '/api/categories', tok.admin, {})).status, 400);
  const sup = ok(await call('POST', '/api/purchase-orders/suppliers', tok.admin, { name: 'Supplier', id: 'chosen' }), 'supplier');
  assert.notEqual(sup.id, 'chosen');
});

test('routes that used to fail now answer', async () => {
  const today = ok(await call('GET', '/api/beats/today', tok.salesman1), 'today');
  assert.equal(today.items.length, 5);
  assert.ok(ok(await call('GET', '/api/gamification/leaderboard', tok.salesman1), 'leaderboard').leaderboard.length >= 2);
  assert.equal((await call('POST', '/api/tracking/location', tok.supervisor, {})).status, 400);
  assert.equal((await call('POST', '/api/beats/generate', tok.supervisor, {})).status, 410);
  assert.equal((await call('POST', '/api/merchandising', tok.supervisor, {})).status, 410);
});
