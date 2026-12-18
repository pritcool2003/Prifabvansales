/**
 * M3 tests: warehouse allocation + fulfilment, server-side settlement, opening balances, financial completion.
 * Integration tests against a disposable Postgres with all migrations applied.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const ledger = require('./services/stockLedgerService');
const inventory = require('./services/inventoryService');
const orderService = require('./services/orderService');
const returnService = require('./services/returnService');
const fulfillment = require('./services/fulfillmentService');
const settings = require('./services/settingsService');
const invoiceService = require('./services/invoiceService');
const settlementService = require('./services/settlementService');
const collectionService = require('./services/collectionService');
const pdcService = require('./services/pdcService');
const noteLifecycle = require('./services/noteLifecycleService');
const receivables = require('./services/receivables');
const openings = require('./services/openingBalanceService');
const vat = require('./services/vatService');

const run = `m3${Date.now()}`;
let seq = 0;
let adminUser; let officeUser; let supervisorUser; let warehouseUser; let salesmanOnly;
const uniq = (p) => `${run}-${p}${++seq}`;
const days = (n) => new Date(Date.now() + n * 86400000);
const DEFAULT_CFG = { strategy: 'TERRITORY_DEFAULT', allowSplit: false, allowPartial: false, autoAllocateOnApproval: true, invoiceOn: 'DELIVERY', warehousePriority: [] };

async function mkUser(role, extra = {}) {
  const u = await db.prisma.user.create({ data: { email: `${uniq(role.toLowerCase())}@example.com`, password: 'x', name: role, role, ...extra } });
  return { row: u, ctx: { userId: u.id, role } };
}

test.before(async () => {
  await db.initializeData(); // M4.3D: wait for the default series/settings before this file seeds overlapping series
  adminUser = (await mkUser('ADMIN')).ctx;
  officeUser = (await mkUser('ACCOUNTANT')).ctx;
  supervisorUser = (await mkUser('SUPERVISOR')).ctx;
  warehouseUser = (await mkUser('WAREHOUSE')).ctx;
  salesmanOnly = (await mkUser('SALESMAN')).ctx;
  for (const [type, prefix] of [['SO', 'SO-'], ['CN', 'CN-'], ['ST', 'ST-'], ['RC', 'RC-'], ['SI', 'SI-'], ['SET', 'SET-']]) {
    await db.prisma.documentSeries.upsert({ where: { type_branch_active: { type, branch: 'MAIN', active: true } }, update: {}, create: { type, branch: 'MAIN', prefix, padding: 6, nextNo: 1, active: true } });
  }
});
test.beforeEach(async () => { await settings.set('inventory.allocation', DEFAULT_CFG, adminUser); });
test.after(async () => { await db.prisma.$disconnect(); });

/* ---------- fixtures ---------- */
const mkWarehouse = () => db.prisma.warehouse.create({ data: { name: uniq('WH') } });
const mkProduct = (extra = {}) => db.prisma.product.create({ data: { itemCode: uniq('P'), name: `Prod ${seq}`, price: 10, stockQuantity: 0, ...extra } });
const grn = (warehouseId, productId, quantity, extra = {}) => inventory.postGrn({ warehouseId, items: [{ productId, quantity, ...extra }] }, adminUser);
async function mkTerritory(defaultWarehouseId) { return db.prisma.territory.create({ data: { name: uniq('TER'), defaultWarehouseId } }); }
async function mkCustomer(territoryId) { return db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Customer', territoryId: territoryId || null } }); }
const whRow = async (warehouseId, productId) => (await db.prisma.warehouseStock.findMany({ where: { warehouseId, productId } })).reduce((a, r) => ({ q: a.q + r.quantity, r: a.r + r.reservedQty }), { q: 0, r: 0 });
const master = async (id) => (await db.prisma.product.findUnique({ where: { id } })).stockQuantity;
const audits = async (entity, id) => (await db.prisma.auditLog.findMany({ where: { entity, entityId: id }, orderBy: { id: 'asc' } })).map((a) => a.action);
const settle = (ps) => Promise.allSettled(ps);
const okCount = (r) => r.filter((x) => x.status === 'fulfilled').length;
const officeOrder = (customerId, items, extra = {}, opts = {}) => orderService.createOrder({ customer_id: customerId, order_type: 'OFFICE', status: 'CONFIRMED', order_items: items.map(([p, q, price = 10, discount = 0]) => ({ product_id: p.id, quantity: q, unit_price: price, discount })), ...extra }, adminUser, opts);

/* ================================================================ M3.1 fulfilment */
test('office order: approve reserves territory warehouse stock; stock leaves only at delivery, exactly once; invoice follows', async () => {
  const wh = await mkWarehouse(); const other = await mkWarehouse(); const p = await mkProduct();
  const t = await mkTerritory(wh.id); const c = await mkCustomer(t.id);
  await grn(wh.id, p.id, 20); await grn(other.id, p.id, 100);

  const order = await officeOrder(c.id, [[p, 8]]);
  assert.equal(order.orderType, 'OFFICE');
  assert.deepEqual(await whRow(wh.id, p.id), { q: 20, r: 8 }, 'territory warehouse reserved, nothing deducted');
  assert.equal(await master(p.id), 120);
  assert.equal(await whRow(other.id, p.id).then((x) => x.r), 0);

  // reserved units cannot be taken by anyone else (van load of 13 would need reserved stock)
  const sm = await mkUser('SALESMAN'); await db.prisma.van.create({ data: { plateNumber: uniq('V'), salesmanId: sm.row.id } });
  await assert.rejects(db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.row.id, productId: p.id, quantity: 13, warehouseId: wh.id, createdById: adminUser.userId }, tx)), (e) => e.code === 'INSUFFICIENT_STOCK');
  await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.row.id, productId: p.id, quantity: 12, warehouseId: wh.id, createdById: adminUser.userId }, tx));

  await assert.rejects(fulfillment.deliver(order.id, {}, warehouseUser), (e) => e.code === 'INVALID_STATE', 'cannot deliver before picking');
  await fulfillment.pick(order.id, {}, warehouseUser);
  assert.equal((await db.prisma.order.findUnique({ where: { id: order.id } })).status, 'DISPATCHED');
  assert.equal(await master(p.id), 108, 'picking does not deduct either (only the van load did)');

  const results = await settle([fulfillment.deliver(order.id, {}, warehouseUser), fulfillment.deliver(order.id, {}, warehouseUser)]);
  assert.equal(okCount(results), 1, 'concurrent deliveries: exactly one deducts');
  assert.deepEqual(await whRow(wh.id, p.id), { q: 0, r: 0 });
  assert.equal(await master(p.id), 100);
  assert.equal(await db.prisma.stockLedger.count({ where: { referenceType: 'ORDER_DELIVERY', referenceId: order.id } }), 1);

  const invoice = await db.prisma.invoice.findFirst({ where: { orderId: order.id } });
  assert.ok(invoice, 'invoice created at delivery');
  const again = await db.createInvoiceFromOrder(order.id);
  assert.equal(again.id, invoice.id, 'invoicing again returns the same invoice');
  assert.equal(await master(p.id), 100, 'invoice creation never moves stock');
  assert.equal((await db.prisma.order.findUnique({ where: { id: order.id } })).status, 'DELIVERED');
  assert.equal((await db.prisma.delivery.findFirst({ where: { invoiceId: invoice.id } })).status, 'DELIVERED');
  assert.deepEqual((await audits('Order', order.id)).filter((a) => a !== 'ORDER_CREATED'), ['WAREHOUSE_ALLOCATED', 'ORDER_PICKED', 'ORDER_DELIVERED']);
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id })).drift, []);
});

