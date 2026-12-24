/**
 * Competitor coverage (2026-12-24): customer-wise / item-wise targets with real achievement, and recommended orders.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const orderService = require('./services/orderService');
const invoiceService = require('./services/invoiceService');
const targetService = require('./services/targetService');
const { startApi, caller, login } = require('./test-api');

const run = `tr${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; const tok = {}; const u = {}; let territory;

async function product(price) {
  const p = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('Prod'), price } });
  await db.prisma.vanStock.create({ data: { salesmanId: u.SALESMAN.id, productId: p.id, batchKey: 'NO_BATCH', quantity: 10000 } });
  return p;
}
const customer = (name) => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: name || uniq('Cust'), territoryId: territory.id } });
const salesmanUser = () => ({ userId: u.SALESMAN.id, role: 'SALESMAN' });
async function sale(cust, items, at) {
  const order = await orderService.createOrder({ customer_id: cust.id, status: 'CONFIRMED', order_items: items.map(([p, q]) => ({ product_id: p.id, quantity: q, unit_price: Number(p.price) })) }, salesmanUser(), { isOfflineSync: true });
  const inv = await invoiceService.createInvoiceForOrder(order.id);
  if (at) {
    await db.prisma.order.update({ where: { id: order.id }, data: { createdAt: at } });
    await db.prisma.invoice.update({ where: { id: inv.id }, data: { createdAt: at } });
  }
  return { order, inv };
}

test.before(async () => {
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('T') } });
  for (const role of ['ADMIN', 'SUPERVISOR', 'SALESMAN', 'AUDITOR']) {
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const row = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `TR ${role}`, role, ...(role === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    u[role] = { id: row.id, email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(u)) tok[role] = await login(call, u[role].email, u[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('period boundaries follow UAE time (UTC+4)', () => {
  const { start, end } = targetService.periodRange(12, 2026);
  assert.equal(start.toISOString(), '2026-11-30T20:00:00.000Z');
  assert.equal(end.toISOString(), '2026-12-31T20:00:00.000Z');
  assert.throws(() => targetService.periodRange(13, 2026), /Invalid target period/);
});

test('achievement: sales excl. VAT minus approved credit notes, collections, product and customer lines; month edge in UAE time', async () => {
  const A = await product(10); const B = await product(50);
  const shop = await customer('Shop'); const cafe = await customer('Cafe');
  const s1 = await sale(shop, [[A, 10], [B, 2]], new Date('2026-11-30T21:00:00Z')); // 1 Dec 01:00 UAE -> December
  await sale(cafe, [[A, 5]], new Date('2026-12-15T08:00:00Z'));
  await sale(shop, [[A, 99]], new Date('2026-11-30T19:00:00Z')); // 30 Nov 23:00 UAE -> November, not counted
  await db.prisma.creditNote.create({ data: { number: uniq('CN'), date: new Date('2026-12-20T08:00:00Z'), customerId: shop.id, originalInvoiceId: s1.inv.id, placeOfSupplyEmirate: 'DXB', currency: 'AED', totalExVat: 20, totalVat: 1, totalIncVat: 21, status: 'Approved' } });
  await db.prisma.creditNote.create({ data: { number: uniq('CN'), date: new Date('2026-12-21T08:00:00Z'), customerId: shop.id, originalInvoiceId: s1.inv.id, placeOfSupplyEmirate: 'DXB', currency: 'AED', totalExVat: 500, totalVat: 25, totalIncVat: 525, status: 'Pending Approval' } });
  await db.prisma.collection.create({ data: { customerId: shop.id, method: 'CASH', amount: 120, receiptNo: uniq('RC'), collectedAt: new Date('2026-12-10T08:00:00Z'), receivedById: u.SALESMAN.id } });

  const created = await call('POST', '/api/sales-targets', tok.SUPERVISOR, { salesman_id: u.SALESMAN.id, target_period_month: 12, target_period_year: 2026, sales_target_amount: 1000, collection_target_amount: 400 });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const targetId = created.body.id || created.body.target?.id;
  const bad = await Promise.all([
    call('PUT', `/api/sales-targets/${targetId}/lines`, tok.SUPERVISOR, { lines: [{ kind: 'PRODUCT', productId: A.id }] }),
    call('PUT', `/api/sales-targets/${targetId}/lines`, tok.SUPERVISOR, { lines: [{ kind: 'PRODUCT', productId: A.id, targetQuantity: 5 }, { kind: 'PRODUCT', productId: A.id, targetQuantity: 6 }] }),
    call('PUT', `/api/sales-targets/${targetId}/lines`, tok.SUPERVISOR, { lines: [{ kind: 'CUSTOMER', customerId: shop.id, targetQuantity: 5 }] }),
    call('PUT', `/api/sales-targets/${targetId}/lines`, tok.SUPERVISOR, { lines: [{ kind: 'PRODUCT', productId: '00000000-0000-0000-0000-000000000000', targetQuantity: 5 }] }),
    call('PUT', `/api/sales-targets/${targetId}/lines`, tok.SALESMAN, { lines: [] }),
  ]);
  assert.deepEqual(bad.map((r) => `${r.status}:${r.body?.code || ''}`), ['400:INVALID_LINES', '400:DUPLICATE_LINE', '400:INVALID_LINES', '400:PRODUCT_NOT_FOUND', '403:']);

  const r = await call('PUT', `/api/sales-targets/${targetId}/lines`, tok.SUPERVISOR, { lines: [
    { kind: 'PRODUCT', productId: A.id, targetQuantity: 30, targetAmount: 300 },
    { kind: 'CUSTOMER', customerId: shop.id, targetAmount: 400 },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const a = r.body.achievement;
  // December invoices excl. VAT: shop 100 + 100 = 200, cafe 50 -> 250; minus approved CN 20 -> 230 (pending CN ignored, November sale ignored)
  assert.deepEqual([a.actualSales, a.salesAchievementPercentage, a.actualCollections, a.collectionAchievementPercentage], [230, 23, 120, 30]);
  const [pa, ca] = a.lines;
  assert.deepEqual([pa.actualQuantity, pa.actualAmount, pa.quantityAchievementPercentage, pa.amountAchievementPercentage], [15, 150, 50, 50]);
  assert.deepEqual([ca.actualAmount, ca.amountAchievementPercentage], [200, 50]);

  const list = await call('GET', '/api/sales-targets', tok.AUDITOR);
  const row = list.body.find((t) => t.id === targetId);
  assert.deepEqual([row.actual_sales, row.sales_achievement_percentage, row.lines.length], [230, 23, 2]);
  assert.equal((await call('GET', `/api/sales-targets/${targetId}/achievement`, tok.SALESMAN)).status, 403);
});

test('my-target: salesman sees his current-month target; others get null', async () => {
  const now = new Date(Date.now() + 4 * 3600000);
  await db.prisma.salesTarget.create({ data: { salesmanId: u.SALESMAN.id, targetPeriodMonth: now.getUTCMonth() + 1, targetPeriodYear: now.getUTCFullYear(), salesTargetAmount: 5000, collectionTargetAmount: 2000 } }).catch(() => undefined);
  const mine = await call('GET', '/api/mobile/my-target', tok.SALESMAN);
  assert.equal(mine.status, 200);
  assert.equal(mine.body.target.salesmanId, u.SALESMAN.id);
  assert.ok('actualSales' in mine.body.achievement);
  assert.equal((await call('GET', '/api/mobile/my-target', tok.ADMIN)).body, null);
});

test('recommended order: usual products (>=30% of the last orders), average quantity; free goods, cancelled and old orders ignored', async () => {
  const A = await product(5); const B = await product(6); const C = await product(7); const OLD = await product(8);
  const cust = await customer();
  const recent = (d) => new Date(Date.now() - d * 86400000);
  await sale(cust, [[A, 10], [C, 3]], recent(30));
  await sale(cust, [[A, 12], [B, 1]], recent(20));
  await sale(cust, [[A, 10], [C, 4]], recent(10));
  await sale(cust, [[A, 8]], recent(5));
  await sale(cust, [[OLD, 50]], recent(400));
  const cancelled = await sale(cust, [[B, 99]], recent(2));
  await db.prisma.order.update({ where: { id: cancelled.order.id }, data: { status: 'CANCELLED' } });
  await db.prisma.orderItem.create({ data: { orderId: cancelled.order.id, productId: OLD.id, quantity: 1, unitPrice: 0, totalPrice: 0, isFreeGood: true } }).catch(() => undefined);

  const rec = (await targetService.recommendedOrders([cust.id]))[cust.id];
  assert.deepEqual(rec.map((r) => [r.productId, r.quantity, r.frequency]), [[A.id, 10, 1], [C.id, 4, 0.5]]);
  const kit = await call('GET', '/api/mobile/field-kit', tok.SALESMAN);
  assert.deepEqual(kit.body.recommendations[cust.id].map((r) => r.productId), [A.id, C.id]);
});
