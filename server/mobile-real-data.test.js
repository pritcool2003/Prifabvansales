/**
 * The phone shows only what the server or the phone's own records say (2026-12-26): no invented figures, every address it calls exists,
 * and each list reads the fields the server really sends. Run through scripts/run-tests.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8');
let srv; let call; let tok; let me; let order;
const get = async (url) => { const r = await call('GET', url, tok); assert.equal(r.status, 200, `${url}: ${JSON.stringify(r.body).slice(0, 200)}`); return r.body; };

test.before(async () => {
  await db.initializeData();
  const log = console.log; console.log = () => {}; try { await seedDocumentSeries({ apply: true }); } finally { console.log = log; }
  await db.prisma.user.create({ data: { email: 'real-admin@example.com', password: await bcrypt.hash('Real-admin-Pw-2026!', 4), name: 'Real admin', role: 'ADMIN' } });
  srv = await startApi(); call = caller(srv);
  const d = (await call('POST', '/api/demo-data/load', await login(call, 'real-admin@example.com', 'Real-admin-Pw-2026!'), {})).body;
  const l = d.logins.find((x) => x.email.startsWith('salesman1'));
  tok = await login(call, l.email, d.password); me = await db.prisma.user.findUnique({ where: { email: l.email } });
  order = await db.prisma.order.findFirst({ where: { salesmanId: me.id, invoices: { some: {} } }, include: { invoices: true, customer: true } });
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('every address the phone calls exists on the server', async () => {
  const text = (n) => (ts.isStringLiteralLike(n) ? n.text : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => `nope${s.literal.text}`).join('') : null);
  const calls = new Map();
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!/^(_archived|__tests__|i18n|dev)$/.test(e.name)) walk(p); continue; }
      if (!/\.tsx?$/.test(e.name)) continue;
      const sf = ts.createSourceFile(p, fs.readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true, p.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      (function visit(n) {
        if (ts.isCallExpression(n) && /(^|\.)(request|fetchJSON)$/.test(n.expression.getText()) && n.arguments.length && text(n.arguments[0])?.startsWith('/')) {
          const url = text(n.arguments[0]).replace(/\?.*$/, '').replace(/^\/api\//, '/').replace('print/nope', 'print/invoices').replace(/([a-z-])nope$/, '$1');
          calls.set(`${n.arguments[1]?.getText().match(/method:\s*'(\w+)'/)?.[1] || 'GET'} ${url}`, `${e.name}`);
        }
        ts.forEachChild(n, visit);
      })(sf);
    }
  })(SRC);
  assert.ok(calls.size > 60, `${calls.size} calls found`);
  const missing = [];
  for (const [key, file] of calls) {
    if (/\/auth\//.test(key)) continue; // signing in and out is covered by the sign-in tests
    const [method, url] = key.split(' ');
    const r = await call(method, `/api${url}`, tok, method === 'GET' ? undefined : {});
    if ((r.status === 404 && r.body?.error === 'Route not found') || r.status >= 500) missing.push(`${key} (${file}) ${r.status}`);
  }
  assert.deepEqual(missing, []);
});

test('performance: the real month, a percentage only against a target the office set, and no stand-in figures', async () => {
  const now = new Date(Date.now() + 4 * 3600 * 1000); const period = { targetPeriodMonth: now.getUTCMonth() + 1, targetPeriodYear: now.getUTCFullYear() };
  await db.prisma.salesTarget.deleteMany({ where: { salesmanId: me.id } });
  const invoiced = (await db.prisma.invoice.findMany({ where: { order: { salesmanId: me.id }, deletedAt: null } })).reduce((s, i) => s + Number(i.subtotal), 0);
  const a = await get('/api/analytics/my-score');
  assert.equal(a.sales, Math.round(invoiced * 100) / 100); assert.equal(a.salesTargetPercent, null);
  assert.equal(a.orders, await db.prisma.order.count({ where: { salesmanId: me.id, status: { not: 'CANCELLED' } } }));
  for (const k of ['rank', 'trend', 'history']) assert.equal(k in a, false, k);
  await db.prisma.salesTarget.create({ data: { salesmanId: me.id, ...period, salesTargetAmount: invoiced * 2, collectionTargetAmount: 0 } });
  assert.equal((await get('/api/analytics/my-score')).salesTargetPercent, 50);
  const screen = read('screens', 'dashboard', 'PerformanceScreen.tsx');
  assert.doesNotMatch(screen, /45000|Excellent|score: 85/);
});

test("today's route keeps what already happened after a reload", async () => {
  const stops = (await get('/api/mobile/route/today')).stops;
  if (stops.length < 3) { // the demo route may not cover today's weekday: put three shops on it
    const plan = await db.prisma.beatPlan.findFirst({ where: { salesmanId: me.id, isActive: true } });
    const day = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][new Date(Date.now() + 4 * 3600 * 1000).getUTCDay()];
    const have = new Set(stops.map((s) => s.customerId));
    const more = (await db.prisma.customer.findMany({ where: { territoryId: me.territoryId, deletedAt: null } })).filter((c) => !have.has(c.id)).slice(0, 3 - stops.length);
    for (const [i, c] of more.entries()) await db.prisma.beatPlanItem.create({ data: { beatPlanId: plan.id, customerId: c.id, dayOfWeek: day, sequence: 50 + i } });
  }
  const [a, b, c] = (await get('/api/mobile/route/today')).stops;
  await db.prisma.customerVisit.deleteMany({ where: { userId: me.id } }); await db.prisma.visitSkip.deleteMany({ where: { salesmanId: me.id } });
  await db.prisma.customerVisit.create({ data: { userId: me.id, customerId: a.customerId, checkInTime: new Date(), checkOutTime: new Date() } });
  const open = await db.prisma.customerVisit.create({ data: { userId: me.id, customerId: b.customerId, checkInTime: new Date() } });
  await db.prisma.visitSkip.create({ data: { salesmanId: me.id, customerId: c.customerId, visitDate: new Date(Date.now() + 4 * 3600 * 1000).toISOString().slice(0, 10), reasonCode: 'SHOP_CLOSED' } });
  const after = new Map((await get('/api/mobile/route/today')).stops.map((s) => [s.customerId, s]));
  assert.equal(after.get(a.customerId).status, 'VISITED');
  assert.deepEqual([after.get(b.customerId).status, after.get(b.customerId).visitId], ['IN_PROGRESS', open.id]);
  assert.equal(after.get(c.customerId).status, 'SKIPPED');
});

test('dashboard revenue leaves out cancelled orders', async () => {
  const before = (await get('/api/mobile/dashboard')).totalRevenue;
  await db.prisma.order.create({ data: { orderNumber: 'REAL-CANCELLED', customerId: order.customerId, salesmanId: me.id, totalAmount: 9999, status: 'CANCELLED', orderDate: new Date() } });
  assert.equal((await get('/api/mobile/dashboard')).totalRevenue, before);
});

test('lists read the fields the server sends', async () => {
  await db.prisma.delivery.create({ data: { invoiceId: order.invoices[0].id } });
  const [d] = await get('/api/deliveries');
  assert.equal(d.invoice.customer.name, order.customer.name); assert.equal(d.invoice.totalAmount, Number(order.invoices[0].grandTotal)); assert.ok(d.invoice.invoiceNumber);
  const deliveries = read('screens', 'deliveries', 'DeliveriesScreen.tsx');
  for (const f of ['item.invoice?.invoiceNumber', 'item.invoice?.customer?.name', 'item.invoice?.totalAmount']) assert.ok(deliveries.includes(f), f);
  assert.doesNotMatch(deliveries, /\['ALL'[^\]]*IN_TRANSIT/);
  assert.equal((await call('POST', '/api/expenses', tok, { category: 'FUEL', amount: 12, date: new Date().toISOString(), description: 'x' })).status, 201);
  const [e] = await get('/api/expenses'); assert.ok(e.expense_number && e.salesman_name);
  const expenses = read('screens', 'expenses', 'ExpensesScreen.tsx');
  assert.match(expenses, /item\.salesman_name/); assert.match(expenses, /String\(item\.status \|\| 'PENDING'\)\.toUpperCase\(\)/);
  const [stock] = (await get('/api/mobile/van-stock')).data; assert.equal(typeof stock.product.minStockLevel, 'number');
  const van = read('screens', 'van-stock', 'VanStockScreen.tsx'); assert.match(van, /item\.product\?\.minStockLevel/); assert.doesNotMatch(van, /\|\| 10|warehouseQuantity/);
});

test("the phone's own list adds only what still waits to be sent, with the customer's name", async () => {
  const m = { exports: {} }; let online = [{ id: 's1', clientRequestId: 'r1', receiptNo: 'RC-1' }]; let fail = false;
  const code = ts.transpileModule(read('services', 'fieldDataSource.ts'), { compilerOptions: { module: 'commonjs', target: 'es2021', esModuleInterop: true } }).outputText;
  const local = [{ id: 'l1', serverId: 's1', clientRequestId: 'r1', customerId: 'c1', amount: 5 }, { id: 'l2', serverId: '', clientRequestId: 'r1', customerId: 'c1', amount: 5 }, { id: 'l3', serverId: '', clientRequestId: 'r3', customerId: 'c1', amount: 7 }];
  new Function('exports', 'require', code)(m.exports, (id) => {
    if (id === 'react-native') return { Platform: { OS: 'android' } };
    if (id.endsWith('/api')) return { apiClient: { request: async () => { if (fail) throw new Error('offline'); return { data: online }; } } };
    if (id.endsWith('/runtime')) return { isExpoGo: false };
    if (id.endsWith('FieldOperationsRepository')) return { FieldOperationsRepository: class { async getCollections() { return local; } } };
    if (id.endsWith('CustomerRepository')) return { CustomerRepository: class { async getAll() { return [{ id: 'x', serverId: 'c1', name: 'Al Noor' }]; } } };
    throw new Error(id);
  });
  const rows = await m.exports.fieldDataSource.getCollections();
  assert.deepEqual(rows.map((r) => r.id), ['l3', 's1']); assert.equal(rows[0].customerName, 'Al Noor'); assert.equal(rows[0].unsynced, true);
  fail = true;
  assert.deepEqual((await m.exports.fieldDataSource.getCollections()).map((r) => r.id), ['l1', 'l2', 'l3']);
  assert.match(read('screens', 'orders', 'OrdersScreen.tsx'), /orderId: item\.serverId \|\| '', localId: item\.id/);
});