test('warehouse override: needs an authorised role and a reason, and is audited with the strategy default', async () => {
  const wh = await mkWarehouse(); const other = await mkWarehouse(); const p = await mkProduct();
  const t = await mkTerritory(wh.id); const c = await mkCustomer(t.id);
  await grn(wh.id, p.id, 10); await grn(other.id, p.id, 10);
  const order = await officeOrder(c.id, [[p, 4]], { status: 'PENDING' });
  assert.equal(order.status, 'PENDING'); assert.equal(await whRow(wh.id, p.id).then((x) => x.r), 0, 'pending orders reserve nothing');
  await orderService.confirmOrder(order.id, supervisorUser, { allocateLater: true });
  await assert.rejects(fulfillment.allocate(order.id, { warehouseId: other.id }, supervisorUser), (e) => e.code === 'REASON_REQUIRED');
  await assert.rejects(fulfillment.allocate(order.id, { warehouseId: other.id, reason: 'x' }, salesmanOnly), (e) => e.code === 'OVERRIDE_FORBIDDEN');
  await fulfillment.allocate(order.id, { warehouseId: other.id, reason: 'default warehouse closed for stock-take' }, supervisorUser);
  assert.equal(await whRow(other.id, p.id).then((x) => x.r), 4); assert.equal(await whRow(wh.id, p.id).then((x) => x.r), 0);
  const log = await db.prisma.auditLog.findFirst({ where: { entity: 'Order', entityId: order.id, action: 'WAREHOUSE_OVERRIDE' } });
  assert.equal(log.diffJson.strategyWarehouse, wh.id); assert.equal(log.diffJson.chosenWarehouse, other.id); assert.equal(log.diffJson.reason, 'default warehouse closed for stock-take');
  assert.equal(log.userId, supervisorUser.userId);
});

test('strategies are configurable: MANUAL needs a dispatcher, MOST_STOCK picks the fullest warehouse, split is opt-in', async () => {
  const small = await mkWarehouse(); const big = await mkWarehouse(); const p = await mkProduct();
  const c = await mkCustomer(null);
  await grn(small.id, p.id, 5); await grn(big.id, p.id, 50);

  await settings.set('inventory.allocation', { strategy: 'MANUAL' }, adminUser);
  const manual = await officeOrder(c.id, [[p, 3]], {}, { allocateLater: true });
  await assert.rejects(fulfillment.allocate(manual.id, {}, supervisorUser), (e) => e.code === 'WAREHOUSE_REQUIRED');
  await fulfillment.allocate(manual.id, { warehouseId: small.id, reason: 'dispatcher choice' }, supervisorUser);
  assert.equal(await whRow(small.id, p.id).then((x) => x.r), 3);

  await settings.set('inventory.allocation', { strategy: 'MOST_STOCK' }, adminUser);
  const most = await officeOrder(c.id, [[p, 10]]);
  assert.equal(await whRow(big.id, p.id).then((x) => x.r), 10);
  assert.equal((await db.prisma.order.findUnique({ where: { id: most.id } })).warehouseId, big.id);

  await settings.set('inventory.allocation', { strategy: 'TERRITORY_DEFAULT' }, adminUser);
  await assert.rejects(settings.set('inventory.allocation', { strategy: 'NOPE' }, adminUser), (e) => e.code === 'INVALID_SETTING');
  await assert.rejects(officeOrder(c.id, [[p, 3]]), (e) => e.code === 'WAREHOUSE_REQUIRED', 'two warehouses, customer without territory: dispatcher must choose');
});

