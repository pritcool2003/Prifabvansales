/**
 * Essential gaps from the competitor comparison (2026-12-24):
 *   volume / slab discounts and bundle prices (server + offline phone engine), return authorisation thresholds,
 *   skip reasons and planned vs actual route, automatic field warnings (unvisited outlets, target lag, low van stock),
 *   ERP inbound import of customers, products and customer prices.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');
const bcrypt = require('bcryptjs');
const db = require('./database');
const engine = require('./services/promotionEngine');
const orderService = require('./services/orderService');
const invoiceService = require('./services/invoiceService');
const fieldWarnings = require('./services/fieldWarningsService');
const { startApi, caller, login } = require('./test-api');

const run = `eg${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; const tok = {}; const u = {}; let territory;
const UAE = (d = new Date()) => new Date(new Date(d).getTime() + 4 * 3600000).toISOString().slice(0, 10);
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const weekday = (date) => DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];

async function product(price, vanQty = 10000) {
  const p = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('Prod'), price } });
  if (vanQty !== null) await db.prisma.vanStock.create({ data: { salesmanId: u.SALESMAN.id, productId: p.id, batchKey: 'NO_BATCH', quantity: vanQty } });
  return p;
}
const customer = (extra = {}) => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('Cust'), territoryId: territory.id, ...extra } });
const salesmanUser = () => ({ userId: u.SALESMAN.id, role: 'SALESMAN' });

test.before(async () => {
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('T') } });
  for (const role of ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'SALESMAN', 'AUDITOR']) {
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const row = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `EG ${role}`, role, ...(role === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    u[role] = { id: row.id, email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(u)) tok[role] = await login(call, u[role].email, u[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

/* ------------------------------------------------------------ promotions */

const rule = (p) => engine.normalize({ id: p.id || uniq('R'), name: 'r', isActive: true, priority: 0, value: 0, productIds: [], categoryIds: [], customerIds: [], ...p });

test('slab discount: highest tier reached, by units or by value; nothing below the first tier', () => {
  const slab = rule({ type: 'SLAB', ruleConfig: { basis: 'QTY', tiers: [{ min: 50, discountPercent: 5 }, { min: 10, discountPercent: 2 }] } });
  const lines = (q) => [{ index: 0, productId: 'a', quantity: q, unitPrice: 10 }];
  assert.equal(engine.evaluate({ lines: lines(9), rules: [slab] }).totalDiscount, 0);
  assert.equal(engine.evaluate({ lines: lines(10), rules: [slab] }).totalDiscount, 2); // 100 x 2%
  assert.equal(engine.evaluate({ lines: lines(49), rules: [slab] }).totalDiscount, 9.8);
  assert.equal(engine.evaluate({ lines: lines(50), rules: [slab] }).totalDiscount, 25); // 500 x 5%
  const byValue = rule({ type: 'VOLUME_DISCOUNT', ruleConfig: { basis: 'AMOUNT', tiers: [{ min: 1000, discountPercent: 3 }] } });
  assert.equal(byValue.type, 'SLAB');
  assert.equal(engine.evaluate({ lines: lines(99), rules: [byValue] }).totalDiscount, 0);
  assert.equal(engine.evaluate({ lines: lines(100), rules: [byValue] }).totalDiscount, 30);
  assert.equal(engine.evaluate({ lines: lines(100), rules: [rule({ type: 'SLAB', ruleConfig: {} })] }).totalDiscount, 0, 'no tiers -> no discount');
});

