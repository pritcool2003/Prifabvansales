/**
 * VS-PRICING-1 (design revision 3, §20.5): server-side order price, discount and product-identity rules on all four order pathways.
 * Covers T01-T25, T30-T49 and T53-T56 (the pricing-route scenarios T26-T29 and T50-T52 are in vs-pricing-1-pricing-routes.test.js).
 *
 * - Exact boundaries are tested with an injected server instant `t` against the production check and constant:
 *   syncConflictService.assertOrderCanSync(payload, user, { t }) and syncConflictService.PRICE_EXPIRY_GRACE_MS.
 *   Boundaries are written as literals from the design (48 h = 172 800 000 ms); the constant is checked against the literal, never used to compute t.
 * - Integration tests go through orderService.createOrder (server clock) with margins of at least one hour.
 * - Pathways: 1 = POST /api/orders and 2 = POST /api/sync/push (real API process, port 0), 3 = back-order follow-up, 4 = stock-conflict approval.
 * - "Each role" means the roles that can create orders directly (ADMIN, ACCOUNTANT, SALESMAN); SUPERVISOR reaches createOrder only through pathway 3 (T39).
 * - Every multi-case test collects all outcomes first and compares them in one assertion, so a failure shows every case.
 * Run only through scripts/run-tests.js (isolated per-file scratch database).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('./database');
const orderService = require('./services/orderService');
const sc = require('./services/syncConflictService');
const backorders = require('./services/backorderService');
const conflicts = require('./services/stockConflictService');
const invoiceService = require('./services/invoiceService');
const returnService = require('./services/returnService');
const { startApi, caller, login } = require('./test-api');

const run = `vsp${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const H = 3600000;
const DAY = 24 * H;
const EFF = Date.parse('2026-12-01T00:00:00.000Z'); // unit tests: rule effective date
const E = Date.parse('2026-12-31T00:00:00.000Z'); // unit tests: recorded expiry
const REASON = 'Van count was short at the depot';
const PRICE_CHANGED_KEYS = 'currentPrice,productId,productName,submittedPrice';

let srv; let call; let territory;
const ctx = {}; const tok = {};

/* ---------- outcomes ---------- */
const codeOf = (e) => {
  if (!e) return 'accepted';
  if (!e.code) return `ERROR:${String(e.message).split('\n').filter(Boolean).pop()}`.slice(0, 160);
  return `${e.code}/${e.statusCode}${e.code === 'PRICE_CHANGED' ? `@${e.details && e.details.currentPrice}` : ''}`;
};
const capture = async (fn) => { try { return { e: null, value: await fn() }; } catch (e) { return { e, value: null }; } };
const outcome = async (fn) => codeOf((await capture(fn)).e);
const httpOf = (r) => (r.status === 200 || r.status === 201 ? 'accepted'
  : `${r.body && r.body.code}/${r.status}${r.body && r.body.code === 'PRICE_CHANGED' ? `@${r.body.details && r.body.details.currentPrice}` : ''}`);
const pushOf = (r) => {
  const x = r.body && Array.isArray(r.body.results) ? r.body.results[0] : null;
  if (!x) return `HTTP${r.status}`;
  return x.status === 'synced' ? 'accepted' : `${x.code}/${x.statusCode}${x.code === 'PRICE_CHANGED' ? `@${x.details && x.details.currentPrice}` : ''}`;
};

/* ---------- data ---------- */
async function mkProduct(base = 10, van = 1000) {
  const p = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('VSP product'), price: base, stockQuantity: 1000 } });
  if (van) await db.prisma.vanStock.create({ data: { salesmanId: ctx.SALESMAN.userId, productId: p.id, batchKey: 'NO_BATCH', quantity: van } });
  return p;
}
const mkCustomer = () => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('VSP customer'), territoryId: territory.id } });
async function fixture({ base = 10, van = 1000 } = {}) { return { c: await mkCustomer(), p: await mkProduct(base, van) }; }
const rule = (fx, price, eff, exp = null, extra = {}) => db.prisma.customerPricing.create({
  data: { customerId: fx.c.id, productId: fx.p.id, specialPrice: price, effectiveDate: new Date(eff), expiryDate: exp === null ? null : new Date(exp), isActive: true, ...extra }
});
const valid = (fx, price = 8.5, extra = {}) => rule(fx, price, Date.now() - 10 * DAY, Date.now() + 10 * DAY, extra);
const expiredAgo = (fx, ms, price = 8.5) => rule(fx, price, Date.now() - 20 * DAY, Date.now() - ms);
const ordersOf = (fx) => db.prisma.order.count({ where: { customerId: fx.c.id } });
const itemsOf = (orderId) => db.prisma.orderItem.findMany({ where: { orderId }, orderBy: { id: 'asc' } });
const money = (v) => (v === null || v === undefined ? null : Number(v));