test('multi-warehouse: split fulfilment fills a shortfall from other warehouses; without it the order is refused and nothing stays reserved', async () => {
  const home = await mkWarehouse(); const spare = await mkWarehouse(); const p = await mkProduct();
  const t = await mkTerritory(home.id); const c = await mkCustomer(t.id);
  await grn(home.id, p.id, 5); await grn(spare.id, p.id, 10);

  await assert.rejects(officeOrder(c.id, [[p, 8]]), (e) => e.code === 'INSUFFICIENT_STOCK');
  assert.deepEqual([await whRow(home.id, p.id).then((x) => x.r), await whRow(spare.id, p.id).then((x) => x.r)], [0, 0], 'failed allocation rolls back its reservations');
  assert.equal(await db.prisma.order.count({ where: { customerId: c.id } }), 0, 'and the order itself');

  await settings.set('inventory.allocation', { allowSplit: true }, adminUser);
  const order = await officeOrder(c.id, [[p, 8]]);
  const f = await fulfillment.getFulfillment(order.id);
  assert.deepEqual(f.lines.map((l) => [l.warehouseId === home.id ? 'home' : 'spare', l.qtyAllocated]).sort(), [['home', 5], ['spare', 3]]);
  await fulfillment.pick(order.id, {}, warehouseUser);
  await fulfillment.deliver(order.id, {}, warehouseUser);
  assert.equal(await whRow(home.id, p.id).then((x) => x.q), 0); assert.equal(await whRow(spare.id, p.id).then((x) => x.q), 7);
  assert.equal(await master(p.id), 7);
  const log = await db.prisma.auditLog.findFirst({ where: { entity: 'Order', entityId: order.id, action: 'WAREHOUSE_ALLOCATED' } });
  assert.equal(log.diffJson.split, true);
});

test('partial fulfilment: allocate what exists, short-pick, partial delivery; invoice covers delivered units; reservations fully released', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const q = await mkProduct();
  const t = await mkTerritory(wh.id); const c = await mkCustomer(t.id);
  await grn(wh.id, p.id, 6); await grn(wh.id, q.id, 50);
  await assert.rejects(officeOrder(c.id, [[p, 10], [q, 5]]), (e) => e.code === 'INSUFFICIENT_STOCK');
  await settings.set('inventory.allocation', { allowPartial: true }, adminUser);
  const order = await officeOrder(c.id, [[p, 10], [q, 5]]);
  let f = await fulfillment.getFulfillment(order.id);
  assert.equal(f.lines.find((l) => l.productId === p.id).qtyAllocated, 6);

  const lines = f.lines;
  await fulfillment.pick(order.id, { lines: [{ lineId: lines.find((l) => l.productId === p.id).id, qtyPicked: 5 }, { lineId: lines.find((l) => l.productId === q.id).id, qtyPicked: 5 }] }, warehouseUser);
  assert.deepEqual(await whRow(wh.id, p.id), { q: 6, r: 5 }, 'short-picked unit released');
  const out = await fulfillment.deliver(order.id, { lines: [{ lineId: lines.find((l) => l.productId === p.id).id, qtyDelivered: 4 }, { lineId: lines.find((l) => l.productId === q.id).id, qtyDelivered: 5 }] }, warehouseUser);
  assert.deepEqual(await whRow(wh.id, p.id), { q: 2, r: 0 }); assert.deepEqual(await whRow(wh.id, q.id), { q: 45, r: 0 });
  const items = await db.prisma.invoiceItem.findMany({ where: { invoiceId: out.invoice.id } });
  assert.deepEqual(items.map((i) => [i.productId === p.id ? 'p' : 'q', i.qty]).sort(), [['p', 4], ['q', 5]], 'invoice only for delivered quantities');
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id })).drift, []);
});

test('concurrent allocation never over-reserves: 10 units, two orders of 7 -> exactly one wins', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const t = await mkTerritory(wh.id); const c = await mkCustomer(t.id);
  await grn(wh.id, p.id, 10);
  const results = await settle([officeOrder(c.id, [[p, 7]]), officeOrder(c.id, [[p, 7]]), officeOrder(c.id, [[p, 7]])]);
  assert.equal(okCount(results), 1);
  const row = await whRow(wh.id, p.id);
  assert.deepEqual(row, { q: 10, r: 7 });
});

test('cancel releases the reservation; a delivered order cannot be cancelled; van-sale orders are not warehouse-allocated', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const t = await mkTerritory(wh.id); const c = await mkCustomer(t.id);
  await grn(wh.id, p.id, 10);
  const order = await officeOrder(c.id, [[p, 6]]);
  assert.equal(await whRow(wh.id, p.id).then((x) => x.r), 6);
  await orderService.cancelOrder(order.id, adminUser, 'customer changed mind');
  assert.deepEqual(await whRow(wh.id, p.id), { q: 10, r: 0 });
  const second = await officeOrder(c.id, [[p, 3]]);
  await fulfillment.pick(order.id, {}, warehouseUser).catch(() => {});
  await fulfillment.pick(second.id, {}, warehouseUser); await fulfillment.deliver(second.id, {}, warehouseUser);
  await assert.rejects(orderService.cancelOrder(second.id, adminUser, 'late'), (e) => e.code === 'INVALID_STATE');
  const van = await orderService.createOrder({ customer_id: c.id, order_type: 'VAN_SALE', status: 'PENDING', salesman_id: (await mkUser('SALESMAN')).row.id, order_items: [{ product_id: p.id, quantity: 1, unit_price: 10 }] }, adminUser);
  await assert.rejects(fulfillment.allocate(van.id, {}, adminUser), (e) => e.code === 'VAN_SALE_ORDER' || e.code === 'INVALID_STATE');
});

