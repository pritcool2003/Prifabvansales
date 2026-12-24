/**
 * Competitor coverage (2026-12-24): B2B self-service portal. Separate authentication (portal tokens never work on staff APIs
 * and the reverse), customer scoping, server-side prices, PENDING portal orders, templates, recurring orders, office admin.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const portalService = require('./services/portalService');
const { startApi, caller, login } = require('./test-api');

const run = `pt${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; const tok = {}; const u = {}; const c = {}; const p = {};
const PW = 'Temp-pass-2026';
const NEWPW = 'Shop-secure-7788';

async function portalLogin(email, password = PW) {
  const r = await call('POST', '/api/portal/auth/login', null, { email, password });
  return r;
}

test.before(async () => {
  await db.initializeData();
  const t = await db.prisma.territory.create({ data: { name: uniq('T') } });
  c.shop = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Portal shop', territoryId: t.id, customerGroup: 'RETAIL', creditLimit: 1000, currentBalance: 0 } });
  c.other = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Other shop', territoryId: t.id } });
  p.juice = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'Orange juice 1L', price: 10 } });
  p.water = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'Water 500ml', price: 2 } });
  p.old = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'Discontinued item', price: 5, status: 'inactive' } });
  await db.prisma.customerPricing.create({ data: { customerId: c.shop.id, productId: p.juice.id, specialPrice: 8.5, isActive: true, effectiveDate: new Date(Date.now() - 86400000) } });
  for (const role of ['ADMIN', 'SUPERVISOR', 'SALESMAN', 'AUDITOR']) {
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const row = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `PT ${role}`, role, ...(role === 'SALESMAN' ? { territoryId: t.id } : {}) } });
    u[role] = { id: row.id, email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(u)) tok[role] = await login(call, u[role].email, u[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

let shopEmail; let shopToken; let otherToken;

test('office creates portal accounts (managers only, strong temporary password, unique email)', async () => {
  shopEmail = `${uniq('buyer')}@shop.example`;
  const bad = await Promise.all([
    call('POST', '/api/portal-admin/accounts', tok.SALESMAN, { email: shopEmail, name: 'Buyer', customerId: c.shop.id, temporaryPassword: PW }),
    call('POST', '/api/portal-admin/accounts', tok.SUPERVISOR, { email: shopEmail, name: 'Buyer', customerId: c.shop.id, temporaryPassword: 'short1' }),
    call('POST', '/api/portal-admin/accounts', tok.SUPERVISOR, { email: 'bad', name: 'Buyer', customerId: c.shop.id, temporaryPassword: PW }),
  ]);
  assert.deepEqual(bad.map((r) => `${r.status}:${r.body?.code || ''}`), ['403:', '400:WEAK_PASSWORD', '400:INVALID_EMAIL']);
  const ok = await call('POST', '/api/portal-admin/accounts', tok.SUPERVISOR, { email: shopEmail.toUpperCase(), name: 'Buyer', customerId: c.shop.id, temporaryPassword: PW });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.email, shopEmail);
  assert.equal(ok.body.passwordHash, undefined, 'never returned');
  assert.equal((await call('POST', '/api/portal-admin/accounts', tok.ADMIN, { email: shopEmail, name: 'x', customerId: c.shop.id, temporaryPassword: PW })).status, 409);
  await call('POST', '/api/portal-admin/accounts', tok.ADMIN, { email: `${uniq('o')}@other.example`, name: 'Other buyer', customerId: c.other.id, temporaryPassword: PW });
});

test('login: generic failure, lockout after 5 attempts, forced password change on first login', async () => {
  assert.deepEqual([(await portalLogin(shopEmail, 'wrong-pass-1')).status, (await portalLogin('nobody@x.example')).status], [401, 401]);
  const r = await portalLogin(shopEmail);
  assert.equal(r.status, 200);
  assert.equal(r.body.mustChangePassword, true);
  shopToken = r.body.token;
  const blocked = await call('GET', '/api/portal/home', shopToken);
  assert.deepEqual([blocked.status, blocked.body.code], [403, 'PORTAL_PASSWORD_CHANGE_REQUIRED']);
  assert.equal((await call('POST', '/api/portal/auth/change-password', shopToken, { currentPassword: PW, newPassword: 'weakpass' })).body.code, 'WEAK_PASSWORD');
  assert.equal((await call('POST', '/api/portal/auth/change-password', shopToken, { currentPassword: 'nope', newPassword: NEWPW })).body.code, 'WRONG_PASSWORD');
  assert.equal((await call('POST', '/api/portal/auth/change-password', shopToken, { currentPassword: PW, newPassword: NEWPW })).status, 200);
  assert.equal((await call('GET', '/api/portal/home', shopToken)).status, 200);

  const lockEmail = `${uniq('lock')}@shop.example`;
  await call('POST', '/api/portal-admin/accounts', tok.ADMIN, { email: lockEmail, name: 'Lock', customerId: c.shop.id, temporaryPassword: PW });
  for (let i = 0; i < 5; i += 1) await portalLogin(lockEmail, 'wrong-pass-x');
  assert.deepEqual([(await portalLogin(lockEmail)).status, (await portalLogin(lockEmail)).body.code], [423, 'PORTAL_LOCKED'], 'locked even with the right password');

  const otherAcc = await db.prisma.portalUser.findFirst({ where: { customerId: c.other.id } });
  await db.prisma.portalUser.update({ where: { id: otherAcc.id }, data: { mustChangePassword: false } });
  otherToken = (await portalLogin(otherAcc.email)).body.token;
});

test('portal tokens never work on staff APIs, staff tokens never work on the portal', async () => {
  for (const path of ['/api/orders', '/api/customers', '/api/mobile/field-kit', '/api/messages', `/api/invoices/x/pdf`]) {
    assert.equal((await call('GET', path, shopToken)).status, 401, path);
  }
  assert.equal((await call('GET', '/api/portal/home', tok.ADMIN)).status, 401);
  assert.equal((await call('GET', '/api/portal-admin/accounts', shopToken)).status, 401);
});

test('catalog: own special price, list price for others, inactive products hidden; home shows credit and banners', async () => {
  await call('POST', '/api/portal-admin/banners', tok.SUPERVISOR, { title: 'Ramadan offers', body: 'Order before 20th', customerGroup: 'RETAIL' });
  await call('POST', '/api/portal-admin/banners', tok.SUPERVISOR, { title: 'Wholesale only', customerGroup: 'WHOLESALE' });
  const mine = (await call('GET', '/api/portal/catalog', shopToken)).body;
  const theirs = (await call('GET', '/api/portal/catalog', otherToken)).body;
  const find = (list, id) => list.find((x) => x.id === id);
  assert.deepEqual([find(mine, p.juice.id).unitPrice, find(mine, p.juice.id).specialPrice, find(theirs, p.juice.id).unitPrice], [8.5, true, 10]);
  assert.equal(find(mine, p.old.id), undefined);
  const home = (await call('GET', '/api/portal/home', shopToken)).body;
  assert.deepEqual(home.banners.map((b) => b.title), ['Ramadan offers']);
  assert.deepEqual([home.credit.limit, home.credit.available], [1000, 1000]);
});

let orderId;
test('ordering: server prices, PENDING portal order without salesman, own customer only, retry-safe, credit limit respected', async () => {
  const body = { clientRequestId: 'cart-1', customerId: c.other.id, items: [{ productId: p.juice.id, quantity: 10, unitPrice: 0.01 }, { productId: p.water.id, quantity: 5 }, { productId: p.juice.id, quantity: 2 }], notes: 'Deliver before 10am' };
  const r = await call('POST', '/api/portal/orders', shopToken, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  orderId = r.body.id;
  const order = await db.prisma.order.findUnique({ where: { id: orderId }, include: { orderItems: true } });
  assert.deepEqual([order.customerId, order.status, order.orderType, order.salesmanId], [c.shop.id, 'PENDING', 'PORTAL', null]);
  const juice = order.orderItems.find((i) => i.productId === p.juice.id);
  assert.deepEqual([juice.quantity, Number(juice.unitPrice)], [12, 8.5], 'merged lines, special price from the server');
  assert.match(order.notes, /Portal order by Buyer: Deliver before 10am/);
  assert.equal(Number(order.totalAmount), 117.6, '(12 x 8.5 + 5 x 2) + 5% VAT');
  const again = await call('POST', '/api/portal/orders', shopToken, body);
  assert.deepEqual([again.status, again.body.id], [200, orderId]);
  const bad = await Promise.all([
    call('POST', '/api/portal/orders', shopToken, { items: [] }),
    call('POST', '/api/portal/orders', shopToken, { items: [{ productId: p.old.id, quantity: 1 }] }),
    call('POST', '/api/portal/orders', shopToken, { items: [{ productId: p.juice.id, quantity: 1.5 }] }),
    call('POST', '/api/portal/orders', shopToken, { items: [{ productId: p.juice.id, quantity: 200 }] }),
  ]);
  assert.deepEqual(bad.map((x) => `${x.status}:${x.body.code}`), ['400:INVALID_ITEMS', '400:PRODUCT_NOT_FOUND', '400:INVALID_ITEMS', '409:CREDIT_LIMIT_EXCEEDED']);
  const mine = (await call('GET', '/api/portal/orders', shopToken)).body;
  assert.ok(mine.some((o) => o.id === orderId));
  assert.ok(!(await call('GET', '/api/portal/orders', otherToken)).body.some((o) => o.id === orderId));
  assert.ok(await db.prisma.auditLog.findFirst({ where: { entityId: orderId, action: 'PORTAL_ORDER_PLACED' } }));
});

test('templates and recurring orders: scoped, validated, due orders created once per date, next date advanced', async () => {
  const t = await call('POST', '/api/portal/templates', shopToken, { name: 'Weekly basics', items: [{ productId: p.water.id, quantity: 24 }] });
  assert.equal(t.status, 201);
  assert.equal((await call('PUT', `/api/portal/templates/${t.body.id}`, otherToken, { name: 'x', items: [{ productId: p.water.id, quantity: 1 }] })).status, 404);
  assert.equal((await call('POST', '/api/portal/recurring', otherToken, { templateId: t.body.id, frequency: 'WEEKLY', startDate: '2099-01-01' })).status, 404);
  const tomorrow = portalService.uaeDate(Date.now() + 86400000);
  assert.equal((await call('POST', '/api/portal/recurring', shopToken, { templateId: t.body.id, frequency: 'DAILY', startDate: tomorrow })).body.code, 'INVALID_FREQUENCY');
  assert.equal((await call('POST', '/api/portal/recurring', shopToken, { templateId: t.body.id, frequency: 'WEEKLY', startDate: portalService.uaeDate() })).body.code, 'INVALID_DATE');
  const rec = await call('POST', '/api/portal/recurring', shopToken, { templateId: t.body.id, frequency: 'WEEKLY', startDate: tomorrow });
  assert.equal(rec.status, 201);
  const today = portalService.uaeDate();
  await db.prisma.recurringOrder.update({ where: { id: rec.body.id }, data: { nextRunDate: today } });
  const first = await call('POST', '/api/portal-admin/recurring/run', tok.SUPERVISOR, {});
  const mineResult = first.body.results.find((x) => x.id === rec.body.id);
  assert.equal(mineResult.status, 'created', JSON.stringify(first.body));
  const after = await db.prisma.recurringOrder.findUnique({ where: { id: rec.body.id } });
  assert.equal(after.nextRunDate, portalService.nextDate(today, 'WEEKLY'));
  await db.prisma.recurringOrder.update({ where: { id: rec.body.id }, data: { nextRunDate: today } });
  await call('POST', '/api/portal-admin/recurring/run', tok.SUPERVISOR, {});
  assert.equal(await db.prisma.order.count({ where: { clientRequestId: `portal:${c.shop.id}:recurring:${rec.body.id}:${today}` } }), 1, 'never twice for the same date');
  assert.equal(portalService.nextDate('2026-01-31', 'MONTHLY'), '2026-02-28');
  assert.equal(portalService.nextDate('2026-12-30', 'BIWEEKLY'), '2027-01-13');
  assert.equal((await call('POST', `/api/portal/recurring/${rec.body.id}/stop`, shopToken, {})).status, 200);
});

test('cookie session: login sets an httpOnly cookie; cookie writes need the CSRF token; deactivation revokes access', async () => {
  const r = await fetch(`${srv.base}/api/portal/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: shopEmail, password: NEWPW }) });
  const setCookie = r.headers.get('set-cookie');
  assert.match(setCookie, /portal_token=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const cookie = setCookie.split(';')[0];
  assert.equal((await fetch(`${srv.base}/api/portal/home`, { headers: { Cookie: cookie } })).status, 200);
  const noCsrf = await fetch(`${srv.base}/api/portal/orders`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ productId: p.water.id, quantity: 1 }] }) });
  assert.equal(noCsrf.status, 403);
  const acc = await db.prisma.portalUser.findUnique({ where: { email: shopEmail } });
  assert.equal((await call('PATCH', `/api/portal-admin/accounts/${acc.id}`, tok.SUPERVISOR, { isActive: false })).status, 200);
  assert.deepEqual([(await call('GET', '/api/portal/home', shopToken)).status], [401]);
  assert.equal((await portalLogin(shopEmail, NEWPW)).status, 403);
});