test('bundle price: complete sets only, never negative, split by value over the bundle products', () => {
  const b = rule({ type: 'BUNDLE', productIds: ['a', 'b'], ruleConfig: { bundleItems: [{ productId: 'a', quantity: 2 }, { productId: 'b', quantity: 1 }], bundlePrice: 25 } });
  // one set = 2 x 10 + 1 x 15 = 35 -> 25: 10 off per set
  const r1 = engine.evaluate({ lines: [{ index: 0, productId: 'a', quantity: 5, unitPrice: 10 }, { index: 1, productId: 'b', quantity: 2, unitPrice: 15 }], rules: [b] });
  assert.equal(r1.totalDiscount, 20); // 2 complete sets (a: 5/2 = 2, b: 2/1 = 2)
  assert.equal(r1.lineDiscounts.get(0), 11.43); // 20 x 20/35
  assert.equal(r1.lineDiscounts.get(1), 8.57);
  assert.equal(engine.evaluate({ lines: [{ index: 0, productId: 'a', quantity: 5, unitPrice: 10 }], rules: [b] }).totalDiscount, 0, 'missing product -> no set');
  const dear = rule({ type: 'BUNDLE', productIds: ['a', 'b'], ruleConfig: { bundleItems: [{ productId: 'a', quantity: 1 }, { productId: 'b', quantity: 1 }], bundlePrice: 100 } });
  assert.equal(engine.evaluate({ lines: [{ index: 0, productId: 'a', quantity: 1, unitPrice: 10 }, { index: 1, productId: 'b', quantity: 1, unitPrice: 15 }], rules: [dear] }).totalDiscount, 0, 'bundle dearer than items -> no discount');
});

function loadMobileEngine() {
  const M = path.join(__dirname, '..', 'mobile-app', 'src');
  const tx = (file) => ts.transpileModule(fs.readFileSync(path.join(M, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, experimentalDecorators: true } }).outputText;
  const vat = { exports: {} };
  vm.runInNewContext(tx('utils/vatCalculator.ts'), { exports: vat.exports, module: vat, require: () => ({}), console, Math, Number });
  const ctx = { exports: {}, module: { exports: {} }, console, Promise, Date, Number, String, Math, JSON, Object, Array };
  ctx.require = (id) => {
    if (id === '../utils/vatCalculator') return vat.exports;
    if (id === '@nozbe/watermelondb') return { Q: {} };
    return {};
  };
  vm.runInNewContext(tx('services/PromotionEngine.ts'), ctx);
  return ctx.exports.PromotionEngine;
}

test('phone and server give the same slab and bundle discounts (500 random carts)', async () => {
  const PE = loadMobileEngine();
  const ids = ['p1', 'p2', 'p3', 'p4'];
  let rnd = 42; const r = () => { rnd = (rnd * 1103515245 + 12345) % 2147483648; return rnd / 2147483648; };
  for (let i = 0; i < 500; i += 1) {
    const cart = ids.filter(() => r() < 0.8).map((id) => ({ productId: id, quantity: 1 + Math.floor(r() * 40), price: Math.round((1 + r() * 60) * 100) / 100 }));
    if (!cart.length) continue;
    const promos = [
      { id: 's', name: 'slab', type: 'SLAB', isActive: true, priority: 2, productIds: ['p1', 'p2'], categoryIds: [], customerIds: [], ruleConfig: { basis: r() < 0.5 ? 'QTY' : 'AMOUNT', tiers: [{ min: 10, discountPercent: 2.5 }, { min: 30, discountPercent: 7 }, { min: 400, discountPercent: 4 }] } },
      { id: 'b', name: 'bundle', type: 'BUNDLE', isActive: true, priority: 1, productIds: ['p3', 'p4'], categoryIds: [], customerIds: [], ruleConfig: { bundleItems: [{ productId: 'p3', quantity: 2 }, { productId: 'p4', quantity: 3 }], bundlePrice: Math.round(r() * 200 * 100) / 100 } },
    ];
    const phone = await PE.calculateDiscounts(cart, 'c1', promos);
    const server = engine.evaluate({ lines: cart.map((c, index) => ({ index, productId: c.productId, quantity: c.quantity, unitPrice: c.price })), rules: promos.map(engine.normalize), customerId: 'c1' });
    assert.equal(phone.totalDiscount, server.totalDiscount, JSON.stringify({ cart, promos }));
    cart.forEach((c, index) => assert.equal(phone.lineDiscounts[c.productId] || 0, server.lineDiscounts.get(index) || 0));
  }
});