test('pre-sales order captured by a salesman reserves nothing until approved (offline sync cannot deduct stock)', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const t = await mkTerritory(wh.id);
  const sm = await mkUser('SALESMAN', { territoryId: t.id }); const c = await mkCustomer(t.id);
  await grn(wh.id, p.id, 10);
  const pre = await orderService.createOrder({ customer_id: c.id, order_type: 'PRE_SALE', status: 'PENDING', order_items: [{ product_id: p.id, quantity: 4, unit_price: 10 }] }, sm.ctx, { isOfflineSync: true });
  assert.equal(pre.orderType, 'PRE_SALE'); assert.equal(pre.salesmanId, sm.row.id);
  assert.deepEqual(await whRow(wh.id, p.id), { q: 10, r: 0 });
  assert.equal(await db.prisma.stockLedger.count({ where: { referenceId: pre.id } }), 0);
  await orderService.confirmOrder(pre.id, supervisorUser);
  assert.deepEqual(await whRow(wh.id, p.id), { q: 10, r: 4 });
  const again = await orderService.confirmOrder(pre.id, supervisorUser); // idempotent
  assert.equal(again.status, 'CONFIRMED'); assert.deepEqual(await whRow(wh.id, p.id), { q: 10, r: 4 });
});

test('invoice issued before delivery: delivery does not invoice again and flags a short delivery', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const t = await mkTerritory(wh.id); const c = await mkCustomer(t.id);
  await grn(wh.id, p.id, 10);
  const order = await officeOrder(c.id, [[p, 5]]);
  const inv = await db.createInvoiceFromOrder(order.id);
  await fulfillment.pick(order.id, {}, warehouseUser);
  const out = await fulfillment.deliver(order.id, { lines: [{ lineId: (await fulfillment.getFulfillment(order.id)).lines[0].id, qtyDelivered: 3 }] }, warehouseUser);
  assert.equal(out.invoice.id, inv.id); assert.equal(out.shortInvoiced, true);
  assert.equal(await db.prisma.invoice.count({ where: { orderId: order.id } }), 1);
});

/* ================================================================ M3.2 settlement */
test('end-of-day settlement: server derives expected stock and cash, client numbers are ignored; supervisor approval posts adjustments once', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const t = await mkTerritory(wh.id);
  const sm = await mkUser('SALESMAN', { territoryId: t.id }); await db.prisma.van.create({ data: { plateNumber: uniq('V'), salesmanId: sm.row.id } });
  const c = await mkCustomer(t.id);
  await grn(wh.id, p.id, 100);
  await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.row.id, productId: p.id, quantity: 30, warehouseId: wh.id, createdById: adminUser.userId }, tx));
  await orderService.createOrder({ customer_id: c.id, salesman_id: sm.row.id, order_type: 'VAN_SALE', status: 'CONFIRMED', order_items: [{ product_id: p.id, quantity: 10, unit_price: 10 }] }, adminUser);
  await collectionService.createCollection({ customer_id: c.id, method: 'CASH', amount: 50 }, sm.ctx); // on-account cash taken by the salesman
  await collectionService.createCollection({ customer_id: c.id, method: 'BANK_TRANSFER', amount: 20, ref_no: 'TRX' }, sm.ctx);

  await assert.rejects(settlementService.createSettlement({ denominations: [{ denomination: 50, count: 1 }] }, sm.ctx), (e) => e.code === 'STOCK_COUNT_REQUIRED', 'van has stock: a count is mandatory');

  const draft = await settlementService.createSettlement({
    warehouseId: wh.id, denominations: [{ denomination: 50, count: 1 }],
    expectedCash: 99999, collectionTotals: { totalCashCollections: 99999 }, // lies: must be ignored
    inventoryItems: [{ productId: p.id, closingCount: 15, damagedCount: 2, expiredCount: 1, openingVanStock: 777, loaded: 777, sold: 0, expectedClosing: 777 }] // opening/loaded/sold lies: ignored
  }, sm.ctx);
  assert.equal(Number(draft.expectedCash), 50, 'expected cash from receipts (incl. on-account) - not the client value');
  assert.equal(Number(draft.totalDigitalCollections), 20, 'bank transfer counted as digital');
  assert.equal(Number(draft.cashShortageExcess), 0);
  const line = draft.inventoryItems[0];
  assert.deepEqual([line.openingVanStock, line.loaded, line.sold, line.expectedClosing, line.closingCount, line.damagedCount, line.expiredCount], [0, 30, 10, 20, 15, 2, 1]);
  assert.equal(line.variance, -2, 'found 18 of the expected 20');
  assert.equal(line.missingQty, 2); assert.equal(line.excessQty, 0);

  await settlementService.submitSettlement(draft.id, sm.ctx);
  await assert.rejects(settlementService.approveSettlement(draft.id, sm.ctx), (e) => e.statusCode === 403, 'a salesman cannot approve');
  await assert.rejects(settlementService.approveSettlement(draft.id, supervisorUser, {}), (e) => e.code === 'REASON_REQUIRED', 'variance needs a reason');
  assert.equal((await db.prisma.vanStock.findFirst({ where: { salesmanId: sm.row.id, productId: p.id } })).quantity, 20, 'nothing posted by the failed approval');

  const results = await settle([settlementService.approveSettlement(draft.id, supervisorUser, { varianceReason: 'two cartons lost, driver statement attached' }), settlementService.approveSettlement(draft.id, supervisorUser, { varianceReason: 'again' })]);
  assert.equal(okCount(results), 1, 'a settlement can be completed only once');
  const rejected = results.find((r) => r.status === 'rejected');
  assert.ok(['SETTLEMENT_LOCKED', 'SETTLEMENT_ERROR'].includes(rejected.reason.code) || rejected.reason.statusCode === 409);

  assert.equal((await db.prisma.vanStock.findFirst({ where: { salesmanId: sm.row.id, productId: p.id } })).quantity, 15, 'van now holds exactly the good count');
  assert.equal(await db.prisma.warehouseStock.findFirst({ where: { warehouseId: wh.id, productId: p.id, stockStatus: 'DAMAGED' } }).then((r) => r.quantity), 2);
  assert.equal(await db.prisma.warehouseStock.findFirst({ where: { warehouseId: wh.id, productId: p.id, stockStatus: 'EXPIRED' } }).then((r) => r.quantity), 1);
  assert.equal(await master(p.id), 70, 'damaged/expired never count as sellable');
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id })).drift, []);
  const acts = await audits('Settlement', draft.id);
  assert.deepEqual(acts, ['SETTLEMENT_CREATED', 'SETTLEMENT_SUBMITTED', 'SETTLEMENT_APPROVED']);
  await assert.rejects(settlementService.updateSettlement(draft.id, { inventoryItems: [] }, adminUser), (e) => e.code === 'SETTLEMENT_LOCKED');
});