/* ---------- pathways ---------- */
// Unit: the production price check with an injected server instant t.
const check = (fx, price, t, { role = 'SALESMAN', line = {}, extra = {} } = {}) => outcome(() => sc.assertOrderCanSync(
  { customer_id: fx.c.id, total_amount: 0, order_items: [{ product_id: fx.p.id, quantity: 1, unit_price: price, ...line }], ...extra }, ctx[role], { t: new Date(t) }
));
// Integration: createOrder on the server clock (SALESMAN as on the sync path, office roles as office orders).
const orderBody = (fx, price, { qty = 1, line = {}, extra = {}, p = fx.p } = {}) => ({
  customer_id: fx.c.id, status: 'PENDING', total_amount: Math.round(qty * price * 100) / 100,
  order_items: [{ product_id: p.id, quantity: qty, unit_price: price, ...line }], ...extra
});
const place = async (role, fx, price, opts = {}) => {
  const { e, value } = await capture(() => orderService.createOrder(orderBody(fx, price, opts), ctx[role], role === 'SALESMAN' ? { isOfflineSync: true } : {}));
  return { out: codeOf(e), order: value, error: e };
};
const placed = async (role, fx, price, opts) => (await place(role, fx, price, opts)).out;
// Pathway 1 and 2 over HTTP.
const p1 = (who, body) => call('POST', '/api/orders', tok[who], body);
const p2 = (who, payload) => call('POST', '/api/sync/push', tok[who], { operations: [{ entity: 'orders', action: 'create', clientRequestId: payload.clientRequestId, payload }] });
const storedFor = (clientRequestId) => db.prisma.order.count({ where: { clientRequestId } });
// Pathway 3: a parent order with one OPEN back-order line at `unitPrice`.
async function parentWithBackorder(fx, unitPrice, qty = 2) {
  const parent = await db.prisma.order.create({ data: { orderNumber: uniq('SOP'), customerId: fx.c.id, status: 'CONFIRMED', orderType: 'OFFICE', totalAmount: unitPrice * qty } });
  await db.prisma.orderBackorder.create({ data: { orderId: parent.id, productId: fx.p.id, qtyOrdered: qty, qtyDelivered: 0, qtyOutstanding: qty, unitPrice, status: 'OPEN' } });
  return parent;
}
async function followUp(role, parent) {
  const { e, value } = await capture(() => backorders.createFollowUpOrder(parent.id, ctx[role]));
  const lines = await db.prisma.orderBackorder.findMany({ where: { orderId: parent.id } });
  const items = value ? await itemsOf(value.childOrder.id) : [];
  return [codeOf(e), lines.map((l) => l.status).join(), items.map((i) => money(i.unitPrice)).join()];
}
// Pathway 4: a parked stock conflict carrying the original payload (as POST /api/sync/push parks it), approved by a supervisor.
async function park(fx, lines) {
  const clientRequestId = uniq('sc');
  const payload = {
    customer_id: fx.c.id, salesman_id: ctx.SALESMAN.userId, status: 'CONFIRMED', clientRequestId,
    total_amount: lines.reduce((s, l) => s + (l.qty || 2) * l.price, 0),
    order_items: lines.map((l) => ({ product_id: l.p.id, quantity: l.qty || 2, unit_price: l.price, ...(l.line || {}) }))
  };
  return conflicts.record({ clientRequestId, salesmanId: ctx.SALESMAN.userId, payload, error: { details: { productId: lines[0].p.id, available: 1, requested: 2 } } });
}
const approve = (parked) => capture(() => conflicts.approveOverride(parked.id, REASON, ctx.SUPERVISOR));
const refusedAudit = (parked) => db.prisma.auditLog.findFirst({ where: { entity: 'StockConflict', entityId: parked.id, action: 'STOCK_OVERRIDE_PRICE_REFUSED' } });

