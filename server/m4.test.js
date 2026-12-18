/**
 * M4 tests: offline stock conflict policy (never silently negative; supervisor resolution; audited override).
 * Integration tests against a disposable Postgres with all migrations applied.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const orderService = require('./services/orderService');
const conflicts = require('./services/stockConflictService');

const run = `m4${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
let supervisor; let salesman; let customer; let product;

const sale = (qty, requestId) => ({
  customer_id: customer.id, salesman_id: salesman.ctx.userId, status: 'CONFIRMED', clientRequestId: requestId,
  total_amount: qty * 10, order_items: [{ productId: product.id, quantity: qty, unitPrice: 10 }]
});
const vanQty = async () => (await db.prisma.vanStock.findMany({ where: { salesmanId: salesman.ctx.userId, productId: product.id } })).reduce((s, r) => s + r.quantity, 0);

test.before(async () => {
  const territory = await db.prisma.territory.create({ data: { name: uniq('TER') } });
  const mk = async (role, extra = {}) => { const u = await db.prisma.user.create({ data: { email: `${uniq(role)}@example.com`, password: 'x', name: role, role, ...extra } }); return { row: u, ctx: { userId: u.id, role } }; };
  supervisor = await mk('SUPERVISOR');
  salesman = await mk('SALESMAN', { territoryId: territory.id });
  customer = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'M4 Customer', territoryId: territory.id } });
  product = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'M4 Product', price: 10, stockQuantity: 100 } });
  await db.prisma.vanStock.create({ data: { salesmanId: salesman.ctx.userId, productId: product.id, batchKey: 'NO_BATCH', quantity: 3 } });
});

test('two devices sell the same 3 units: the first sync wins, the second becomes a parked conflict, stock never goes negative', async () => {
  const deviceA = sale(2, uniq('devA'));
  const deviceB = sale(2, uniq('devB'));
  const a = await orderService.createOrder(deviceA, salesman.ctx, { isOfflineSync: true });
  assert.ok(a.id);
  assert.equal(await vanQty(), 1);
  let error;
  try { await orderService.createOrder(deviceB, salesman.ctx, { isOfflineSync: true }); } catch (e) { error = e; }
  assert.equal(error?.code, 'STOCK_CONFLICT');
  assert.equal(error.details.available, 1);
  assert.equal(error.details.requested, 2);
  assert.equal(await vanQty(), 1, 'the failed sale left the balance untouched');
  assert.equal(await db.prisma.order.count({ where: { clientRequestId: deviceB.clientRequestId } }), 0);

  const parked = await conflicts.record({ clientRequestId: deviceB.clientRequestId, salesmanId: salesman.ctx.userId, payload: deviceB, error });
  assert.equal(parked.status, 'PENDING');
  const again = await conflicts.record({ clientRequestId: deviceB.clientRequestId, salesmanId: salesman.ctx.userId, payload: deviceB, error });
  assert.equal(again.id, parked.id, 'parking is idempotent per clientRequestId');
  assert.equal((await db.prisma.auditLog.count({ where: { entity: 'StockConflict', entityId: parked.id, action: 'STOCK_CONFLICT_RAISED' } })) >= 1, true);
  global.__parked = parked;
});

test('override needs a real reason; an approved override posts the sale, flags the negative balance and is audited', async () => {
  const parked = global.__parked;
  await assert.rejects(() => conflicts.approveOverride(parked.id, 'ok', supervisor.ctx), (e) => e.code === 'REASON_REQUIRED');
  assert.equal(await vanQty(), 1);

  const res = await conflicts.approveOverride(parked.id, 'Goods were delivered, van count was short by one', supervisor.ctx);
  assert.equal(res.conflict.status, 'APPROVED_OVERRIDE');
  assert.equal(res.conflict.resultingOrderId, res.order.id);
  assert.equal(await vanQty(), -1, 'negative balance exists only because a supervisor approved it');
  const ledger = await db.prisma.stockLedger.findFirst({ where: { referenceId: res.order.id } });
  assert.equal(ledger.metadata.supervisorOverride, true);
  assert.equal(ledger.metadata.overrideById, supervisor.ctx.userId);
  const audit = await db.prisma.auditLog.findFirst({ where: { entity: 'StockConflict', entityId: parked.id, action: 'STOCK_OVERRIDE_APPROVED' } });
  assert.ok(audit, 'override is audited');
  assert.equal(audit.userId, supervisor.ctx.userId);
  assert.match(JSON.stringify(audit.diffJson), /van count was short/);

  // resolving twice is refused and posts nothing more
  await assert.rejects(() => conflicts.approveOverride(parked.id, 'Second attempt at the override', supervisor.ctx), (e) => e.code === 'INVALID_STATE');
  assert.equal(await db.prisma.order.count({ where: { clientRequestId: parked.clientRequestId } }), 1);
});

test('rejecting a conflict posts nothing, requires a reason, and is audited', async () => {
  const req = sale(5, uniq('devC'));
  let error; try { await orderService.createOrder(req, salesman.ctx, { isOfflineSync: true }); } catch (e) { error = e; }
  assert.equal(error.code, 'STOCK_CONFLICT');
  const parked = await conflicts.record({ clientRequestId: req.clientRequestId, salesmanId: salesman.ctx.userId, payload: req, error });
  const before = await vanQty();
  await assert.rejects(() => conflicts.reject(parked.id, '', supervisor.ctx), (e) => e.code === 'REASON_REQUIRED');
  const rejected = await conflicts.reject(parked.id, 'Customer refused the delivery, sale void', supervisor.ctx);
  assert.equal(rejected.status, 'REJECTED');
  assert.equal(await vanQty(), before);
  assert.equal(await db.prisma.order.count({ where: { clientRequestId: req.clientRequestId } }), 0);
  assert.ok(await db.prisma.auditLog.findFirst({ where: { entity: 'StockConflict', entityId: parked.id, action: 'STOCK_CONFLICT_REJECTED' } }));
  const pending = await conflicts.list({ status: 'PENDING' });
  assert.equal(pending.some((c) => c.id === parked.id), false);
});

test('concurrent offline sales of the last units cannot both succeed', async () => {
  const p2 = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'M4 Race', price: 10, stockQuantity: 100 } });
  await db.prisma.vanStock.create({ data: { salesmanId: salesman.ctx.userId, productId: p2.id, batchKey: 'NO_BATCH', quantity: 2 } });
  const mk = (id) => ({ customer_id: customer.id, salesman_id: salesman.ctx.userId, status: 'CONFIRMED', clientRequestId: id, total_amount: 20, order_items: [{ productId: p2.id, quantity: 2, unitPrice: 10 }] });
  const results = await Promise.allSettled([orderService.createOrder(mk(uniq('r')), salesman.ctx, { isOfflineSync: true }), orderService.createOrder(mk(uniq('r')), salesman.ctx, { isOfflineSync: true })]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'STOCK_CONFLICT');
  const left = await db.prisma.vanStock.findFirst({ where: { salesmanId: salesman.ctx.userId, productId: p2.id } });
  assert.equal(left.quantity, 0);
});