test('settlement re-count after rejection replaces the pending reconciliation', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct();
  const sm = await mkUser('SALESMAN'); await db.prisma.van.create({ data: { plateNumber: uniq('V'), salesmanId: sm.row.id } });
  await grn(wh.id, p.id, 10);
  await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.row.id, productId: p.id, quantity: 10, warehouseId: wh.id, createdById: adminUser.userId }, tx));
  const s1 = await settlementService.createSettlement({ inventoryItems: [{ productId: p.id, closingCount: 7 }] }, sm.ctx);
  await settlementService.submitSettlement(s1.id, sm.ctx);
  await settlementService.rejectSettlement(s1.id, { reason: 'recount please' }, supervisorUser);
  const s2 = await settlementService.updateSettlement(s1.id, { inventoryItems: [{ productId: p.id, closingCount: 10 }] }, sm.ctx);
  assert.equal(s2.inventoryItems[0].variance, 0);
  assert.equal(await db.prisma.stockReconciliation.count({ where: { salesmanId: sm.row.id } }), 1, 'old pending reconciliation discarded');
  await settlementService.submitSettlement(s1.id, sm.ctx);
  await settlementService.approveSettlement(s1.id, officeUser, {});
  assert.equal(await db.prisma.vanStock.findFirst({ where: { salesmanId: sm.row.id, productId: p.id } }).then((r) => r.quantity), 10);
});

/* ================================================================ M3.3 opening balances */
test('opening balances: CSV import template, validation, maker-checker, identifiable ledger entries, idempotent posting, valuation', async () => {
  const wh = await mkWarehouse(); const a = await mkProduct({ cost: 4 }); const b = await mkProduct();
  assert.match(openings.csvTemplate(), /^item_code,quantity,batch_number,expiry_date,unit_cost,stock_status/);
  await assert.rejects(openings.create({ kind: 'WAREHOUSE', warehouseId: wh.id, csv: `item_code,quantity\n${a.itemCode},5` }, warehouseUser), (e) => e.code === 'REFERENCE_REQUIRED');
  await assert.rejects(openings.create({ kind: 'WAREHOUSE', warehouseId: wh.id, reference: 'SHEET-1', csv: `item_code,quantity,expiry_date\nNOPE,5,\n${a.itemCode},-1,\n${b.itemCode},3,2020-01-01` }, warehouseUser), (e) => e.code === 'IMPORT_INVALID' && e.details.errors.length === 3);

  const csv = `item_code,quantity,batch_number,expiry_date,unit_cost,stock_status\n${a.itemCode},100,B-1,${days(200).toISOString().slice(0, 10)},4.50,SALEABLE\n${a.itemCode},6,B-1,${days(200).toISOString().slice(0, 10)},4.50,DAMAGED\n${b.itemCode},40,,,12,SALEABLE\n`;
  const doc = await openings.create({ kind: 'WAREHOUSE', warehouseId: wh.id, reference: 'STOCKTAKE-2026-11', csv }, warehouseUser);
  assert.equal(doc.status, 'DRAFT'); assert.equal(Number(doc.totalValue), 100 * 4.5 + 6 * 4.5 + 40 * 12);
  await assert.rejects(openings.approve(doc.id, adminUser), (e) => e.code === 'INVALID_STATE', 'must be submitted first');
  await openings.submit(doc.id, warehouseUser);
  await assert.rejects(openings.approve(doc.id, warehouseUser), (e) => e.statusCode === 403, 'maker cannot approve own document');
  const results = await settle([openings.approve(doc.id, officeUser), openings.approve(doc.id, adminUser)]);
  assert.equal(okCount(results), 1, 'posting is idempotent under concurrency');

  const entries = await db.prisma.stockLedger.findMany({ where: { referenceType: 'OPENING_BALANCE', referenceId: doc.id } });
  assert.equal(entries.length, 3); assert.ok(entries.every((e) => e.movementType === 'OPENING_BALANCE' && e.fromLocation === 'OPENING' && e.idempotencyKey.startsWith(`OPENING:${doc.id}:`)));
  assert.equal(await master(a.id), 100, 'only saleable counts in the master'); assert.equal(await master(b.id), 40);
  assert.equal(await db.prisma.warehouseStock.findFirst({ where: { warehouseId: wh.id, productId: a.id, stockStatus: 'DAMAGED' } }).then((r) => r.quantity), 6);
  await assert.rejects(openings.approve(doc.id, officeUser), (e) => e.code === 'ALREADY_POSTED');
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: a.id })).drift, []);
  assert.ok((await audits('OpeningBalance', doc.id)).includes('OPENING_BALANCE_POSTED'));

  // existing stock: NEW_ONLY refuses, ALIGN (admin) posts only the difference
  const again = await openings.create({ kind: 'WAREHOUSE', warehouseId: wh.id, reference: 'SHEET-2', lines: [{ productId: b.id, quantity: 35 }] }, warehouseUser);
  await openings.submit(again.id, warehouseUser);
  await assert.rejects(openings.approve(again.id, officeUser), (e) => e.code === 'OPENING_EXISTS');
  const align = await openings.create({ kind: 'WAREHOUSE', warehouseId: wh.id, reference: 'SHEET-3', mode: 'ALIGN', lines: [{ productId: b.id, quantity: 35 }] }, warehouseUser);
  await openings.submit(align.id, warehouseUser);
  await assert.rejects(openings.approve(align.id, officeUser), (e) => e.code === 'ADMIN_REQUIRED');
  await openings.approve(align.id, adminUser);
  assert.equal(await master(b.id), 35);
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: b.id })).drift, []);
});