test('promotion API: validates slab and bundle rules; a field order gets the slab discount', async () => {
  const A = await product(10); const B = await product(20);
  const base = { name: uniq('Promo'), startDate: '2026-01-01', endDate: '2099-12-31', scope: 'specific_products' };
  const bad = await Promise.all([
    call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'SLAB', productIds: [A.id] }),
    call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'SLAB', productIds: [A.id], ruleConfig: { tiers: [{ min: 5, discountPercent: 120 }] } }),
    call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'SLAB', productIds: [A.id], ruleConfig: { tiers: [{ min: 5, discountPercent: 2 }, { min: 5, discountPercent: 3 }] } }),
    call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'BUNDLE', ruleConfig: { bundleItems: [{ productId: A.id, quantity: 1 }], bundlePrice: 5 } }),
    call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'BUNDLE', ruleConfig: { bundleItems: [{ productId: A.id, quantity: 1 }, { productId: B.id, quantity: 1 }], bundlePrice: 0 } }),
    call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'BUNDLE', ruleConfig: { bundleItems: [{ productId: A.id, quantity: 1 }, { productId: '00000000-0000-0000-0000-000000000000', quantity: 1 }], bundlePrice: 5 } }),
  ]);
  assert.deepEqual(bad.map((x) => `${x.status}:${x.body?.code}`), Array(6).fill('400:INVALID_PROMOTION'), JSON.stringify(bad.map((x) => x.body)));
  const slab = await call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'SLAB', productIds: [A.id], ruleConfig: { basis: 'QTY', tiers: [{ min: 10, discountPercent: 2 }, { min: 20, discountPercent: 5 }] } });
  assert.equal(slab.status, 201, JSON.stringify(slab.body));
  const bundle = await call('POST', '/api/promotions', tok.ADMIN, { ...base, name: uniq('Bundle'), type: 'BUNDLE', ruleConfig: { bundleItems: [{ productId: A.id, quantity: 1 }, { productId: B.id, quantity: 1 }], bundlePrice: 27 } });
  assert.equal(bundle.status, 201, JSON.stringify(bundle.body));
  const stored = await db.prisma.promotion.findUnique({ where: { id: bundle.body.id } });
  assert.deepEqual(stored.productIds.sort(), [A.id, B.id].sort(), 'bundle products become the promotion scope');
  const pulled = await call('GET', '/api/mobile/promotions', tok.SALESMAN);
  const sent = (pulled.body.data || []).find((p) => p.id === slab.body.id);
  assert.equal(sent.type, 'SLAB'); assert.equal(sent.ruleConfig.tiers.length, 2, 'devices receive the rule parameters');

  const cust = await customer();
  const order = await orderService.createOrder({ customer_id: cust.id, status: 'CONFIRMED', order_items: [{ product_id: A.id, quantity: 20, unit_price: 10 }] }, salesmanUser(), { isOfflineSync: true });
  // 20 x 10 = 200: slab 5% = 10
  const lines = await db.prisma.orderItem.findMany({ where: { orderId: order.id } });
  assert.equal(lines.reduce((s, l) => s + Number(l.totalPrice), 0), 190, JSON.stringify(lines));
  const saved = await db.prisma.order.findUnique({ where: { id: order.id } });
  assert.deepEqual(saved.appliedPromotions.map((a) => `${a.id === slab.body.id}:${a.type}:${a.discount}`), ['true:SLAB:10']);
});

/* ------------------------------------------------- return authorisation */

async function soldInvoice(cust, p, qty) {
  const order = await orderService.createOrder({ customer_id: cust.id, status: 'CONFIRMED', order_items: [{ product_id: p.id, quantity: qty, unit_price: Number(p.price) }] }, salesmanUser(), { isOfflineSync: true });
  return invoiceService.createInvoiceForOrder(order.id);
}

