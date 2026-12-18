/**
 * Server-side promotions (takeover 2026-12-18): the server applies the promotion rules the mobile engine used offline to field
 * orders; office orders keep manual discounts. Run through scripts/run-tests.js (isolated scratch database, real API process).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const orderService = require('./services/orderService');
const invoiceService = require('./services/invoiceService');
const engine = require('./services/promotionEngine');
const { startApi, caller, login } = require('./test-api');

const run = `promo${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
const DAY = 86400000;
let srv; let call; let territory; const ctx = {}; const tok = {};
const n = (v) => Math.round(Number(v) * 100) / 100;
const capture = async (fn) => { try { return { value: await fn() }; } catch (e) { return { e }; } };

async function product(price = 10, { van = 1000, categoryId } = {}) {
  const p = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('Promo product'), price, ...(categoryId ? { categoryId } : {}) } });
  if (van) await db.prisma.vanStock.create({ data: { salesmanId: ctx.SALESMAN.userId, productId: p.id, batchKey: 'NO_BATCH', quantity: van } });
  return p;
}
const customer = () => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('Promo customer'), territoryId: territory.id } });
const promo = (data) => db.prisma.promotion.create({ data: { name: uniq('PROMO'), type: 'PERCENTAGE', value: 0, scope: 'all_products', startDate: new Date(Date.now() - DAY), endDate: new Date(Date.now() + DAY), isActive: true, ...data } });
const sale = (c, lines, role = 'SALESMAN') => capture(() => orderService.createOrder({
  customer_id: c.id, status: 'CONFIRMED', total_amount: 0, order_items: lines.map(([p, qty, price]) => ({ product_id: p.id, quantity: qty, unit_price: price ?? Number(p.price) }))
}, ctx[role], role === 'SALESMAN' ? { isOfflineSync: true } : {}));
const items = (orderId) => db.prisma.orderItem.findMany({ where: { orderId }, orderBy: [{ isFreeGood: 'asc' }, { totalPrice: 'desc' }] });
const vanQty = async (p) => (await db.prisma.vanStock.findMany({ where: { salesmanId: ctx.SALESMAN.userId, productId: p.id } })).reduce((a, r) => a + r.quantity, 0);

test.before(async () => {
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('TER') } });
  for (const role of ['ADMIN', 'SALESMAN']) {
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `Promo ${role}`, role, ...(role === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    ctx[role] = { userId: u.id, role }; tok[role] = { email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(tok)) tok[role] = await login(call, tok[role].email, tok[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('engine: legacy web rows are normalised (percentage_discount/value, fixed_amount_discount/value, minOrderValue)', () => {
  const a = engine.normalize({ id: 'a', name: 'a', type: 'percentage_discount', value: '7.5', minOrderValue: '50' });
  const b = engine.normalize({ id: 'b', name: 'b', type: 'fixed_amount_discount', value: 20 });
  const c = engine.normalize({ id: 'c', name: 'c', type: 'mystery' });
  assert.deepEqual([a.type, a.discountPercent, a.minAmount, b.type, b.discountAmount, c], ['PERCENTAGE', 7.5, 50, 'FIXED', 20, null]);
});

test('percentage promotion on a product: salesman order 10 x 10.00 is stored at 90.00 and invoiced 90.00 + 4.50 VAT; promotion recorded', async () => {
  const p = await product(10); const c = await customer();
  const pr = await promo({ productIds: [p.id], discountPercent: 10 });
  const { value: order, e } = await sale(c, [[p, 10]]);
  assert.equal(e, undefined, e && e.message);
  const it = await items(order.id);
  const inv = await invoiceService.createInvoiceForOrder(order.id);
  const stored = await db.prisma.order.findUnique({ where: { id: order.id } });
  assert.deepEqual({ lines: it.map((i) => `${n(i.unitPrice)}x${i.quantity}=${n(i.totalPrice)}`).join(), invoice: [n(inv.subtotal), n(inv.taxTotal), n(inv.grandTotal)].join('/'), applied: stored.appliedPromotions.map((a) => `${a.id === pr.id}:${a.discount}`).join() },
    { lines: '10x10=90', invoice: '90/4.5/94.5', applied: 'true:10' });
});

test('special price first, then promotion: 10 x 8.50 with 10% off -> 76.50', async () => {
  const p = await product(10); const c = await customer();
  await db.prisma.customerPricing.create({ data: { customerId: c.id, productId: p.id, specialPrice: 8.5, effectiveDate: new Date(Date.now() - DAY), isActive: true } });
  await promo({ productIds: [p.id], discountPercent: 10 });
  const { value: order, e } = await sale(c, [[p, 10, 8.5]]);
  assert.equal(e, undefined, e && e.message);
  assert.deepEqual((await items(order.id)).map((i) => n(i.totalPrice)), [76.5]);
});

test('fixed promotion is split pro rata over the matching lines; category scope; threshold not met -> nothing', async () => {
  const cat = await db.prisma.category.create({ data: { name: uniq('CAT') } });
  const a = await product(6, { categoryId: cat.id }); const b = await product(4, { categoryId: cat.id }); const other = await product(5);
  const c = await customer();
  await promo({ type: 'FIXED', categoryIds: [cat.id], discountAmount: 15, minAmount: 100 });
  const big = await sale(c, [[a, 10], [b, 10], [other, 2]]); // matching gross 100 -> 15 off: a 9.00, b 6.00
  const small = await sale(c, [[a, 5], [b, 5]]); // matching gross 50 < 100 -> no discount
  assert.deepEqual({ big: (await items(big.value.id)).map((i) => n(i.totalPrice)).join(), small: (await items(small.value.id)).map((i) => n(i.totalPrice)).join() },
    { big: '51,34,10', small: '30,20' });
});

test('buy 5 get 1 free: 12 bought -> 2 free units on a zero-priced free-goods line; van stock reduced by 14', async () => {
  const p = await product(10, { van: 100 }); const c = await customer();
  const pr = await promo({ type: 'BOGO', productIds: [p.id], minQty: 5, freeQuantity: 1 });
  const before = await vanQty(p);
  const { value: order, e } = await sale(c, [[p, 12]]);
  assert.equal(e, undefined, e && e.message);
  const it = await items(order.id);
  const inv = await invoiceService.createInvoiceForOrder(order.id);
  assert.deepEqual({ lines: it.map((i) => `${i.quantity}@${n(i.unitPrice)}=${n(i.totalPrice)}${i.isFreeGood ? `/free:${i.promotionId === pr.id}` : ''}`).join(), van: before - (await vanQty(p)), invoice: n(inv.grandTotal) },
    { lines: '12@10=120,2@0=0/free:true', van: 14, invoice: 126 });
});

test('free goods beyond the van stock: the offline sale is refused with STOCK_CONFLICT (nothing posted)', async () => {
  const p = await product(10, { van: 12 }); const c = await customer();
  await promo({ type: 'BOGO', productIds: [p.id], minQty: 5, freeQuantity: 1 });
  const r = await sale(c, [[p, 12]]);
  assert.deepEqual([r.e && r.e.code, await vanQty(p), await db.prisma.order.count({ where: { customerId: c.id } })], ['STOCK_CONFLICT', 12, 0]);
});

test('scope and validity: another customer\'s promotion, an inactive one and an expired one do not apply; office orders get no automatic promotion', async () => {
  const p = await product(10); const c = await customer(); const other = await customer();
  await promo({ productIds: [p.id], customerIds: [other.id], discountPercent: 50 });
  await promo({ productIds: [p.id], discountPercent: 40, isActive: false });
  await promo({ productIds: [p.id], discountPercent: 30, endDate: new Date(Date.now() - 3600000) });
  const mine = await sale(c, [[p, 2]]);
  await promo({ productIds: [p.id], discountPercent: 20 });
  const office = await capture(() => orderService.createOrder({ customer_id: c.id, status: 'PENDING', total_amount: 20, order_items: [{ product_id: p.id, quantity: 2, unit_price: 10 }] }, ctx.ADMIN));
  const theirs = await sale(other, [[p, 2]]); // 50% (their own) + 20% (everyone) -> 10 + 4 = 14 off 20
  assert.deepEqual({ mine: (await items(mine.value.id)).map((i) => n(i.totalPrice)).join(), office: (await items(office.value.id)).map((i) => n(i.totalPrice)).join(), theirs: (await items(theirs.value.id)).map((i) => n(i.totalPrice)).join() },
    { mine: '20', office: '20', theirs: '6' });
});

test('POST /api/promotions/calculate returns what the server stores; sync push applies the same promotion', async () => {
  const p = await product(25); const c = await customer();
  await promo({ productIds: [p.id], discountPercent: 12 });
  const calc = await call('POST', '/api/promotions/calculate', tok.SALESMAN, { customerId: c.id, cartItems: [{ productId: p.id, quantity: 4, price: 25 }] });
  const id = uniq('push');
  const push = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [{ entity: 'orders', action: 'create', clientRequestId: id, payload: { customer_id: c.id, status: 'CONFIRMED', clientRequestId: id, total_amount: 100, order_items: [{ product_id: p.id, quantity: 4, unit_price: 25, discount: 0 }] } }] });
  const orderId = push.body.results[0].resource && push.body.results[0].resource.id;
  assert.deepEqual({ calc: `${calc.status}/${calc.body.totalDiscount}/${calc.body.lineDiscounts[p.id]}`, push: push.body.results[0].status, stored: orderId ? (await items(orderId)).map((i) => n(i.totalPrice)).join() : null },
    { calc: '200/12/12', push: 'synced', stored: '88' });
});

test('promotion admin API: rule fields validated; valid BOGO created and shipped to devices with canonical fields', async () => {
  const p = await product(10);
  const base = { name: uniq('API'), startDate: '2026-12-01', endDate: '2027-12-31', scope: 'specific_products' };
  const noMin = await call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'BOGO', productIds: [p.id] });
  const pct = await call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'PERCENTAGE', value: 10, discountPercent: 150 });
  const badRef = await call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'PERCENTAGE', value: 10, productIds: ['00000000-0000-4000-8000-000000000000'] });
  const ok = await call('POST', '/api/promotions', tok.ADMIN, { ...base, type: 'BOGO', productIds: [p.id], minQty: 6, freeQuantity: 1, priority: 5 });
  const mob = await call('GET', '/api/mobile/promotions', tok.SALESMAN);
  const shipped = (mob.body.data || []).find((x) => x.id === ok.body.id);
  assert.deepEqual({ noMin: `${noMin.status}/${noMin.body.code}`, pct: pct.status, badRef: badRef.status, ok: ok.status, shipped: shipped && `${shipped.type}/${shipped.minQty}/${shipped.freeQuantity}/${shipped.priority}/${shipped.productIds[0] === p.id}` },
    { noMin: '400/INVALID_PROMOTION', pct: 400, badRef: 400, ok: 201, shipped: 'BOGO/6/1/5/true' });
});