test('van opening balance becomes the first reconciliation opening', async () => {
  const p = await mkProduct(); const sm = await mkUser('SALESMAN'); await db.prisma.van.create({ data: { plateNumber: uniq('V'), salesmanId: sm.row.id } });
  const doc = await openings.create({ kind: 'VAN', salesmanId: sm.row.id, reference: 'VAN-OPEN-1', lines: [{ productId: p.id, quantity: 25 }] }, warehouseUser);
  await openings.submit(doc.id, warehouseUser); await openings.approve(doc.id, adminUser);
  assert.equal(await db.prisma.vanStock.findFirst({ where: { salesmanId: sm.row.id, productId: p.id } }).then((r) => r.quantity), 25);
  const rec = await ledger.createReconciliation({ salesmanId: sm.row.id, items: [{ productId: p.id, physicalClosingStock: 25 }] }, adminUser);
  assert.equal(rec.items[0].adjustmentsNet, 25, 'opening balance shows as an identifiable adjustment-type inflow'); assert.equal(rec.items[0].variance, 0);
});

/* ================================================================ M3.4 financial completion */
test('VAT: exclusive and inclusive pricing, half-up rounding, zero-rated and exempt lines', () => {
  const ex = vat.calculateLine({ quantity: 3, unitPrice: 10.1, vatClass: 'STANDARD5' });
  assert.deepEqual([ex.totalExVat, ex.vatAmount, ex.totalIncVat], [30.3, 1.52, 31.82]);
  const inc = vat.calculateLine({ quantity: 1, unitPrice: 105, vatClass: 'STANDARD5', vatInclusive: true });
  assert.deepEqual([inc.totalExVat, inc.vatAmount, inc.totalIncVat], [100, 5, 105]);
  const odd = vat.calculateLine({ quantity: 1, unitPrice: 9.99, vatClass: 'STANDARD5', vatInclusive: true });
  assert.equal(odd.totalExVat + odd.vatAmount, 9.99, 'inclusive split always adds back to the shelf price');
  assert.equal(vat.roundCurrency(1.005), 1.01); assert.equal(vat.roundCurrency(2.675), 2.68); assert.equal(vat.roundCurrency(0.1 + 0.2), 0.3);
  const mixed = vat.calculateInvoice([{ quantity: 2, unitPrice: 10, vatClass: 'STANDARD5' }, { quantity: 1, unitPrice: 7, vatClass: 'ZERO' }, { quantity: 1, unitPrice: 3, vatClass: 'EXEMPT' }]);
  assert.deepEqual([mixed.subtotal, mixed.taxTotal, mixed.grandTotal], [30, 1, 31]);
  assert.deepEqual(mixed.vatBreakdown, { '5.00%': 1, '0.00%': 0 });
});

test('VAT: invoice-level and item-level discounts reduce the taxable amount; shares add up exactly', () => {
  const lines = [{ quantity: 1, unitPrice: 10 }, { quantity: 1, unitPrice: 10 }, { quantity: 1, unitPrice: 10 }];
  const shares = vat.allocateInvoiceDiscount([10, 10, 10], 1);
  assert.equal(vat.roundCurrency(shares.reduce((a, b) => a + b, 0)), 1);
  const inv = vat.calculateInvoice(lines, { invoiceDiscount: 1 });
  // VAT is rounded per line (9.66 -> 0.48, 9.67 -> 0.48 twice) and summed: 1.44, not 29 x 5% = 1.45
  assert.equal(inv.subtotal, 29); assert.equal(inv.taxTotal, 1.44); assert.equal(inv.grandTotal, 30.44); assert.equal(inv.invoiceDiscount, 1);
  const both = vat.calculateInvoice([{ quantity: 2, unitPrice: 50, discount: 10 }, { quantity: 1, unitPrice: 20 }], { invoiceDiscount: 12 });
  assert.equal(both.subtotal, 98); assert.equal(both.taxTotal, 4.9); assert.equal(both.grandTotal, 102.9);
  const capped = vat.calculateInvoice([{ quantity: 1, unitPrice: 5 }], { invoiceDiscount: 100 });
  assert.equal(capped.grandTotal, 0, 'discount cannot exceed the invoice value');
  const incl = vat.calculateInvoice([{ quantity: 1, unitPrice: 105 }], { vatInclusive: true, invoiceDiscount: 10.5 });
  assert.deepEqual([incl.subtotal, incl.taxTotal, incl.grandTotal], [90, 4.5, 94.5]);
});