test('return thresholds: none set -> supervisor approves; within limits -> approved automatically; above -> waits with the reason', async () => {
  const p = await product(10); const cust = await customer();
  const inv = await soldInvoice(cust, p, 50);
  const ret = (qty, crid) => call('POST', '/api/sync/push', tok.SALESMAN, { operations: [{ entity: 'returns', action: 'create', clientRequestId: crid, payload: { customerId: cust.id, invoiceId: inv.id, clientRequestId: crid, reason: 'Damaged', items: [{ productId: p.id, quantity: qty, condition: 'DAMAGED' }] } }] });
  const first = await ret(1, uniq('rt'));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  let rows = await db.prisma.salesReturn.findMany({ where: { customerId: cust.id } });
  assert.deepEqual(rows.map((r) => r.status), ['PENDING'], 'no limits set: every return waits');

  const badLimit = await call('PUT', '/api/return-authorization', tok.ADMIN, { autoApproveMaxValue: -5 });
  assert.equal(badLimit.status, 400);
  assert.equal((await call('PUT', '/api/return-authorization', tok.SALESMAN, { autoApproveMaxValue: 100 })).status, 403);
  const setLimit = await call('PUT', '/api/return-authorization', tok.ACCOUNTANT, { autoApproveMaxValue: 100, autoApproveMaxUnits: 4 });
  assert.equal(setLimit.status, 200, JSON.stringify(setLimit.body));
  assert.deepEqual((await call('GET', '/api/return-authorization', tok.SALESMAN)).body, { autoApproveMaxValue: 100, autoApproveMaxUnits: 4 });

  await ret(3, uniq('rt')); // 3 x 10 + VAT = 31.50, 3 units -> automatic
  await ret(5, uniq('rt')); // 52.50 AED is fine, but 5 units > 4 -> waits
  rows = await db.prisma.salesReturn.findMany({ where: { customerId: cust.id }, orderBy: { createdAt: 'asc' }, include: { creditNote: true, items: true } });
  assert.deepEqual(rows.map((r) => r.status), ['PENDING', 'APPROVED', 'PENDING']);
  assert.ok(rows[1].creditNote, 'automatic approval creates the credit note');
  const direct = await require('./services/returnService').authorizeReturn(rows[2]);
  assert.equal(direct.autoApproved, false); assert.match(direct.reason, /5 units is above the limit of 4/);
  const noInvoice = await require('./services/returnService').authorizeReturn({ ...rows[1], invoiceId: null });
  assert.match(noInvoice.reason, /no invoice/);
});

/* -------------------------------------- skips, planned vs actual, warnings */