test.before(async () => {
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('TER') } });
  for (const role of ['ADMIN', 'ACCOUNTANT', 'SALESMAN', 'SUPERVISOR']) {
    const email = `${uniq(role.toLowerCase())}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `VSP ${role}`, role, ...(role === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    ctx[role] = { userId: u.id, role };
    ctx[`${role}_login`] = { email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of ['ADMIN', 'SALESMAN', 'SUPERVISOR']) tok[role] = await login(call, ctx[`${role}_login`].email, ctx[`${role}_login`].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

/* ================= normal pricing ================= */

test('T01 normal: no rule, base price, each role: accepted; totalPrice = qty x base', async () => {
  const got = {}; const want = {};
  for (const role of ['ADMIN', 'ACCOUNTANT', 'SALESMAN']) {
    const fx = await fixture();
    const { out, order } = await place(role, fx, 10, { qty: 3 });
    const items = order ? await itemsOf(order.id) : [];
    got[role] = [out, items.map((i) => `${money(i.unitPrice)}x${i.quantity}=${money(i.totalPrice)}`).join()];
    want[role] = ['accepted', '10x3=30'];
  }
  assert.deepEqual(got, want);
});

test('T02 normal: applicable rule, special price, each role: accepted at the special price', async () => {
  const got = {}; const want = {};
  for (const role of ['ADMIN', 'ACCOUNTANT', 'SALESMAN']) {
    const fx = await fixture(); await valid(fx);
    const { out, order } = await place(role, fx, 8.5, { qty: 2 });
    const items = order ? await itemsOf(order.id) : [];
    got[role] = [out, items.map((i) => `${money(i.unitPrice)}x${i.quantity}=${money(i.totalPrice)}`).join()];
    want[role] = ['accepted', '8.5x2=17'];
  }
  assert.deepEqual(got, want);
});

test('T03 normal: applicable rule, base price, each role: PRICE_CHANGED with currentPrice = special; detail keys unchanged; nothing stored', async () => {
  const got = {}; const want = {};
  for (const role of ['ADMIN', 'ACCOUNTANT', 'SALESMAN']) {
    const fx = await fixture(); await valid(fx);
    const { out, error } = await place(role, fx, 10);
    got[role] = [out, error && error.details ? Object.keys(error.details).sort().join() : null, error && error.details ? error.details.submittedPrice : null,
      Boolean(error && error.details && error.details.productId === fx.p.id), await ordersOf(fx)];
    want[role] = ['PRICE_CHANGED/409@8.5', PRICE_CHANGED_KEYS, 10, true, 0];
  }
  assert.deepEqual(got, want);
});

test('T04 normal: arbitrary price, another customer\'s rule price, another product\'s rule price: PRICE_CHANGED (currentPrice = base)', async () => {
  const fx = await fixture();
  const other = await mkCustomer(); const otherP = await mkProduct(10);
  await rule({ c: other, p: fx.p }, 8.5, Date.now() - 10 * DAY, Date.now() + 10 * DAY);
  await rule({ c: fx.c, p: otherP }, 8.25, Date.now() - 10 * DAY, Date.now() + 10 * DAY);
  const got = { arbitrary: await placed('SALESMAN', fx, 7.77), otherCustomersRule: await placed('SALESMAN', fx, 8.5), otherProductsRule: await placed('SALESMAN', fx, 8.25) };
  assert.deepEqual(got, { arbitrary: 'PRICE_CHANGED/409@10', otherCustomersRule: 'PRICE_CHANGED/409@10', otherProductsRule: 'PRICE_CHANGED/409@10' });
});

test('T05 normal (injected t): rule effective 1 ms after t: special refused, base accepted', async () => {
  const t = Date.parse('2026-12-15T12:00:00.000Z');
  const fx = await fixture(); await rule(fx, 8.5, t + 1, null);
  assert.deepEqual({ special: await check(fx, 8.5, t), base: await check(fx, 10, t) }, { special: 'PRICE_CHANGED/409@10', base: 'accepted' });
});

test('T06 normal: a rule with price 0 is ignored (base accepted, 0 refused)', async () => {
  const fx = await fixture(); await valid(fx, 0);
  assert.deepEqual({ base: await placed('SALESMAN', fx, 10), zero: await placed('SALESMAN', fx, 0) }, { base: 'accepted', zero: 'PRICE_CHANGED/409@10' });
});

test('T07 normal: a rule with no expiry is applicable (special accepted, base refused)', async () => {
  const fx = await fixture(); await rule(fx, 8.5, Date.now() - DAY, null);
  assert.deepEqual({ special: await placed('SALESMAN', fx, 8.5), base: await placed('SALESMAN', fx, 10) }, { special: 'accepted', base: 'PRICE_CHANGED/409@8.5' });
});

/* ================= D-4 product identity (pathways 1 and 2) ================= */

test('T08 D-4: product_id differs from productId, or the reference is missing, on pathways 1 and 2: INVALID_ORDER_LINE; nothing stored', async () => {
  const fx = await fixture(); const q = await mkProduct(20);
  const line = (extra) => ({ quantity: 1, unit_price: 10, ...extra });
  const cases = {
    p1Mismatch: ['ADMIN', 1, line({ product_id: fx.p.id, productId: q.id })],
    p2Mismatch: ['SALESMAN', 2, line({ product_id: fx.p.id, productId: q.id })],
    p2Missing: ['SALESMAN', 2, line({})],
    p2EmptyString: ['SALESMAN', 2, line({ product_id: '' })]
  };
  const got = {}; const want = {};
  for (const [name, [who, pathway, item]] of Object.entries(cases)) {
    const clientRequestId = uniq(name);
    const body = { customer_id: fx.c.id, status: 'PENDING', clientRequestId, total_amount: 10, order_items: [item] };
    const r = pathway === 1 ? await p1(who, body) : await p2(who, body);
    got[name] = `${pathway === 1 ? httpOf(r) : pushOf(r)}|stored=${await storedFor(clientRequestId)}`;
    want[name] = 'INVALID_ORDER_LINE/400|stored=0';
  }
  // Pathway 1 only: the existing request schema already refuses a missing product_id (400 "Validation Error") before the price check (§12.2).
  const missingId = uniq('p1Missing');
  const r = await p1('ADMIN', { customer_id: fx.c.id, status: 'PENDING', clientRequestId: missingId, order_items: [line({ productId: fx.p.id })] });
  got.p1MissingProductId = `${r.status}|stored=${await storedFor(missingId)}`;
  want.p1MissingProductId = '400|stored=0';
  assert.deepEqual(got, want);
});

test('T09 D-4: soft-deleted or unknown product on pathways 1 and 2: PRODUCT_NOT_FOUND; nothing stored', async () => {
  const fx = await fixture(); const gone = await mkProduct(10);
  await db.prisma.product.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
  const unknown = crypto.randomUUID();
  const cases = { p1SoftDeleted: ['ADMIN', 1, gone.id], p1Unknown: ['ADMIN', 1, unknown], p2SoftDeleted: ['SALESMAN', 2, gone.id], p2Unknown: ['SALESMAN', 2, unknown] };
  const got = {}; const want = {};
  for (const [name, [who, pathway, productId]] of Object.entries(cases)) {
    const clientRequestId = uniq(name);
    const body = { customer_id: fx.c.id, status: 'PENDING', clientRequestId, total_amount: 10, order_items: [{ product_id: productId, quantity: 1, unit_price: 10 }] };
    const r = pathway === 1 ? await p1(who, body) : await p2(who, body);
    got[name] = `${pathway === 1 ? httpOf(r) : pushOf(r)}|stored=${await storedFor(clientRequestId)}`;
    want[name] = 'PRODUCT_NOT_FOUND/404|stored=0';
  }
  assert.deepEqual(got, want);
});

/* ================= PD-3 Option G: expiry and grace (injected t) ================= */

test('T10 expiry (injected t): t = E is valid: special accepted, base refused', async () => {
  const fx = await fixture(); await rule(fx, 8.5, EFF, E);
  assert.deepEqual({ special: await check(fx, 8.5, E), base: await check(fx, 10, E) }, { special: 'accepted', base: 'PRICE_CHANGED/409@8.5' });
});

test('T11 grace (injected t): t = E + 1 ms: special and base accepted', async () => {
  const fx = await fixture(); await rule(fx, 8.5, EFF, E);
  assert.deepEqual({ special: await check(fx, 8.5, E + 1), base: await check(fx, 10, E + 1) }, { special: 'accepted', base: 'accepted' });
});

test('T12 grace (injected t): t = E + 172 800 000 ms: special accepted (equality); production constant = 172 800 000', async () => {
  const fx = await fixture(); await rule(fx, 8.5, EFF, E);
  assert.deepEqual({ special: await check(fx, 8.5, E + 172800000) }, { special: 'accepted' });
  assert.equal(sc.PRICE_EXPIRY_GRACE_MS, 172800000);
});

test('T13 grace (injected t): t = E + 172 800 001 ms: special PRICE_CHANGED, base accepted; production constant = 172 800 000', async () => {
  const fx = await fixture(); await rule(fx, 8.5, EFF, E);
  assert.deepEqual({ special: await check(fx, 8.5, E + 172800001), base: await check(fx, 10, E + 172800001) }, { special: 'PRICE_CHANGED/409@10', base: 'accepted' });
  assert.equal(sc.PRICE_EXPIRY_GRACE_MS, 172800000);
});

test('T14 grace via createOrder on the server clock: E = now - 47 h stored at special; E = now - 49 h PRICE_CHANGED; client time fields ignored', async () => {
  const misleading = new Date(Date.now() - 50 * H).toISOString(); // inside both rules' validity: a server using it would wrongly accept
  const clientTime = { deviceTimestamp: misleading, device_timestamp: misleading, order_date: misleading, orderDate: misleading, saleTime: misleading, createdAt: misleading, timestamp: misleading };
  const fx47 = await fixture(); await expiredAgo(fx47, 47 * H);
  const fx49 = await fixture(); await expiredAgo(fx49, 49 * H);
  const a = await place('SALESMAN', fx47, 8.5, { qty: 2, extra: clientTime });
  const b = await place('SALESMAN', fx49, 8.5, { qty: 2, extra: clientTime });
  const items = a.order ? await itemsOf(a.order.id) : [];
  assert.deepEqual({ h47: [a.out, items.map((i) => money(i.unitPrice)).join()], h49: [b.out, await ordersOf(fx49)] },
    { h47: ['accepted', '8.5'], h49: ['PRICE_CHANGED/409@10', 0] });
});

test('T15 no start grace (injected t): rule effective 1 ms before t, base sent: PRICE_CHANGED', async () => {
  const t = Date.parse('2026-12-15T12:00:00.000Z');
  const fx = await fixture(); await rule(fx, 8.5, t - 1, null);
  assert.deepEqual({ base: await check(fx, 10, t) }, { base: 'PRICE_CHANGED/409@8.5' });
});

/* ================= rule edits ================= */

test('T16 edits: expired 1 h (grace), then deactivated, then deleted: refused once deactivated and once deleted', async () => {
  const fx = await fixture(); const r = await expiredAgo(fx, H);
  const got = { inGrace: await placed('SALESMAN', fx, 8.5) };
  await db.prisma.customerPricing.update({ where: { id: r.id }, data: { isActive: false } });
  got.deactivated = await placed('SALESMAN', fx, 8.5);
  await db.prisma.customerPricing.delete({ where: { id: r.id } });
  got.deleted = await placed('SALESMAN', fx, 8.5);
  assert.deepEqual(got, { inGrace: 'accepted', deactivated: 'PRICE_CHANGED/409@10', deleted: 'PRICE_CHANGED/409@10' });
});

test('T17 edits: expired 1 h, price edited to 9.00: 8.50 refused, 9.00 accepted (R5)', async () => {
  const fx = await fixture(); const r = await expiredAgo(fx, H);
  await db.prisma.customerPricing.update({ where: { id: r.id }, data: { specialPrice: 9 } });
  assert.deepEqual({ old: await placed('SALESMAN', fx, 8.5), edited: await placed('SALESMAN', fx, 9) }, { old: 'PRICE_CHANGED/409@10', edited: 'accepted' });
});

test('T18 edits: valid rule edited to 9.00: 8.50 refused at once (9.00 accepted)', async () => {
  const fx = await fixture(); const r = await valid(fx);
  await db.prisma.customerPricing.update({ where: { id: r.id }, data: { specialPrice: 9 } });
  assert.deepEqual({ old: await placed('SALESMAN', fx, 8.5), edited: await placed('SALESMAN', fx, 9) }, { old: 'PRICE_CHANGED/409@9', edited: 'accepted' });
});

test('T19 edits: expiry back-dated 1 h: grace; back-dated 49 h: refused', async () => {
  const fx = await fixture(); const r = await valid(fx);
  await db.prisma.customerPricing.update({ where: { id: r.id }, data: { expiryDate: new Date(Date.now() - H) } });
  const got = { backdated1h: await placed('SALESMAN', fx, 8.5) };
  await db.prisma.customerPricing.update({ where: { id: r.id }, data: { expiryDate: new Date(Date.now() - 49 * H) } });
  got.backdated49h = await placed('SALESMAN', fx, 8.5);
  assert.deepEqual(got, { backdated1h: 'accepted', backdated49h: 'PRICE_CHANGED/409@10' });
});

test('T20 edits (injected t): effectiveDate > expiryDate: never applicable and never in grace', async () => {
  const fx = await fixture(); await rule(fx, 8.5, Date.parse('2026-12-20T00:00:00.000Z'), Date.parse('2026-12-10T00:00:00.000Z'));
  const got = {}; const want = {};
  for (const at of ['2026-12-10T00:00:00.000Z', '2026-12-11T00:00:00.000Z', '2026-12-15T00:00:00.000Z', '2026-12-21T00:00:00.000Z']) {
    got[at] = { special: await check(fx, 8.5, Date.parse(at)), base: await check(fx, 10, Date.parse(at)) };
    want[at] = { special: 'PRICE_CHANGED/409@10', base: 'accepted' };
  }
  assert.deepEqual(got, want);
});

test('T21 edits: an inactive rule re-activated within validity becomes applicable', async () => {
  const fx = await fixture(); const r = await valid(fx, 8.5, { isActive: false });
  const got = { inactive: { special: await placed('SALESMAN', fx, 8.5), base: await placed('SALESMAN', fx, 10) } };
  await db.prisma.customerPricing.update({ where: { id: r.id }, data: { isActive: true } });
  got.reactivated = { special: await placed('SALESMAN', fx, 8.5), base: await placed('SALESMAN', fx, 10) };
  assert.deepEqual(got, { inactive: { special: 'PRICE_CHANGED/409@10', base: 'accepted' }, reactivated: { special: 'accepted', base: 'PRICE_CHANGED/409@8.5' } });
});

/* ================= overlaps and D-1b at order time ================= */

test('T22 overlap: two applicable rules with the same price: that price accepted', async () => {
  const fx = await fixture(); await valid(fx); await valid(fx);
  assert.deepEqual({ special: await placed('SALESMAN', fx, 8.5), base: await placed('SALESMAN', fx, 10) }, { special: 'accepted', base: 'PRICE_CHANGED/409@8.5' });
});

test('T23 overlap: two applicable rules with different prices: PRICE_RULE_CONFLICT whatever is sent', async () => {
  const fx = await fixture(); await valid(fx, 8.5); await valid(fx, 8);
  const got = { a: await placed('SALESMAN', fx, 8.5), b: await placed('SALESMAN', fx, 8), base: await placed('SALESMAN', fx, 10) };
  assert.deepEqual(got, { a: 'PRICE_RULE_CONFLICT/409', b: 'PRICE_RULE_CONFLICT/409', base: 'PRICE_RULE_CONFLICT/409' });
});

test('T24 overlap: two grace rules with different prices, none applicable: base accepted; either special PRICE_RULE_CONFLICT', async () => {
  const fx = await fixture(); await expiredAgo(fx, H, 8.5); await expiredAgo(fx, 2 * H, 8);
  const got = { base: await placed('SALESMAN', fx, 10), a: await placed('SALESMAN', fx, 8.5), b: await placed('SALESMAN', fx, 8) };
  assert.deepEqual(got, { base: 'accepted', a: 'PRICE_RULE_CONFLICT/409', b: 'PRICE_RULE_CONFLICT/409' });
});

test('T25 D-1b: applicable replacement 9.00 plus old 8.50 in grace: 9.00 and 8.50 accepted; base and 8.00 PRICE_CHANGED (currentPrice 9.00)', async () => {
  const fx = await fixture(); await expiredAgo(fx, 2 * H, 8.5); await rule(fx, 9, Date.now() - H, null);
  const got = { replacement: await placed('SALESMAN', fx, 9), old: await placed('SALESMAN', fx, 8.5), base: await placed('SALESMAN', fx, 10), other: await placed('SALESMAN', fx, 8) };
  assert.deepEqual(got, { replacement: 'accepted', old: 'accepted', base: 'PRICE_CHANGED/409@9', other: 'PRICE_CHANGED/409@9' });
});

/* ================= PD-2 discounts ================= */

test('T30 PD-2: non-office line discount absent, 0 or null and invoice discount 0: accepted; stored discount 0', async () => {
  const fx = await fixture();
  const got = {}; const want = {};
  for (const [name, line, extra] of [['absent', {}, {}], ['zero', { discount: 0 }, { invoice_discount: 0 }], ['null', { discount: null }, { invoiceDiscount: null }]]) {
    const { out, order } = await place('SALESMAN', fx, 10, { qty: 3, line, extra });
    const items = order ? await itemsOf(order.id) : [];
    got[name] = [out, items.map((i) => money(i.totalPrice)).join(), order ? money(order.invoiceDiscount) : null];
    want[name] = ['accepted', '30', 0];
  }
  assert.deepEqual(got, want);
});

test('T31 PD-2: non-office line discount 5.00, -1.00 or "abc": DISCOUNT_NOT_PERMITTED; nothing stored', async () => {
  const fx = await fixture();
  const got = {}; const want = {};
  for (const d of [5, -1, 'abc']) { got[String(d)] = await placed('SALESMAN', fx, 10, { qty: 3, line: { discount: d } }); want[String(d)] = 'DISCOUNT_NOT_PERMITTED/409'; }
  got.stored = await ordersOf(fx); want.stored = 0;
  assert.deepEqual(got, want);
});

test('T32 PD-2: non-office invoice_discount 3.00 or invoiceDiscount 3.00: DISCOUNT_NOT_PERMITTED; nothing stored', async () => {
  const fx = await fixture();
  const got = { invoice_discount: await placed('SALESMAN', fx, 10, { qty: 3, extra: { invoice_discount: 3 } }), invoiceDiscount: await placed('SALESMAN', fx, 10, { qty: 3, extra: { invoiceDiscount: 3 } }), stored: await ordersOf(fx) };
  assert.deepEqual(got, { invoice_discount: 'DISCOUNT_NOT_PERMITTED/409', invoiceDiscount: 'DISCOUNT_NOT_PERMITTED/409', stored: 0 });
});

test('T33 office: ADMIN and ACCOUNTANT line and order discounts are stored and invoiced exactly as today', async () => {
  const got = {}; const want = {};
  for (const role of ['ADMIN', 'ACCOUNTANT']) {
    const c = await mkCustomer(); const a = await mkProduct(50); const b = await mkProduct(20);
    const { e, value: order } = await capture(() => orderService.createOrder({
      customer_id: c.id, status: 'PENDING', total_amount: 98, invoice_discount: 12,
      order_items: [{ product_id: a.id, quantity: 2, unit_price: 50, discount: 10 }, { product_id: b.id, quantity: 1, unit_price: 20, discount: 0 }]
    }, ctx[role]));
    const items = order ? await itemsOf(order.id) : [];
    const invoice = order ? await invoiceService.createInvoiceForOrder(order.id) : null;
    got[role] = [codeOf(e), items.map((i) => money(i.totalPrice)).sort((x, y) => x - y).join(), order ? money(order.invoiceDiscount) : null,
      invoice ? [money(invoice.subtotal), money(invoice.taxTotal), money(invoice.grandTotal)].join('/') : null];
    want[role] = ['accepted', '20,90', 12, '98/4.9/102.9'];
  }
  assert.deepEqual(got, want);
});

test('T34 legacy: exact legacy form with a valid special price: stored discount 0; invoice 102.00 + 5.10 = 107.10', async () => {
  const fx = await fixture(); await valid(fx);
  const { out, order } = await place('SALESMAN', fx, 8.5, { qty: 12, line: { list_price: 10, discount: 18 } });
  const items = order ? await itemsOf(order.id) : [];
  const invoice = order ? await invoiceService.createInvoiceForOrder(order.id) : null;
  assert.deepEqual({ out, lines: items.map((i) => `${money(i.unitPrice)}x${i.quantity}=${money(i.totalPrice)}`).join(), invoiceDiscount: order ? money(order.invoiceDiscount) : null,
    invoice: invoice ? [money(invoice.subtotal), money(invoice.taxTotal), money(invoice.grandTotal)].join('/') : null },
  { out: 'accepted', lines: '8.5x12=102', invoiceDiscount: 0, invoice: '102/5.1/107.1' });
});

test('T35 legacy: exact legacy form with a grace price: stored discount 0', async () => {
  const fx = await fixture(); await expiredAgo(fx, H);
  const { out, order } = await place('SALESMAN', fx, 8.5, { qty: 12, line: { list_price: 10, discount: 18 } });
  const items = order ? await itemsOf(order.id) : [];
  assert.deepEqual({ out, lines: items.map((i) => `${money(i.unitPrice)}x${i.quantity}=${money(i.totalPrice)}`).join() }, { out: 'accepted', lines: '8.5x12=102' });
});

test('T36 legacy: list_price different from base, or discount off by 0.01: DISCOUNT_NOT_PERMITTED; nothing stored', async () => {
  const fx = await fixture(); await valid(fx);
  const got = {
    listNotBase: await placed('SALESMAN', fx, 8.5, { qty: 12, line: { list_price: 9.99, discount: 17.88 } }),
    offByCent: await placed('SALESMAN', fx, 8.5, { qty: 12, line: { list_price: 10, discount: 18.01 } }),
    stored: await ordersOf(fx)
  };
  assert.deepEqual(got, { listNotBase: 'DISCOUNT_NOT_PERMITTED/409', offByCent: 'DISCOUNT_NOT_PERMITTED/409', stored: 0 });
});

test('T37 legacy: exact legacy form beyond grace: PRICE_CHANGED (price is checked first)', async () => {
  const fx = await fixture(); await expiredAgo(fx, 49 * H);
  assert.equal(await placed('SALESMAN', fx, 8.5, { qty: 12, line: { list_price: 10, discount: 18 } }), 'PRICE_CHANGED/409@10');
});

/* ================= pathways ================= */

test('T38 pathway 1: ADMIN OFFICE order for a customer with a rule: base PRICE_CHANGED, special accepted', async () => {
  const fx = await fixture(); await valid(fx);
  const body = (price) => ({ customer_id: fx.c.id, order_type: 'OFFICE', status: 'PENDING', clientRequestId: uniq('t38'), order_items: [{ product_id: fx.p.id, quantity: 2, unit_price: price }] });
  const base = await p1('ADMIN', body(10));
  const special = await p1('ADMIN', body(8.5));
  const items = special.status === 201 && special.body && special.body.id ? await itemsOf(special.body.id) : [];
  assert.deepEqual({ base: httpOf(base), special: httpOf(special), stored: items.map((i) => money(i.unitPrice)).join() }, { base: 'PRICE_CHANGED/409@8.5', special: 'accepted', stored: '8.5' });
});

test('T39 pathway 3: follow-up by ADMIN and by SUPERVISOR while valid / beyond grace / product soft-deleted since the parent; lines OPEN on refusal', async () => {
  const got = {}; const want = {};
  for (const role of ['ADMIN', 'SUPERVISOR']) {
    const v = await fixture(); await valid(v);
    got[`${role}.valid`] = await followUp(role, await parentWithBackorder(v, 8.5));
    const b = await fixture(); await expiredAgo(b, 49 * H);
    got[`${role}.beyondGrace`] = await followUp(role, await parentWithBackorder(b, 8.5));
    const d = await fixture(); const parent = await parentWithBackorder(d, 10);
    await db.prisma.product.update({ where: { id: d.p.id }, data: { deletedAt: new Date() } });
    got[`${role}.softDeleted`] = await followUp(role, parent);
    want[`${role}.valid`] = ['accepted', 'ORDERED', '8.5'];
    want[`${role}.beyondGrace`] = ['PRICE_CHANGED/409@10', 'OPEN', ''];
    want[`${role}.softDeleted`] = ['PRODUCT_NOT_FOUND/404', 'OPEN', ''];
  }
  assert.deepEqual(got, want);
});

test('T40 pathway 4: approval while the original prices are accepted: posted at the original prices; approval evidence per line (§10.2)', async () => {
  const fx = await fixture({ van: 1 }); await valid(fx); const q = await mkProduct(20, 1);
  const parked = await park(fx, [{ p: fx.p, price: 8.5 }, { p: q, price: 20 }]);
  const { e, value } = await approve(parked);
  const items = value ? await itemsOf(value.order.id) : [];
  const audit = await db.prisma.auditLog.findFirst({ where: { entity: 'StockConflict', entityId: parked.id, action: 'STOCK_OVERRIDE_APPROVED' } });
  const lines = audit && audit.diffJson && Array.isArray(audit.diffJson.lines)
    ? audit.diffJson.lines.map((l) => ({ productId: l.productId, submittedPrice: l.submittedPrice, expectedPriceAtApproval: l.expectedPriceAtApproval, acceptanceBasis: l.acceptanceBasis })) : null;
  assert.deepEqual({
    out: codeOf(e), conflict: value ? value.conflict.status : (await db.prisma.stockConflict.findUnique({ where: { id: parked.id } })).status,
    posted: items.map((i) => `${i.productId === fx.p.id ? 'P' : 'Q'}@${money(i.unitPrice)}`).sort().join(),
    evidence: lines, reasonKept: Boolean(audit && JSON.stringify(audit.diffJson).includes(REASON))
  }, {
    out: 'accepted', conflict: 'APPROVED_OVERRIDE', posted: 'P@8.5,Q@20',
    evidence: [
      { productId: fx.p.id, submittedPrice: 8.5, expectedPriceAtApproval: 8.5, acceptanceBasis: 'APPLICABLE' },
      { productId: q.id, submittedPrice: 20, expectedPriceAtApproval: 20, acceptanceBasis: 'BASE' }
    ],
    reasonKept: true
  });
});

/* ================= VAT, returns, mobile ================= */

test('T41 VAT: invoice of Example 3 (10 x 8.50 accepted in grace): 85.00 / 4.25 / 89.25', async () => {
  const fx = await fixture(); await expiredAgo(fx, 29 * H);
  const { out, order } = await place('SALESMAN', fx, 8.5, { qty: 10 });
  const invoice = order ? await invoiceService.createInvoiceForOrder(order.id) : null;
  assert.deepEqual({ out, invoice: invoice ? [money(invoice.subtotal), money(invoice.taxTotal), money(invoice.grandTotal)].join('/') : null }, { out: 'accepted', invoice: '85/4.25/89.25' });
});

test('T42 returns: a return of a contract-price sale is credited at unit price 8.50', async () => {
  const fx = await fixture(); await valid(fx);
  const { out, order } = await place('SALESMAN', fx, 8.5, { qty: 4 });
  let returned = null;
  if (order) {
    const invoice = await invoiceService.createInvoiceForOrder(order.id);
    const ret = await returnService.createSalesReturn({ customer_id: fx.c.id, invoice_id: invoice.id, items: [{ product_id: fx.p.id, quantity: 2, condition: 'GOOD' }] }, ctx.ADMIN);
    returned = ret.items.map((i) => `${i.quantity}@${money(i.unitPrice)}`).join();
  }
  assert.deepEqual({ out, returned }, { out: 'accepted', returned: '2@8.5' });
});

test('T43 mobile: CreateOrderScreen.tsx sends discount: 0 (line 298) and nothing else in the order payload changes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'mobile-app', 'src', 'screens', 'orders', 'CreateOrderScreen.tsx'), 'utf8');
  const lines = src.split(/\r?\n/);
  const start = lines.findIndex((l) => l.includes('const apiPayload = {'));
  const end = lines.findIndex((l, i) => i > start && l.includes('total_amount: grandTotal'));
  const block = start >= 0 && end > start ? lines.slice(start, end + 1) : [];
  assert.deepEqual({
    line297: (lines[296] || '').trim(), line298: (lines[297] || '').trim(),
    oldExpressionPresent: src.includes('Math.max(0, i.listPrice - i.price) * i.quantity'),
    discountLinesInPayload: block.filter((l) => /\bdiscount\s*:/.test(l)).map((l) => l.trim())
  }, { line297: 'list_price: i.listPrice,', line298: 'discount: 0,', oldExpressionPresent: false, discountLinesInPayload: ['discount: 0,'] });
});

/* ================= D-1b details (injected t) ================= */

test('T44 D-1b (injected t): old rule in grace; replacement effective at t - 1 h, exactly at t, at t + 1 ms: old price always accepted; base refused while the replacement applies', async () => {
  const t = E + 29 * H;
  const got = {}; const want = {};
  for (const [name, start] of [['tMinus1h', t - H], ['atT', t], ['tPlus1ms', t + 1]]) {
    const fx = await fixture(); await rule(fx, 8.5, EFF, E); await rule(fx, 9, start, null);
    got[name] = { old: await check(fx, 8.5, t), replacement: await check(fx, 9, t), base: await check(fx, 10, t) };
  }
  want.tMinus1h = { old: 'accepted', replacement: 'accepted', base: 'PRICE_CHANGED/409@9' };
  want.atT = { old: 'accepted', replacement: 'accepted', base: 'PRICE_CHANGED/409@9' };
  want.tPlus1ms = { old: 'accepted', replacement: 'PRICE_CHANGED/409@10', base: 'accepted' };
  assert.deepEqual(got, want);
});

test('T45 D-1b (injected t): unrelated rules (other product, other customer, inactive, zero price, expired beyond grace) never affect the line', async () => {
  const t = E + 29 * H;
  const fx = await fixture(); await rule(fx, 8.5, EFF, E);
  const otherCustomer = await mkCustomer(); const otherProduct = await mkProduct(10);
  await rule({ c: fx.c, p: otherProduct }, 9, EFF, null);
  await rule({ c: otherCustomer, p: fx.p }, 9.25, EFF, null);
  await rule(fx, 9.5, EFF, null, { isActive: false });
  await rule(fx, 0, EFF, null);
  await rule(fx, 7, EFF, E - 72 * H);
  const got = { old: await check(fx, 8.5, t), base: await check(fx, 10, t), otherProduct: await check(fx, 9, t), otherCustomer: await check(fx, 9.25, t), inactive: await check(fx, 9.5, t), expiredBeyond: await check(fx, 7, t) };
  assert.deepEqual(got, { old: 'accepted', base: 'accepted', otherProduct: 'PRICE_CHANGED/409@10', otherCustomer: 'PRICE_CHANGED/409@10', inactive: 'PRICE_CHANGED/409@10', expiredBeyond: 'PRICE_CHANGED/409@10' });
});

test('T46 D-1b + boundary (injected t): replacement applicable; t = E + 172 800 000 ms old accepted; t = E + 172 800 001 ms old PRICE_CHANGED (currentPrice = replacement); replacement accepted in both', async () => {
  const fx = await fixture(); await rule(fx, 8.5, EFF, E); await rule(fx, 9, E + H, null);
  const got = {
    atBoundary: { old: await check(fx, 8.5, E + 172800000), replacement: await check(fx, 9, E + 172800000), base: await check(fx, 10, E + 172800000) },
    pastBoundary: { old: await check(fx, 8.5, E + 172800001), replacement: await check(fx, 9, E + 172800001) }
  };
  assert.deepEqual(got, { atBoundary: { old: 'accepted', replacement: 'accepted', base: 'PRICE_CHANGED/409@9' }, pastBoundary: { old: 'PRICE_CHANGED/409@9', replacement: 'accepted' } });
});

/* ================= D-2 stock-conflict approval ================= */

test('T47 D-2: approval when the original price is no longer accepted: refused; message names both prices; STOCK_OVERRIDE_PRICE_REFUSED; PENDING; no order; no stock posting', async () => {
  const fx = await fixture({ van: 1 }); await expiredAgo(fx, 49 * H);
  const parked = await park(fx, [{ p: fx.p, price: 8.5 }]);
  const ledgerBefore = await db.prisma.stockLedger.count({ where: { productId: fx.p.id } });
  const before = Date.now();
  const { e } = await approve(parked);
  const after = Date.now();
  const row = await db.prisma.stockConflict.findUnique({ where: { id: parked.id } });
  const audit = await refusedAudit(parked);
  const d = audit ? audit.diffJson || {} : {};
  const instant = Date.parse(d.approvalInstant);
  assert.deepEqual({
    error: codeOf(e), keys: e && e.details ? Object.keys(e.details).sort().join() : null,
    messageNamesBothPrices: Boolean(e && /8\.50/.test(e.message) && /10\.00/.test(e.message)),
    conflict: `${row.status}/${row.resolvedById}/${row.resultingOrderId}`,
    orders: await storedFor(parked.clientRequestId), ledgerRowsAdded: (await db.prisma.stockLedger.count({ where: { productId: fx.p.id } })) - ledgerBefore,
    audit: audit ? { approver: audit.userId === ctx.SUPERVISOR.userId, code: d.code, productId: d.productId === fx.p.id, submittedPrice: d.submittedPrice, expectedPriceAtApproval: d.expectedPriceAtApproval, approvalInstantInWindow: instant >= before && instant <= after } : null
  }, {
    error: 'PRICE_CHANGED/409@10', keys: PRICE_CHANGED_KEYS, messageNamesBothPrices: true, conflict: 'PENDING/null/null', orders: 0, ledgerRowsAdded: 0,
    audit: { approver: true, code: 'PRICE_CHANGED', productId: true, submittedPrice: 8.5, expectedPriceAtApproval: 10, approvalInstantInWindow: true }
  });
});

test('T48 D-2: extra fields in the approval request (unit_price, acceptPriceChange, order_items) are ignored; the price is never changed', async () => {
  const extras = (price) => ({ reason: REASON, unit_price: price, unitPrice: price, acceptPriceChange: true, order_items: [{ quantity: 2, unit_price: price }] });
  const refusedFx = await fixture({ van: 1 }); await expiredAgo(refusedFx, 49 * H);
  const refused = await park(refusedFx, [{ p: refusedFx.p, price: 8.5 }]);
  const r1 = await call('POST', `/api/inventory/stock-conflicts/${refused.id}/override`, tok.SUPERVISOR, extras(10));
  const baseFx = await fixture({ van: 1 });
  const accepted = await park(baseFx, [{ p: baseFx.p, price: 10 }]);
  const r2 = await call('POST', `/api/inventory/stock-conflicts/${accepted.id}/override`, tok.SUPERVISOR, extras(7));
  const items = r2.status === 201 && r2.body && r2.body.order ? await itemsOf(r2.body.order.id) : [];
  assert.deepEqual({
    refused: [httpOf(r1), (await db.prisma.stockConflict.findUnique({ where: { id: refused.id } })).status, await storedFor(refused.clientRequestId)],
    accepted: [httpOf(r2), items.map((i) => money(i.unitPrice)).join()]
  }, { refused: ['PRICE_CHANGED/409@10', 'PENDING', 0], accepted: ['accepted', '10'] });
});

test('T49 D-4 pathway 4: parked payload with product_id differing from productId, or product soft-deleted after parking: refused, PENDING, evidence recorded', async () => {
  const got = {}; const want = {};
  const fx = await fixture({ van: 1 }); const q = await mkProduct(20, 1);
  const mismatch = await park(fx, [{ p: fx.p, price: 10, line: { productId: q.id } }]);
  const gfx = await fixture({ van: 1 });
  const deleted = await park(gfx, [{ p: gfx.p, price: 10 }]);
  await db.prisma.product.update({ where: { id: gfx.p.id }, data: { deletedAt: new Date() } });
  for (const [name, parked, code] of [['mismatch', mismatch, 'INVALID_ORDER_LINE/400'], ['softDeleted', deleted, 'PRODUCT_NOT_FOUND/404']]) {
    const { e } = await approve(parked);
    const audit = await refusedAudit(parked);
    const d = audit ? audit.diffJson || {} : {};
    got[name] = [codeOf(e), (await db.prisma.stockConflict.findUnique({ where: { id: parked.id } })).status, await storedFor(parked.clientRequestId),
      audit ? `${audit.userId === ctx.SUPERVISOR.userId}/${d.code}/${d.submittedPrice}/${d.expectedPriceAtApproval}` : null];
    want[name] = [code, 'PENDING', 0, `true/${code.split('/')[0]}/10/null`];
  }
  assert.deepEqual(got, want);
});

/* ================= all pathways, office legacy shape, D-1b edits ================= */

test('T53 pathways: the same special-price, base-price and grace cases give identical outcomes on pathways 1, 2, 3 and 4', async () => {
  const via = {
    p1: async (fx, price) => httpOf(await p1('SALESMAN', { customer_id: fx.c.id, status: 'PENDING', clientRequestId: uniq('t53p1'), order_items: [{ product_id: fx.p.id, quantity: 2, unit_price: price }] })),
    p2: async (fx, price) => pushOf(await p2('SALESMAN', { customer_id: fx.c.id, status: 'PENDING', clientRequestId: uniq('t53p2'), total_amount: 2 * price, order_items: [{ product_id: fx.p.id, quantity: 2, unit_price: price }] })),
    p3: async (fx, price) => (await followUp('ADMIN', await parentWithBackorder(fx, price)))[0],
    p4: async (fx, price) => codeOf((await approve(await park(fx, [{ p: fx.p, price }]))).e)
  };
  const got = {}; const want = {};
  for (const [name, fn] of Object.entries(via)) {
    const s = await fixture({ van: name === 'p4' ? 1 : 1000 }); await valid(s);
    const b = await fixture({ van: name === 'p4' ? 1 : 1000 }); await valid(b);
    const g = await fixture({ van: name === 'p4' ? 1 : 1000 }); await expiredAgo(g, H);
    got[name] = { special: await fn(s, 8.5), base: await fn(b, 10), grace: await fn(g, 8.5) };
    want[name] = { special: 'accepted', base: 'PRICE_CHANGED/409@8.5', grace: 'accepted' };
  }
  assert.deepEqual(got, want);
});

test('T54 office: ADMIN order with a legacy-shaped discount (unit = special, discount = (list - unit) x qty) is stored as submitted', async () => {
  const fx = await fixture(); await valid(fx);
  const { out, order } = await place('ADMIN', fx, 8.5, { qty: 12, line: { list_price: 10, discount: 18 } });
  const items = order ? await itemsOf(order.id) : [];
  assert.deepEqual({ out, lines: items.map((i) => `${money(i.unitPrice)}x${i.quantity}=${money(i.totalPrice)}`).join() }, { out: 'accepted', lines: '8.5x12=84' });
});

test('T55 D-1b: replacement applicable, old rule in grace, then the old rule is deactivated / deleted / price-edited to 8.75: 8.50 refused (currentPrice = replacement); 8.75 accepted after the edit', async () => {
  const got = {}; const want = {};
  for (const edit of ['deactivated', 'deleted', 'edited']) {
    const fx = await fixture(); const old = await expiredAgo(fx, 2 * H, 8.5); await rule(fx, 9, Date.now() - H, null);
    const before = await placed('SALESMAN', fx, 8.5);
    if (edit === 'deactivated') await db.prisma.customerPricing.update({ where: { id: old.id }, data: { isActive: false } });
    if (edit === 'deleted') await db.prisma.customerPricing.delete({ where: { id: old.id } });
    if (edit === 'edited') await db.prisma.customerPricing.update({ where: { id: old.id }, data: { specialPrice: 8.75 } });
    got[edit] = [before, await placed('SALESMAN', fx, 8.5)];
    want[edit] = ['accepted', 'PRICE_CHANGED/409@9'];
    if (edit === 'edited') { got[edit].push(await placed('SALESMAN', fx, 8.75)); want[edit].push('accepted'); }
  }
  assert.deepEqual(got, want);
});

test('T56 D-1b: replacement 9.00 applicable plus two grace rules 8.50 and 8.00: 9.00 accepted; 8.50, 8.00 (and base) PRICE_RULE_CONFLICT', async () => {
  const fx = await fixture(); await expiredAgo(fx, 2 * H, 8.5); await expiredAgo(fx, 3 * H, 8); await rule(fx, 9, Date.now() - H, null);
  const got = { replacement: await placed('SALESMAN', fx, 9), a: await placed('SALESMAN', fx, 8.5), b: await placed('SALESMAN', fx, 8), base: await placed('SALESMAN', fx, 10) };
  assert.deepEqual(got, { replacement: 'accepted', a: 'PRICE_RULE_CONFLICT/409', b: 'PRICE_RULE_CONFLICT/409', base: 'PRICE_RULE_CONFLICT/409' });
});