test('invoice from order honours item and invoice discounts; header totals equal the sum of the lines', async () => {
  const wh = await mkWarehouse(); const a = await mkProduct({ price: 50 }); const b = await mkProduct({ price: 20 }); const t = await mkTerritory(wh.id); const c = await mkCustomer(t.id);
  await grn(wh.id, a.id, 50); await grn(wh.id, b.id, 50);
  const order = await officeOrder(c.id, [[a, 2, 50, 10], [b, 1, 20, 0]], { invoice_discount: 12 });
  const invoice = await invoiceService.createInvoiceForOrder(order.id);
  assert.equal(Number(invoice.subtotal), 98); assert.equal(Number(invoice.taxTotal), 4.9); assert.equal(Number(invoice.grandTotal), 102.9);
  const items = await db.prisma.invoiceItem.findMany({ where: { invoiceId: invoice.id } });
  assert.equal(vat.roundCurrency(items.reduce((s, i) => s + Number(i.total), 0)), 102.9);
  assert.equal(vat.roundCurrency(items.reduce((s, i) => s + Number(i.tax), 0)), 4.9);
  assert.equal(await master(a.id), 50, 'invoicing leaves stock alone');
});

async function mkInvoice(customer, total, extra = {}) {
  const order = await db.prisma.order.create({ data: { customerId: customer.id, orderNumber: uniq('O'), totalAmount: total, ...extra } });
  return db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: uniq('I'), subtotal: total, grandTotal: total } });
}
const mkCreditNote = (customer, invoice, total) => db.prisma.creditNote.create({ data: { number: uniq('CNX'), customerId: customer.id, originalInvoiceId: invoice?.id || null, totalExVat: total, totalIncVat: total, status: 'Pending Approval' } });
const invStatus = async (id) => (await db.prisma.invoice.findUnique({ where: { id } })).status;

test('credit note approval settles the original invoice; excess stays as customer credit and can be applied elsewhere; no over-application', async () => {
  const c = await mkCustomer(null); const inv1 = await mkInvoice(c, 100); const inv2 = await mkInvoice(c, 80);
  const cn = await mkCreditNote(c, inv1, 130);
  await noteLifecycle.updateNoteStatus('creditNote', cn.id, 'Approved', officeUser);
  assert.equal(await invStatus(inv1.id), 'PAID', 'invoice settled by the credit note (capped at its balance)');
  let bal = await receivables.getCustomerBalance(c.id);
  assert.equal(bal.invoiceOutstanding, 80); assert.equal(bal.unappliedCreditNotes, 30); assert.equal(bal.netBalance, 50);
  await assert.rejects(noteLifecycle.updateNoteStatus('creditNote', cn.id, 'Approved', officeUser), (e) => e.code === 'INVALID_STATE', 'cannot approve twice');
  await assert.rejects(noteLifecycle.updateNoteStatus('creditNote', cn.id, 'Cancelled', officeUser), (e) => e.code === 'NOTE_IN_USE');
  await assert.rejects(noteLifecycle.applyCreditNote(cn.id, [{ invoice_id: inv2.id, amount: 31 }], officeUser), (e) => e.code === 'EXCEEDS_UNAPPLIED');
  await noteLifecycle.applyCreditNote(cn.id, [{ invoice_id: inv2.id, amount: 30 }], officeUser);
  assert.equal(await invStatus(inv2.id), 'PARTIALLY_PAID');
  bal = await receivables.getCustomerBalance(c.id);
  assert.equal(bal.invoiceOutstanding, 50); assert.equal(bal.unappliedCreditNotes, 0); assert.equal(bal.netBalance, 50);
  await assert.rejects(noteLifecycle.applyCreditNote(cn.id, [{ invoice_id: inv2.id, amount: 1 }], officeUser), (e) => e.code === 'EXCEEDS_UNAPPLIED');
  const other = await mkCustomer(null); const foreign = await mkInvoice(other, 10);
  const cn2 = await mkCreditNote(c, null, 10); await noteLifecycle.updateNoteStatus('creditNote', cn2.id, 'Approved', officeUser);
  await assert.rejects(noteLifecycle.applyCreditNote(cn2.id, [{ invoice_id: foreign.id, amount: 10 }], officeUser), (e) => e.code === 'CUSTOMER_MISMATCH');
  assert.equal((await receivables.reconcileCustomers(c.id)).ok, true);
  assert.ok((await audits('CreditNote', cn.id)).includes('CREDIT_NOTE_APPROVED'));
  const racing = await mkCreditNote(c, inv2, 40);
  const results = await settle([noteLifecycle.updateNoteStatus('creditNote', racing.id, 'Approved', officeUser), noteLifecycle.updateNoteStatus('creditNote', racing.id, 'Approved', officeUser)]);
  assert.equal(okCount(results), 1);
  assert.equal(await db.prisma.creditNoteAllocation.count({ where: { creditNoteId: racing.id } }), 1);
});