test('skip with reason, planned vs actual route, unvisited-outlet warnings (no duplicates on re-run)', async () => {
  const today = UAE();
  const [c1, c2, c3, c4, c5] = await Promise.all([1, 2, 3, 4, 5].map(() => customer({ latitude: 25.2, longitude: 55.3 })));
  await db.prisma.beatPlan.create({ data: { name: uniq('Beat'), salesmanId: u.SALESMAN.id, startDate: new Date('2026-01-01T00:00:00Z'), isActive: true,
    items: { create: [c1, c2, c3, c4].map((c, i) => ({ customerId: c.id, dayOfWeek: weekday(today), sequence: i + 1 })) } } });
  // visits: c2 first, then c1 (out of plan order), and c5 which is not planned
  // within the last 3 hours, but never before midnight in the UAE: run just after midnight, "3 hours ago" was yesterday
  const span = Math.min(3 * 3600000, Date.now() - new Date(`${today}T00:00:00+04:00`).getTime());
  const t0 = Date.now() - span;
  for (const [c, off] of [[c2, 0], [c1, span / 3], [c5, span / 2]]) {
    await db.prisma.customerVisit.create({ data: { userId: u.SALESMAN.id, customerId: c.id, checkInTime: new Date(t0 + off), isGeofenceVerified: true } });
  }
  await db.prisma.locationLog.createMany({ data: [[25.2, 55.3], [25.21, 55.3], [25.21, 55.31]].map(([la, lo], i) => ({ userId: u.SALESMAN.id, latitude: la, longitude: lo, timestamp: new Date(t0 + (i * span) / 180) })) });

  const reasons = await call('GET', '/api/visit-skips/reasons', tok.SALESMAN);
  assert.ok(reasons.body.some((r) => r.code === 'SHOP_CLOSED'));
  const skip = (body, who = tok.SALESMAN) => call('POST', '/api/visit-skips', who, body);
  const bad = await Promise.all([
    skip({ customerId: c3.id, reasonCode: 'NOPE' }),
    skip({ customerId: c3.id, reasonCode: 'OTHER' }),
    skip({ customerId: c5.id, reasonCode: 'SHOP_CLOSED' }),
    skip({ customerId: c1.id, reasonCode: 'SHOP_CLOSED' }),
    skip({ customerId: c3.id, reasonCode: 'SHOP_CLOSED', visitDate: '2020-01-01' }),
    skip({ customerId: c3.id, reasonCode: 'SHOP_CLOSED' }, tok.SUPERVISOR),
  ]);
  assert.deepEqual(bad.map((r) => `${r.status}:${r.body?.code || ''}`), ['400:INVALID_REASON', '400:NOTE_REQUIRED', '409:NOT_PLANNED', '409:ALREADY_VISITED', '400:INVALID_DATE', '403:']);
  // offline skip through sync, replayed twice
  const crid = uniq('skip');
  const op = { entity: 'visitSkips', action: 'create', clientRequestId: crid, payload: { clientRequestId: crid, customerId: c3.id, reasonCode: 'SHOP_CLOSED', note: 'shutter down', visitDate: today } };
  const s1 = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [op] });
  const s2 = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [op] });
  assert.equal(s1.status, 200, JSON.stringify(s1.body)); assert.equal(s2.status, 200);
  assert.equal(await db.prisma.visitSkip.count({ where: { salesmanId: u.SALESMAN.id } }), 1);

  const own = await call('GET', `/api/route-compliance?date=${today}&salesmanId=${u.ADMIN.id}`, tok.SALESMAN);
  assert.equal(own.body.salesman.id, u.SALESMAN.id, 'a salesman only sees his own route');
  const rc = await call('GET', `/api/route-compliance?salesmanId=${u.SALESMAN.id}&date=${today}`, tok.SUPERVISOR);
  assert.equal(rc.status, 200, JSON.stringify(rc.body));
  assert.deepEqual(rc.body.stops.map((s) => [s.customerId, s.status, s.actualPosition]), [[c1.id, 'VISITED', 2], [c2.id, 'VISITED', 1], [c3.id, 'SKIPPED', null], [c4.id, 'PENDING', null]]);
  assert.equal(rc.body.stops[2].skipReasonLabel, 'Shop closed'); assert.equal(rc.body.stops[2].skipNote, 'shutter down');
  assert.equal(rc.body.unplanned.length, 1); assert.equal(rc.body.unplanned[0].customerId, c5.id);
  assert.deepEqual({ ...rc.body.summary, firstGpsAt: undefined, lastGpsAt: undefined, distanceKm: undefined }, { planned: 4, visited: 2, skipped: 1, missed: 0, pending: 1, unplannedVisits: 1, coveragePercent: 50, sequencePercent: 50, gpsPoints: 3, firstGpsAt: undefined, lastGpsAt: undefined, distanceKm: undefined });
  assert.ok(rc.body.summary.distanceKm > 2 && rc.body.summary.distanceKm < 2.3, String(rc.body.summary.distanceKm));
  assert.equal((await call('GET', `/api/route-compliance?salesmanId=${u.SALESMAN.id}&date=bad`, tok.SUPERVISOR)).status, 400);

  // before the cut-off hour nothing is raised for today; after it the pending outlet is
  const settings = await call('PUT', '/api/field-warnings/settings', tok.SUPERVISOR, { unvisitedAlertHour: 23, lowStockUnits: 0 });
  assert.equal(settings.status, 200, JSON.stringify(settings.body));
  const early = new Date(`${today}T10:00:00+04:00`);
  await fieldWarnings.runFieldWarnings({ now: early });
  assert.equal(await db.prisma.fieldAlert.count({ where: { type: 'UNVISITED_OUTLET', userId: u.SALESMAN.id } }), 0);
  const late = new Date(`${today}T23:30:00+04:00`);
  await fieldWarnings.runFieldWarnings({ now: late });
  await fieldWarnings.runFieldWarnings({ now: late });
  const alerts = await db.prisma.fieldAlert.findMany({ where: { type: 'UNVISITED_OUTLET', userId: u.SALESMAN.id } });
  assert.deepEqual(alerts.map((a) => a.customerId), [c4.id], 'only the outlet with neither a visit nor a reason, once');
  const listed = await call('GET', '/api/field-alerts?type=UNVISITED_OUTLET', tok.SUPERVISOR);
  assert.equal(listed.body.length, 1);
});

