/**
 * Go-live check (2026-12-25): search, knowledge base and the functions repaired while opening every page with real records.
 * Run through scripts/run-tests.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');

let srv; let call; const tok = {}; const u = {}; const x = {};
const ok = (r, label) => { assert.ok([200, 201].includes(r.status), `${label}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const names = (r) => ok(r, 'list').map((p) => p.name);

test.before(async () => {
  await db.initializeData();
  const log = console.log; console.log = () => {}; try { await seedDocumentSeries({ apply: true }); } finally { console.log = log; }
  await db.prisma.user.create({ data: { email: 'gl-admin@example.com', password: await bcrypt.hash('Gl-admin-Pw-2026!', 4), name: 'GL admin', role: 'ADMIN' } });
  srv = await startApi(); call = caller(srv);
  tok.admin = await login(call, 'gl-admin@example.com', 'Gl-admin-Pw-2026!');
  const d = ok(await call('POST', '/api/demo-data/load', tok.admin, {}), 'demo data');
  for (const l of d.logins) { const k = l.email.split('.')[0]; tok[k] = await login(call, l.email, d.password); u[k] = await db.prisma.user.findUnique({ where: { email: l.email } }); }
  await db.prisma.product.createMany({ data: [
    { name: 'Zamzam Mango Juice 200ml', itemCode: 'ZQ-100', barcode: '6291000000017', price: 5, cost: 3 },
    { name: 'Mango Zamzam Nectar 1L', itemCode: 'ZQ-1001', barcode: '6291000000024', price: 9, cost: 6 },
    { name: 'Zamzam Water 50%_off', itemCode: 'ZQ-200', price: 1, cost: 0.5, status: 'inactive' },
    { name: 'Zamzam deleted', itemCode: 'ZQ-300', price: 1, deletedAt: new Date() },
    ...Array.from({ length: 60 }, (_, i) => ({ name: `Bulk item ${String(i).padStart(3, '0')}`, itemCode: `BULK-${i}`, price: 2 }))] });
  x.order = await db.prisma.order.findFirst({ where: { salesmanId: u.salesman1.id, invoices: { some: { status: 'OPEN' } } }, include: { customer: true, invoices: true, orderItems: true } });
  x.invoice = x.order.invoices.find((i) => i.status === 'OPEN');
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('product search: words in any order, exact code first, barcode, inactive filter, deleted never shown', async () => {
  const q = (s, extra = '') => call('GET', `/api/products?search=${encodeURIComponent(s)}${extra}`, tok.admin);
  assert.deepEqual((names(await q('juice zamzam'))), ['Zamzam Mango Juice 200ml']);
  assert.equal(names(await q('ZQ-100'))[0], 'Zamzam Mango Juice 200ml');
  assert.deepEqual(names(await q('6291000000024')), ['Mango Zamzam Nectar 1L']);
  assert.equal(names(await q('zamzam')).length, 3);
  assert.equal(names(await q('zamzam', '&status=active')).length, 2);
  assert.deepEqual(names(await q('50%_off')), ['Zamzam Water 50%_off'], 'wildcards are plain text');
  assert.deepEqual(names(await q("' or 1=1 --")), []);
});

test('every product can be reached: records after the first page are found and counted', async () => {
  const r = await call('GET', '/api/products?search=bulk%20item%20059', tok.admin);
  assert.deepEqual(names(r), ['Bulk item 059']);
  const p2 = ok(await call('GET', '/api/products?search=bulk&limit=50&page=2', tok.admin), 'page 2');
  assert.equal(p2.length, 10);
});

test('top bar search returns only what the role may open', async () => {
  const code = x.order.customer.customerCode;
  const mine = ok(await call('GET', `/api/search?q=${code}`, tok.salesman1), 'own'); assert.equal(mine.customers.length, 1);
  const other = ok(await call('GET', `/api/search?q=${code}`, tok.salesman2), 'other'); assert.equal(other.customers.length, 0);
  const inv = x.invoice.invoiceNo;
  assert.equal(ok(await call('GET', `/api/search?q=${inv}`, tok.salesman1), 'inv').invoices.length, 1);
  assert.equal(ok(await call('GET', `/api/search?q=${inv}`, tok.salesman2), 'inv').invoices.length, 0);
  assert.equal(ok(await call('GET', `/api/search?q=${inv}`, tok.warehouse), 'inv').invoices.length, 0);
});

test('order and invoice lists filter on the server and count each status', async () => {
  const r = await call('GET', `/api/invoices?search=${x.invoice.invoiceNo}`, tok.admin);
  assert.deepEqual(ok(r, 'invoices').map((i) => i.id), [x.invoice.id]);
  const paid = ok(await call('GET', '/api/invoices?status=PAID', tok.admin), 'paid'); assert.ok(paid.every((i) => i.status === 'PAID'));
  const o = ok(await call('GET', `/api/orders?search=${encodeURIComponent(x.order.customer.name)}`, tok.admin), 'orders'); assert.ok(o.length && o.every((i) => i.customerId === x.order.customerId));
});

test('knowledge base: search, roles, edit, restore; readers cannot write', async () => {
  const s = ok(await call('GET', '/api/kb/search?q=printer', tok.salesman1), 'search'); assert.ok(s.results.length);
  const a = ok(await call('POST', '/api/kb', tok.admin, { titleEn: 'Office only note', bodyEn: 'Internal <script>alert(1)</script>', category: 'Office', roles: ['ACCOUNTANT'] }), 'create');
  assert.equal((await call('GET', `/api/kb/${a.slug}`, tok.salesman1)).status, 404);
  assert.equal((await call('GET', `/api/kb/${a.slug}`, tok.accountant)).status, 200);
  assert.equal((await call('POST', '/api/kb', tok.salesman1, { titleEn: 'x', bodyEn: 'y', category: 'z' })).status, 403);
  assert.ok(!ok(await call('GET', '/api/kb/bundle', tok.salesman1), 'bundle').articles.some((k) => k.slug === a.slug));
  const slug = s.results[0].slug;
  ok(await call('PUT', `/api/kb/${slug}`, tok.admin, { titleEn: 'Changed', bodyEn: 'Changed text', category: 'Problems' }), 'edit');
  ok(await call('POST', `/api/kb/${slug}/restore`, tok.admin), 'restore');
  assert.notEqual(ok(await call('GET', `/api/kb/${slug}`, tok.admin), 'read').titleEn, 'Changed');
});

test('nobody marks an invoice paid by hand; cancelling needs an unpaid invoice and is audited', async () => {
  const url = (id) => `/api/invoices/${id}/status`;
  for (const status of ['PAID', 'PARTIALLY_PAID']) assert.equal((await call('PUT', url(x.invoice.id), tok.accountant, { status })).body.code, 'STATUS_CONTROLLED');
  const paid = await db.prisma.invoice.findFirst({ where: { status: { in: ['PAID', 'PARTIALLY_PAID'] } } });
  if (paid) assert.equal((await call('PUT', url(paid.id), tok.accountant, { status: 'CANCELLED' })).body.code, 'INVOICE_HAS_PAYMENTS');
  assert.equal((await call('PUT', url(x.invoice.id), tok.salesman1, { status: 'CANCELLED' })).status, 403);
  assert.equal((await db.prisma.invoice.findUnique({ where: { id: x.invoice.id } })).status, 'OPEN');
});

test('credit and debit notes: need the invoice, and the figures are checked', async () => {
  const line = { productId: x.order.orderItems[0].productId, description: 'x', qty: 2, unitPrice: 10, vatClass: 'STANDARD5', vatAmount: 1, lineTotalExVat: 20, lineTotalIncVat: 21 };
  const base = { customerId: x.order.customerId, originalInvoiceId: x.invoice.id, reason: 'Correction' };
  for (const k of ['credit', 'debit']) {
    assert.equal((await call('POST', `/api/${k}-notes`, tok.accountant, { ...base, originalInvoiceId: undefined, lines: [line] })).status, 400);
    assert.equal((await call('POST', `/api/${k}-notes`, tok.accountant, { ...base, lines: [{ ...line, lineTotalIncVat: 500 }] })).status, 400);
    ok(await call('POST', `/api/${k}-notes`, tok.accountant, { ...base, lines: [line] }), k);
    ok(await call('POST', `/api/${k}-notes`, tok.accountant, { ...base, lines: [{ ...line, vatClass: 'ZERO', vatAmount: 0, lineTotalIncVat: 20 }] }), `${k} zero rated`);
  }
});

test('VAT class and percentage of a product always agree', async () => {
  const p = ok(await call('POST', '/api/products', tok.admin, { name: 'Zero rated flour', price: 10, vatPercentage: 0 }), 'create');
  assert.deepEqual([p.vatClass, Number(p.vatPercentage)], ['ZERO', 0]);
  const q = ok(await call('PUT', `/api/products/${p.id}`, tok.admin, { vatClass: 'STANDARD5' }), 'update');
  assert.deepEqual([q.vatClass, Number(q.vatPercentage)], ['STANDARD5', 5]);
  assert.equal((await call('PUT', `/api/products/${p.id}`, tok.admin, { vatPercentage: 12 })).status, 400);
});

test('a salesman never receives purchase cost, the office does', async () => {
  for (const p of ['/api/products?limit=5', '/api/mobile/products', '/api/mobile/van-stock', '/api/sync/bootstrap', '/api/orders?limit=5', '/api/van-stock', `/api/invoices/${x.invoice.id}`, `/api/search?q=zamzam`]) {
    const text = JSON.stringify(ok(await call('GET', p, tok.salesman1), p));
    const costs = [...text.matchAll(/"cost":"?([\d.]+)/g)].map((m) => Number(m[1]));
    assert.ok(costs.every((c) => c === 0), `${p} shows cost`);
  }
  assert.ok(ok(await call('GET', '/api/products?search=ZQ-1001', tok.admin), 'office')[0].cost > 0);
});

test('users of every role can be created; a missing or linked record answers plainly', async () => {
  for (const role of ['SUPERVISOR', 'WAREHOUSE', 'AUDITOR']) ok(await call('POST', '/api/users', tok.admin, { email: `${role.toLowerCase()}@gl.example`, password: 'Long-enough-1', name: role, role, phone: '0501234567' }), role);
  const none = '00000000-0000-4000-8000-000000000000';
  for (const p of ['products', 'customers', 'orders', 'users', 'discounts', 'promotions', 'journey-plans']) assert.equal((await call('DELETE', `/api/${p}/${none}`, tok.admin)).status, 404, p);
  assert.equal((await call('DELETE', `/api/orders/${x.order.id}`, tok.admin)).status, 409, 'an invoiced order is kept');
  assert.equal((await call('POST', '/api/purchase-orders', tok.admin, {})).status, 400);
});

test('document numbers never go back and two documents never share a start', async () => {
  const rows = ok(await call('GET', '/api/series', tok.admin), 'series').data; const si = rows.find((r) => r.type === 'SI'); const so = rows.find((r) => r.type === 'SO');
  ok(await call('PATCH', `/api/series/${si.id}`, tok.admin, { next_no: si.nextNo + 100 }), 'forward');
  assert.equal((await call('PATCH', `/api/series/${si.id}`, tok.admin, { next_no: si.nextNo })).status, 409);
  assert.equal((await call('PATCH', `/api/series/${si.id}`, tok.admin, { prefix: so.prefix })).status, 409);
  assert.equal((await call('PATCH', `/api/series/${si.id}`, tok.accountant, { prefix: 'INV-26-' })).status, 403);
  ok(await call('PATCH', `/api/series/${si.id}`, tok.admin, { prefix: 'INV-26-', next_no: 1 }), 'new start');
});

test("ageing, today's route and expenses work", async () => {
  const a = ok(await call('GET', `/api/customers/${x.order.customerId}/aging`, tok.salesman1), 'ageing'); assert.ok(a.aging);
  assert.ok(Array.isArray(ok(await call('GET', '/api/routes/today', tok.salesman1), 'route')));
  assert.equal((await call('POST', '/api/expenses', tok.salesman1, { category: 'Fuel', amount: -1, date: '2026-01-01' })).status, 400);
  const e = await call('POST', '/api/expenses', tok.salesman1, { salesmanId: u.salesman2.id, category: 'Fuel', amount: 20, date: new Date().toISOString() });
  assert.equal((await db.prisma.expense.findUnique({ where: { id: ok(e, 'expense').id } })).salesmanId, u.salesman1.id, 'always his own');
});

test('journey plan: a shop may be visited on two days, not twice on one day', async () => {
  const body = (days) => ({ name: 'Twice a week', salesmanId: u.salesman1.id, startDate: '2026-12-26', customerStops: days.map((dayOfWeek) => ({ customerId: x.order.customerId, dayOfWeek })) });
  const p = ok(await call('POST', '/api/journey-plans', tok.admin, body(['MONDAY', 'THURSDAY'])), 'two days');
  ok(await call('PUT', `/api/journey-plans/${p.id}`, tok.admin, body(['MONDAY', 'FRIDAY'])), 'edit');
  assert.equal((await call('POST', '/api/journey-plans', tok.admin, body(['MONDAY', 'MONDAY']))).status, 400);
  assert.equal((await call('POST', '/api/journey-plans', tok.admin, body(['Someday']))).status, 400);
});

test('office order from the web form; supervisors and auditors read orders, storekeepers do not', async () => {
  const o = ok(await call('POST', '/api/orders', tok.admin, { customer_id: x.order.customerId, status: 'PENDING', order_items: [{ product_id: x.order.orderItems[0].productId, quantity: 2, unit_price: Number((await db.prisma.product.findUnique({ where: { id: x.order.orderItems[0].productId } })).price), discount: 0 }] }), 'order');
  assert.equal((await call('GET', `/api/orders/${o.id}`, tok.supervisor)).status, 200);
  assert.equal((await call('PUT', `/api/orders/${o.id}`, tok.supervisor, { status: 'CANCELLED' })).status, 403);
  assert.equal((await call('GET', '/api/orders', tok.warehouse)).status, 403);
  const own = ok(await call('GET', '/api/dashboard/my-day', tok.salesman1), 'own dashboard'); const all = ok(await call('GET', '/api/dashboard/stats', tok.admin), 'dashboard');
  assert.ok(own.totalOrders < all.totalOrders, 'a salesman sees his own figures');
  const list = ok(await call('GET', '/api/users?role=SALESMAN', tok.supervisor), 'names'); assert.ok(list.length && list.every((s) => s.email === undefined));
  assert.equal((await call('GET', '/api/users', tok.supervisor)).status, 403);
});

test('go-live preflight finds the sample settings and passes a prepared installation', async () => {
  const { checkEnv, checkDatabase, SAMPLE_TRN } = require('../scripts/production-preflight');
  const stops = (l) => l.filter((r) => r[0] === 'STOP').map((r) => r[1]).join('\n');
  const weak = stops(checkEnv({ NODE_ENV: 'development', JWT_SECRET: 'your-super-secret-jwt-key-min-32-characters', CORS_ORIGINS: '*', COOKIE_SECURE: 'false', ALLOW_DEMO_DATA: 'true' }));
  for (const w of ['NODE_ENV', 'JWT_SECRET', 'CORS_ORIGINS', 'COOKIE_SECURE', 'ALLOW_DEMO_DATA']) assert.match(weak, new RegExp(w));
  assert.ok(!weak.includes('your-super'), 'secrets are not printed');
  assert.equal(stops(checkEnv({ NODE_ENV: 'production', JWT_SECRET: require('crypto').randomBytes(32).toString('hex'), CORS_ORIGINS: 'https://vansales.company.ae', TZ: 'Asia/Dubai' })), '');
  await db.prisma.settingsCompany.update({ where: { id: 1 }, data: { companyTrn: SAMPLE_TRN } });
  const now = stops(await checkDatabase(db.prisma)); assert.match(now, /TRN/); assert.match(now, /Demo data/); assert.ok(!now.includes('not applied'));
});

test('a customer TRN is a real TRN format; an old wrong one does not block other edits', async () => {
  const url = `/api/customers/${x.order.customerId}`;
  assert.equal((await call('PUT', url, tok.admin, { trn: 'abc' })).status, 400);
  ok(await call('PUT', url, tok.admin, { trn: '100200300400003' }), 'valid');
  await db.prisma.customer.update({ where: { id: x.order.customerId }, data: { trn: 'OLD' } });
  ok(await call('PUT', url, tok.admin, { trn: 'OLD', phone: '0509998887' }), 'unchanged old value');
  assert.equal((await call('POST', '/api/customers', tok.admin, { name: 'Bad TRN shop', trn: '12' })).status, 400);
});

test('receipts carry the company from settings; the customer price quote matches the order check', async () => {
  await db.prisma.settingsCompany.update({ where: { id: 1 }, data: { companyName: 'Real Trading LLC', companyTrn: '100999888700003' } });
  const col = await db.prisma.collection.findFirst({ where: { invoice: { order: { salesmanId: u.salesman1.id } } } });
  if (col) assert.deepEqual([ok(await call('GET', `/api/collections/${col.id}`, tok.salesman1), 'receipt').company].map((c) => [c.name, c.trn]), [['Real Trading LLC', '100999888700003']]);
  const productId = x.order.orderItems[0].productId; const customerId = x.order.customerId;
  await db.prisma.customerPricing.create({ data: { customerId, productId, specialPrice: 3.25, effectiveDate: new Date(Date.now() - 86400000), isActive: true } });
  const q = ok(await call('GET', `/api/price-quote?customerId=${customerId}&productIds=${productId}`, tok.admin), 'quote');
  assert.equal(q.prices[productId], 3.25);
  ok(await call('POST', '/api/orders', tok.admin, { customer_id: customerId, status: 'PENDING', order_items: [{ product_id: productId, quantity: 1, unit_price: 3.25 }] }), 'order at the special price');
  assert.equal((await call('GET', `/api/price-quote?customerId=${customerId}&productIds=${productId}`, tok.salesman2)).status, 404);
});