test('sales return -> inspection -> credit note: stock and receivables move together and stay consistent', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const t = await mkTerritory(wh.id); const c = await mkCustomer(t.id);
  await grn(wh.id, p.id, 20);
  const order = await officeOrder(c.id, [[p, 10]]);
  await fulfillment.pick(order.id, {}, warehouseUser); const out = await fulfillment.deliver(order.id, {}, warehouseUser);
  const invoiceId = out.invoice.id;
  assert.equal(Number(out.invoice.grandTotal), 105);
  assert.equal(await master(p.id), 10);

  const ret = await returnService.createSalesReturn({ customer_id: c.id, invoice_id: invoiceId, items: [{ product_id: p.id, quantity: 4 }] }, adminUser);
  const approved = await inventory.approveSalesReturn(ret.id, 'APPROVED', adminUser);
  assert.equal(await master(p.id), 10, 'no stock before inspection'); assert.equal(await invStatus(invoiceId), 'OPEN', 'credit note still pending');
  await noteLifecycle.updateNoteStatus('creditNote', approved.creditNote.id, 'Approved', officeUser);
  const cn = await db.prisma.creditNote.findUnique({ where: { id: approved.creditNote.id } });
  assert.equal(Number(cn.totalIncVat), 42);
  assert.equal(await invStatus(invoiceId), 'PARTIALLY_PAID');
  await inventory.inspectSalesReturn(ret.id, { warehouseId: wh.id, items: [{ returnItemId: ret.items[0].id, saleableQty: 3, damagedQty: 1 }] }, adminUser);
  assert.equal(await master(p.id), 13);
  const bal = await receivables.getCustomerBalance(c.id);
  assert.equal(bal.invoiceOutstanding, 63); assert.equal(bal.netBalance, 63);
  assert.equal((await receivables.reconcileCustomers(c.id)).ok, true);
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id })).drift, []);
});

test('bounced cheque with bank charges raises a debit note that is collected like any receivable; balances reconcile', async () => {
  const c = await mkCustomer(null); const inv = await mkInvoice(c, 200);
  const pdc = await pdcService.receive({ customer_id: c.id, cheque_no: uniq('CH'), bank_name: 'ENBD', amount: 200, due_date: days(-1).toISOString(), allocations: [{ invoice_id: inv.id, amount: 200 }] }, adminUser);
  await pdcService.deposit(pdc.id, {}, adminUser); await pdcService.realize(pdc.id, adminUser);
  assert.equal(await invStatus(inv.id), 'PAID');
  const out = await pdcService.bounce(pdc.id, { reason: 'insufficient funds', charges: 105 }, adminUser);
  assert.equal(await invStatus(inv.id), 'OPEN', 'invoice reopened');
  const dn = await db.prisma.debitNote.findUnique({ where: { id: out.pdc.bounceDebitNoteId }, include: { lines: true } });
  assert.equal(Number(dn.totalIncVat), 105); assert.equal(dn.status, 'Approved'); assert.equal(Number(dn.totalVat), 0);
  let bal = await receivables.getCustomerBalance(c.id);
  assert.equal(bal.invoiceOutstanding, 200); assert.equal(bal.debitNotesOutstanding, 105); assert.equal(bal.netBalance, 305);

  const receipt = await collectionService.createCollection({ customer_id: c.id, method: 'CASH', amount: 305 }, adminUser);
  const row = await db.prisma.collection.findFirst({ where: { customerId: c.id, invoiceId: null, deletedAt: null } });
  await collectionService.applyOnAccount(row.id, { allocations: [{ invoice_id: inv.id, amount: 200 }, { debit_note_id: dn.id, amount: 105 }] }, adminUser);
  await assert.rejects(collectionService.applyOnAccount(row.id, { allocations: [{ debit_note_id: dn.id, amount: 1 }] }, adminUser), (e) => e.code === 'EXCEEDS_UNAPPLIED');
  bal = await receivables.getCustomerBalance(c.id);
  assert.equal(bal.netBalance, 0); assert.equal(bal.debitNotesOutstanding, 0); assert.equal(receipt.receipt.onAccount, 305);
  assert.equal(await invStatus(inv.id), 'PAID');
  assert.equal((await receivables.reconcileCustomers(c.id)).ok, true);
  assert.deepEqual((await audits('DebitNote', dn.id)), ['DEBIT_NOTE_CREATED_FOR_BOUNCE']);
});

test('debit note lifecycle is a state machine (no re-approval of cancelled notes)', async () => {
  const c = await mkCustomer(null);
  const dn = await db.prisma.debitNote.create({ data: { number: uniq('DNX'), customerId: c.id, totalExVat: 50, totalIncVat: 52.5, totalVat: 2.5, status: 'Pending Approval' } });
  await noteLifecycle.updateNoteStatus('debitNote', dn.id, 'Cancelled', officeUser);
  await assert.rejects(noteLifecycle.updateNoteStatus('debitNote', dn.id, 'Approved', officeUser), (e) => e.code === 'INVALID_STATE');
  assert.equal((await receivables.getCustomerBalance(c.id)).debitNotesOutstanding, 0, 'cancelled notes never reach the balance');
});

test('receivables reconciliation detects tampering (invoice status out of line with what was settled)', async () => {
  const c = await mkCustomer(null); const inv = await mkInvoice(c, 100);
  await collectionService.createCollection({ customer_id: c.id, invoice_id: inv.id, method: 'CASH', amount: 100 }, adminUser);
  assert.equal((await receivables.reconcileCustomers(c.id)).ok, true);
  await db.prisma.invoice.update({ where: { id: inv.id }, data: { status: 'OPEN' } });
  const bad = await receivables.reconcileCustomers(c.id);
  assert.equal(bad.ok, false); assert.equal(bad.violations[0].type, 'INVOICE_STATUS_MISMATCH');
});