test('target-lag and low-van-stock warnings', async () => {
  const now = new Date(); const today = UAE(now);
  const [y, m] = today.split('-').map(Number);
  const late = new Date(`${today.slice(0, 8)}25T12:00:00+04:00`); // 25th of this month: ~77% of the month passed
  const t = await db.prisma.salesTarget.create({ data: { salesmanId: u.SALESMAN.id, targetPeriodMonth: m, targetPeriodYear: y, salesTargetAmount: 1000000, collectionTargetAmount: 0 } });
  await call('PUT', '/api/field-warnings/settings', tok.SUPERVISOR, { lowStockUnits: 3, targetLagPercent: 15, unvisitedAlertHour: 23 });
  const lowP = await product(5, 2); const okP = await product(5, 50);
  await fieldWarnings.runFieldWarnings({ now: late });
  await fieldWarnings.runFieldWarnings({ now: late });
  const lag = await db.prisma.fieldAlert.findMany({ where: { type: 'TARGET_LAG', userId: u.SALESMAN.id } });
  assert.equal(lag.length, 1, 'once per week'); assert.match(lag[0].detail, /of the month/);
  const low = await db.prisma.fieldAlert.findMany({ where: { type: 'LOW_VAN_STOCK', userId: u.SALESMAN.id } });
  assert.ok(low.some((a) => a.detail.startsWith(`${lowP.name}: 2 unit(s)`)));
  assert.ok(!low.some((a) => a.detail.startsWith(okP.name)));
  assert.equal(low.filter((a) => a.detail.startsWith(lowP.name)).length, 1);
  await db.prisma.salesTarget.delete({ where: { id: t.id } });
  const off = await call('PUT', '/api/field-warnings/settings', tok.SUPERVISOR, { enabled: 'yes' });
  assert.equal(off.status, 400);
  assert.equal((await call('POST', '/api/field-warnings/run', tok.SUPERVISOR)).status, 403);
  assert.equal((await call('POST', '/api/field-warnings/run', tok.ADMIN)).status, 200);
});

/* ------------------------------------------------------------ ERP import */

test('ERP import: dry run writes nothing; create, update, unchanged and per-record errors; customer prices', async () => {
  const cat = await db.prisma.category.create({ data: { name: uniq('Cat') } });
  const ec = uniq('ERPC'); const ep = uniq('ERPP');
  const customers = [
    { erpCode: ec, name: 'ERP Shop', phone: '0501234567', creditLimit: 5000, creditDays: 30, emirate: 'Sharjah' },
    { name: 'No code' },
    { erpCode: uniq('ERPC'), creditLimit: -1, name: 'Bad limit' },
  ];
  const dry = await call('POST', '/api/integrations/import/customers', tok.ACCOUNTANT, { records: customers, dryRun: true });
  assert.equal(dry.status, 200, JSON.stringify(dry.body));
  assert.deepEqual(dry.body.summary, { entity: 'customers', dryRun: true, total: 3, create: 1, update: 0, unchanged: 0, error: 2 });
  assert.equal(await db.prisma.customer.count({ where: { erpCode: ec } }), 0, 'dry run writes nothing');
  const real = await call('POST', '/api/integrations/import/customers', tok.ACCOUNTANT, { records: customers, source: 'test' });
  assert.deepEqual([real.body.summary.create, real.body.summary.error], [1, 2]);
  assert.match(real.body.results[1].error, /erpCode or customerCode is required/);
  assert.match(real.body.results[2].error, /creditLimit/);
  const made = await db.prisma.customer.findFirst({ where: { erpCode: ec } });
  assert.equal(made.customerCode, ec); assert.equal(Number(made.creditLimit), 5000); assert.equal(made.emirate, 'Sharjah');
  const again = await call('POST', '/api/integrations/import/customers', tok.ACCOUNTANT, { records: [customers[0], { erpCode: ec, creditLimit: 7000 }] });
  assert.deepEqual(again.body.results.map((r) => r.action), ['UNCHANGED', 'UPDATE']);
  assert.deepEqual(again.body.results[1].fields, ['creditLimit']);

  const prod = await call('POST', '/api/integrations/import/products', tok.ADMIN, { records: [
    { erpCode: ep, name: 'ERP Water 500ml', price: 1.5, vatClass: 'STANDARD5', categoryName: cat.name },
    { erpCode: uniq('ERPP'), name: 'No price' },
    { erpCode: uniq('ERPP'), name: 'Bad cat', price: 2, categoryName: 'does-not-exist' },
    { erpCode: uniq('ERPP'), name: 'Bad VAT', price: 2, vatClass: 'TEN' },
  ] });
  assert.deepEqual(prod.body.results.map((r) => r.action), ['CREATE', 'ERROR', 'ERROR', 'ERROR'], JSON.stringify(prod.body.results));
  const p = await db.prisma.product.findFirst({ where: { erpCode: ep } });
  assert.equal(p.categoryId, cat.id); assert.equal(Number(p.price), 1.5);

  const prices = await call('POST', '/api/integrations/import/prices', tok.ADMIN, { records: [
    { customerErpCode: ec, productErpCode: ep, price: 1.2, effectiveDate: '2026-12-01' },
    { customerErpCode: ec, productErpCode: ep, price: 1.1, effectiveDate: '2026-12-01' },
    { customerErpCode: 'missing', productErpCode: ep, price: 1 },
    { customerErpCode: ec, productErpCode: ep, price: 0 },
  ] });
  assert.deepEqual(prices.body.results.map((r) => r.action), ['CREATE', 'UPDATE', 'ERROR', 'ERROR'], JSON.stringify(prices.body.results));
  const rows = await db.prisma.customerPricing.findMany({ where: { customerId: made.id, productId: p.id } });
  assert.equal(rows.length, 1); assert.equal(Number(rows[0].specialPrice), 1.1);

  assert.equal((await call('POST', '/api/integrations/import/customers', tok.SUPERVISOR, { records: customers })).status, 403);
  assert.equal((await call('POST', '/api/integrations/import/orders', tok.ADMIN, { records: [{}] })).status, 400);
  assert.equal((await call('POST', '/api/integrations/import/customers', tok.ADMIN, { records: [] })).status, 400);
  assert.equal(await db.prisma.integrationOutboxEvent.count({ where: { aggregateId: made.id } }), 0, 'imports are not echoed back to the ERP');
});
