/**
 * M2 inventory integrity tests (integration, run against a disposable Postgres with migrations applied).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const ledger = require('./services/stockLedgerService');
const inventory = require('./services/inventoryService');
const orderService = require('./services/orderService');
const returnService = require('./services/returnService');

const { loc } = ledger;
const run = `inv${Date.now()}`;
let seq = 0;
let admin;
let adminUser;
let checkerUser; // supervisor: approves counts recorded by someone else (maker-checker)
let office; // second approver (maker-checker)
let officeUser;

const uniq = (p) => `${run}-${p}${++seq}`;
const days = (n) => new Date(Date.now() + n * 86400000);

test.before(async () => {
  await db.initializeData(); // M4.3D: wait for the default series/settings before this file seeds overlapping series
  admin = await db.prisma.user.create({ data: { email: `${uniq('admin')}@example.com`, password: 'x', name: 'Admin', role: 'ADMIN' } });
  office = await db.prisma.user.create({ data: { email: `${uniq('acct')}@example.com`, password: 'x', name: 'Accountant', role: 'ACCOUNTANT' } });
  adminUser = { userId: admin.id, role: 'ADMIN' };
  const checker = await db.prisma.user.create({ data: { email: `${run}-checker@example.com`, password: 'x', name: 'Checker', role: 'SUPERVISOR' } });
  checkerUser = { userId: checker.id, role: 'SUPERVISOR' };
  officeUser = { userId: office.id, role: 'ACCOUNTANT' };
  for (const [type, prefix] of [['SO', 'SO-'], ['CN', 'CN-'], ['ST', 'ST-']]) {
    await db.prisma.documentSeries.upsert({
      where: { type_branch_active: { type, branch: 'MAIN', active: true } }, update: {},
      create: { type, branch: 'MAIN', prefix, padding: 5, nextNo: 1, active: true }
    });
  }
});
test.after(async () => { await db.prisma.$disconnect(); });

/* ---- fixtures ---- */
const mkProduct = (extra = {}) => db.prisma.product.create({ data: { itemCode: uniq('P'), name: `Prod ${seq}`, price: 10, stockQuantity: 0, ...extra } });
const mkWarehouse = () => db.prisma.warehouse.create({ data: { name: uniq('WH') } });
async function mkSalesman(withVan = true) {
  const user = await db.prisma.user.create({ data: { email: `${uniq('sm')}@example.com`, password: 'x', name: 'Salesman', role: 'SALESMAN' } });
  if (withVan) await db.prisma.van.create({ data: { plateNumber: uniq('VAN'), salesmanId: user.id } });
  return { user, ctx: { userId: user.id, role: 'SALESMAN' } };
}
const grn = (warehouseId, productId, quantity, extra = {}) =>
  inventory.postGrn({ warehouseId, items: [{ productId, quantity, ...extra }] }, adminUser);
const whQty = async (warehouseId, productId, status = 'SALEABLE', batchKey) =>
  (await db.prisma.warehouseStock.findMany({ where: { warehouseId, productId, stockStatus: status, ...(batchKey ? { batchKey } : {}) } })).reduce((s, r) => s + r.quantity, 0);
const vanQty = async (salesmanId, productId) =>
  (await db.prisma.vanStock.findMany({ where: { salesmanId, productId } })).reduce((s, r) => s + r.quantity, 0);
const master = async (productId) => (await db.prisma.product.findUnique({ where: { id: productId } })).stockQuantity;
const audits = async (entity, entityId) => (await db.prisma.auditLog.findMany({ where: { entity, entityId }, orderBy: { id: 'asc' } })).map((a) => a.action);
const settle = (promises) => Promise.allSettled(promises);
const okCount = (results) => results.filter((r) => r.status === 'fulfilled').length;
const rejectedWith = (results, code) => results.filter((r) => r.status === 'rejected' && r.reason.code === code).length;

/* ================================================================ GRN */
test('GRN: receives into warehouse batch, updates master, is idempotent, audited', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct();
  const cid = uniq('crid');
  const first = await inventory.postGrn({ warehouseId: wh.id, clientRequestId: cid, items: [{ productId: p.id, quantity: 40, batchNumber: 'B1', expiryDate: days(90) }] }, adminUser);
  const replay = await inventory.postGrn({ warehouseId: wh.id, clientRequestId: cid, items: [{ productId: p.id, quantity: 40, batchNumber: 'B1', expiryDate: days(90) }] }, adminUser);
  assert.equal(replay.id, first.id);
  assert.equal(await whQty(wh.id, p.id), 40, 'replay must not double the stock');
  assert.equal(await master(p.id), 40);
  const entries = await db.prisma.stockLedger.findMany({ where: { referenceType: 'GRN', referenceId: first.id } });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].fromLocation, 'SUPPLIER'); assert.equal(entries[0].toLocation, loc.wh(wh.id));
  assert.equal(entries[0].createdById, admin.id);
  assert.ok((await audits('Grn', first.id)).includes('GRN_POSTED'));
});

test('GRN: purchase-order receipt tracks received qty, rejects over-receipt and expired goods', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct();
  const supplier = await db.prisma.supplier.create({ data: { name: uniq('SUP') } });
  const po = await db.prisma.purchaseOrder.create({ data: { poNumber: uniq('PO'), supplierId: supplier.id, totalAmount: 100, items: { create: [{ productId: p.id, quantity: 10, unitCost: 5, totalCost: 50 }] } } });
  await inventory.postGrn({ warehouseId: wh.id, purchaseOrderId: po.id, items: [{ productId: p.id, quantity: 6 }] }, adminUser);
  assert.equal((await db.prisma.purchaseOrder.findUnique({ where: { id: po.id } })).status, 'PARTIALLY_RECEIVED');
  await assert.rejects(inventory.postGrn({ warehouseId: wh.id, purchaseOrderId: po.id, items: [{ productId: p.id, quantity: 5 }] }, adminUser), (e) => e.code === 'OVER_RECEIPT');
  assert.equal(await whQty(wh.id, p.id), 6, 'failed over-receipt must roll back completely');
  await inventory.postGrn({ warehouseId: wh.id, purchaseOrderId: po.id, items: [{ productId: p.id, quantity: 4 }] }, adminUser);
  assert.equal((await db.prisma.purchaseOrder.findUnique({ where: { id: po.id } })).status, 'RECEIVED');
  await assert.rejects(grn(wh.id, p.id, 1, { batchNumber: 'OLD', expiryDate: days(-3) }), (e) => e.code === 'EXPIRED_BATCH');
});

/* ================================================================ duplicates, insufficient stock, concurrency */
test('duplicate movement: same idempotency key posts once and the failed attempt changes nothing', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const sm = await mkSalesman();
  await grn(wh.id, p.id, 20);
  const key = uniq('KEY');
  const load = () => db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.user.id, productId: p.id, quantity: 5, warehouseId: wh.id, referenceType: 'T', referenceId: key, idempotencyKey: key, createdById: admin.id }, tx));
  await load();
  await assert.rejects(load(), (e) => e.code === 'DUPLICATE_MOVEMENT');
  assert.equal(await whQty(wh.id, p.id), 15); assert.equal(await vanQty(sm.user.id, p.id), 5); assert.equal(await master(p.id), 15);
});

test('insufficient inventory: load fails atomically (no partial effects)', async () => {
  const wh = await mkWarehouse(); const a = await mkProduct(); const b = await mkProduct(); const sm = await mkSalesman();
  await grn(wh.id, a.id, 10); await grn(wh.id, b.id, 2);
  await assert.rejects(db.prisma.$transaction(async (tx) => {
    await ledger.loadVanStock({ salesmanId: sm.user.id, productId: a.id, quantity: 10, warehouseId: wh.id, createdById: admin.id }, tx); // succeeds...
    await ledger.loadVanStock({ salesmanId: sm.user.id, productId: b.id, quantity: 3, warehouseId: wh.id, createdById: admin.id }, tx); // ...then this fails
  }), (e) => e.code === 'INSUFFICIENT_STOCK');
  assert.equal(await whQty(wh.id, a.id), 10, 'first item must be rolled back');
  assert.equal(await vanQty(sm.user.id, a.id), 0);
  assert.equal(await master(a.id), 10);
  assert.equal(await db.prisma.stockLedger.count({ where: { productId: a.id, movementType: 'VAN_LOAD' } }), 0);
});

test('concurrent deductions: 10 units, 6 parallel loads of 3 -> exactly 3 succeed, nothing negative', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const sm = await mkSalesman();
  await grn(wh.id, p.id, 10);
  const results = await settle(Array.from({ length: 6 }, () =>
    db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.user.id, productId: p.id, quantity: 3, warehouseId: wh.id, createdById: admin.id }, tx))));
  assert.equal(okCount(results), 3);
  assert.equal(await whQty(wh.id, p.id), 1); assert.equal(await vanQty(sm.user.id, p.id), 9); assert.equal(await master(p.id), 1);
});

test('FEFO: earliest-expiry batch is issued first and expired batches are never issued as saleable', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const sm = await mkSalesman();
  await grn(wh.id, p.id, 5, { batchNumber: 'LATE', expiryDate: days(200) });
  await grn(wh.id, p.id, 5, { batchNumber: 'SOON', expiryDate: days(10) });
  // an already-expired batch that entered stock earlier (simulate batch that expired in the warehouse)
  await db.prisma.warehouseStock.create({ data: { warehouseId: wh.id, productId: p.id, batchKey: 'OLD', batchNumber: 'OLD', expiryDate: days(-5), quantity: 50 } });
  await db.prisma.product.update({ where: { id: p.id }, data: { stockQuantity: { increment: 50 } } });
  await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.user.id, productId: p.id, quantity: 7, warehouseId: wh.id, createdById: admin.id }, tx));
  assert.equal(await whQty(wh.id, p.id, 'SALEABLE', 'SOON'), 0);
  assert.equal(await whQty(wh.id, p.id, 'SALEABLE', 'LATE'), 3);
  assert.equal(await whQty(wh.id, p.id, 'SALEABLE', 'OLD'), 50, 'expired batch untouched');
  await assert.rejects(db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.user.id, productId: p.id, quantity: 4, warehouseId: wh.id, createdById: admin.id }, tx)), (e) => e.code === 'INSUFFICIENT_STOCK');
  await assert.rejects(db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.user.id, productId: p.id, quantity: 1, batchKey: 'OLD', warehouseId: wh.id, createdById: admin.id }, tx)), (e) => e.code === 'EXPIRED_BATCH');
});

/* ================================================================ load request workflow */
test('load request: request -> approve -> issue; requested/approved/issued tracked; no replay or skipping', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const sm = await mkSalesman();
  await grn(wh.id, p.id, 30);
  const lr = await inventory.createLoadRequest({ items: [{ productId: p.id, quantity: 12 }] }, sm.ctx);
  await assert.rejects(inventory.issueLoadRequest(lr.id, { warehouseId: wh.id }, adminUser), (e) => e.code === 'INVALID_STATE');
  await assert.rejects(inventory.approveLoadRequest(lr.id, { items: [{ id: lr.items[0].id, approvedQty: 13 }] }, officeUser), (e) => e.code === 'EXCEEDS_REQUEST');
  const approved = await inventory.approveLoadRequest(lr.id, { items: [{ id: lr.items[0].id, approvedQty: 10 }], warehouseId: wh.id }, officeUser);
  assert.equal(approved.status, 'APPROVED'); assert.equal(approved.items[0].approvedQty, 10);
  assert.equal(await vanQty(sm.user.id, p.id), 0, 'approval alone must not move stock');
  await assert.rejects(inventory.approveLoadRequest(lr.id, {}, officeUser), (e) => e.code === 'INVALID_STATE');

  const results = await settle([inventory.issueLoadRequest(lr.id, {}, adminUser), inventory.issueLoadRequest(lr.id, {}, adminUser)]);
  assert.equal(okCount(results), 1, 'two concurrent issues: exactly one wins');
  assert.equal(await vanQty(sm.user.id, p.id), 10); assert.equal(await whQty(wh.id, p.id), 20); assert.equal(await master(p.id), 20);
  const done = await db.prisma.loadRequest.findUnique({ where: { id: lr.id }, include: { items: true } });
  assert.equal(done.status, 'LOADED'); assert.equal(done.items[0].issuedQty, 10);
  await assert.rejects(inventory.issueLoadRequest(lr.id, {}, adminUser), (e) => e.code === 'INVALID_STATE');
  assert.deepEqual(await audits('LoadRequest', lr.id), ['LOAD_REQUESTED', 'LOAD_APPROVED', 'VAN_LOADED']);
});

/* ================================================================ warehouse transfers */
async function transferFixture(qtyA = 20, qtyB = 5) {
  const src = await mkWarehouse(); const dst = await mkWarehouse(); const a = await mkProduct(); const b = await mkProduct();
  await grn(src.id, a.id, qtyA, { batchNumber: 'T1', expiryDate: days(100) }); await grn(src.id, b.id, qtyB);
  return { src, dst, a, b };
}

test('warehouse transfer: approve (maker-checker) -> dispatch -> partial receive -> resolve; units conserved', async () => {
  const { src, dst, a } = await transferFixture();
  const t = await inventory.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: a.id, quantity: 10 }] }, officeUser);
  await assert.rejects(inventory.approveWarehouseTransfer(t.id, officeUser), (e) => e.code === 'SELF_APPROVAL');
  await assert.rejects(inventory.dispatchWarehouseTransfer(t.id, adminUser), (e) => e.code === 'INVALID_STATE', 'cannot dispatch before approval');
  await inventory.approveWarehouseTransfer(t.id, adminUser);
  await inventory.dispatchWarehouseTransfer(t.id, adminUser);
  assert.equal(await whQty(src.id, a.id), 10, 'source reduced at dispatch'); assert.equal(await whQty(dst.id, a.id), 0, 'nothing at target until received');
  await assert.rejects(inventory.dispatchWarehouseTransfer(t.id, adminUser), (e) => e.code === 'INVALID_STATE');

  const item = (await db.prisma.stockTransferItem.findMany({ where: { stockTransferId: t.id } }))[0];
  await assert.rejects(inventory.receiveWarehouseTransfer(t.id, { items: [{ itemId: item.id, receivedQty: 11 }] }, adminUser), (e) => e.code === 'OVER_RECEIPT');
  const partial = await inventory.receiveWarehouseTransfer(t.id, { items: [{ itemId: item.id, receivedQty: 7 }] }, adminUser);
  assert.equal(partial.status, 'PARTIALLY_RECEIVED'); assert.equal(partial.discrepancies[0].shortage, 3);
  await inventory.receiveWarehouseTransfer(t.id, { items: [{ itemId: item.id, receivedQty: 7 }] }, adminUser); // replay: no change
  assert.equal(await whQty(dst.id, a.id), 7, 'replaying a cumulative receipt must not add stock');
  await assert.rejects(inventory.resolveWarehouseTransfer(t.id, { action: 'RETURN_TO_SOURCE' }, adminUser), (e) => e.code === 'REASON_REQUIRED');
  const closed = await inventory.resolveWarehouseTransfer(t.id, { action: 'RETURN_TO_SOURCE', reason: 'short delivery, returned' }, adminUser);
  assert.equal(closed.status, 'CLOSED_WITH_VARIANCE');
  assert.equal(await whQty(src.id, a.id) + await whQty(dst.id, a.id), 20, 'no units created or lost');
  const integ = await ledger.verifyInventoryIntegrity(db.prisma, { productId: a.id });
  assert.deepEqual(integ.drift, []);
  assert.deepEqual((await audits('StockTransfer', t.id)).slice(0, 3), ['WH_TRANSFER_CREATED', 'WH_TRANSFER_APPROVED', 'WH_TRANSFER_DISPATCHED']);
});

test('warehouse transfer: full receipt closes as RECEIVED; write-off of shortage removes units with audit', async () => {
  const { src, dst, a } = await transferFixture();
  const t = await inventory.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: a.id, quantity: 8 }] }, officeUser);
  await inventory.approveWarehouseTransfer(t.id, adminUser); await inventory.dispatchWarehouseTransfer(t.id, adminUser);
  const received = await inventory.receiveWarehouseTransfer(t.id, {}, adminUser);
  assert.equal(received.status, 'RECEIVED'); assert.equal(await whQty(dst.id, a.id), 8);

  const t2 = await inventory.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: a.id, quantity: 4 }] }, officeUser);
  await inventory.approveWarehouseTransfer(t2.id, adminUser); await inventory.dispatchWarehouseTransfer(t2.id, adminUser);
  const it = (await db.prisma.stockTransferItem.findMany({ where: { stockTransferId: t2.id } }))[0];
  await inventory.receiveWarehouseTransfer(t2.id, { items: [{ itemId: it.id, receivedQty: 3 }] }, adminUser);
  await inventory.resolveWarehouseTransfer(t2.id, { action: 'WRITE_OFF', reason: 'carton lost in transit' }, adminUser);
  assert.equal(await whQty(src.id, a.id) + await whQty(dst.id, a.id), 19, 'exactly the written-off unit is gone');
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: a.id })).drift, []);
});

test('warehouse transfer: failed dispatch rolls back every line and leaves the transfer APPROVED', async () => {
  const { src, dst, a, b } = await transferFixture(20, 2);
  // M4.1: an impossible quantity is now refused at creation; the dispatch-time guard still protects against stock that
  // disappears between approval and dispatch (simulated by removing the second product's stock after approval).
  await assert.rejects(inventory.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: b.id, quantity: 9 }] }, officeUser), (e) => e.code === 'INSUFFICIENT_STOCK');
  const t = await inventory.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: a.id, quantity: 5 }, { productId: b.id, quantity: 2 }] }, officeUser);
  await inventory.approveWarehouseTransfer(t.id, adminUser);
  await db.prisma.warehouseStock.updateMany({ where: { warehouseId: src.id, productId: b.id }, data: { quantity: 0 } });
  await assert.rejects(inventory.dispatchWarehouseTransfer(t.id, adminUser), (e) => e.code === 'INSUFFICIENT_STOCK');
  assert.equal(await whQty(src.id, a.id), 20, 'line 1 must not be deducted'); assert.equal(await master(a.id), 20);
  assert.equal((await db.prisma.stockTransfer.findUnique({ where: { id: t.id } })).status, 'APPROVED');
  assert.equal(await db.prisma.stockLedger.count({ where: { referenceType: 'STOCK_TRANSFER', referenceId: t.id } }), 0);
});

test('warehouse transfer: concurrent dispatch/receive execute exactly once', async () => {
  const { src, dst, a } = await transferFixture();
  const t = await inventory.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: a.id, quantity: 6 }] }, officeUser);
  await inventory.approveWarehouseTransfer(t.id, adminUser);
  const d = await settle([inventory.dispatchWarehouseTransfer(t.id, adminUser), inventory.dispatchWarehouseTransfer(t.id, adminUser), inventory.dispatchWarehouseTransfer(t.id, adminUser)]);
  assert.equal(okCount(d), 1); assert.equal(await whQty(src.id, a.id), 14);
  const r = await settle([inventory.receiveWarehouseTransfer(t.id, {}, adminUser), inventory.receiveWarehouseTransfer(t.id, {}, adminUser)]);
  assert.equal(okCount(r), 1); assert.equal(await whQty(dst.id, a.id), 6);
});

/* ================================================================ van <-> van transfer */
test('van transfer: only APPROVED can complete, concurrent completes move stock once, audited', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const s1 = await mkSalesman(); const s2 = await mkSalesman();
  await grn(wh.id, p.id, 20);
  await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: s1.user.id, productId: p.id, quantity: 12, warehouseId: wh.id, createdById: admin.id }, tx));
  const t = await inventory.createVanTransfer({ toSalesmanId: s2.user.id, items: [{ productId: p.id, quantity: 5 }] }, s1.ctx);
  await assert.rejects(inventory.completeVanTransfer(t.id, adminUser), (e) => e.code === 'INVALID_STATE');
  await assert.rejects(inventory.decideVanTransfer(t.id, 'APPROVED', s1.ctx), (e) => e.code === 'SELF_APPROVAL');
  await inventory.decideVanTransfer(t.id, 'APPROVED', officeUser);
  const results = await settle([inventory.completeVanTransfer(t.id, adminUser), inventory.completeVanTransfer(t.id, adminUser), inventory.completeVanTransfer(t.id, adminUser)]);
  assert.equal(okCount(results), 1);
  assert.equal(await vanQty(s1.user.id, p.id), 7); assert.equal(await vanQty(s2.user.id, p.id), 5);
  assert.ok((await audits('VanTransfer', t.id)).includes('VAN_TRANSFER_COMPLETED'));
  // insufficient stock in source van
  const t2 = await inventory.createVanTransfer({ toSalesmanId: s2.user.id, items: [{ productId: p.id, quantity: 50 }] }, s1.ctx);
  await inventory.decideVanTransfer(t2.id, 'APPROVED', officeUser);
  await assert.rejects(inventory.completeVanTransfer(t2.id, adminUser), (e) => e.code === 'INSUFFICIENT_STOCK');
  assert.equal(await vanQty(s1.user.id, p.id), 7);
  assert.equal((await db.prisma.vanTransfer.findUnique({ where: { id: t2.id } })).status, 'APPROVED', 'failed completion must not change status');
});

/* ================================================================ sales and order cancellation */
async function mkCustomer() { return db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Cust' } }); }

test('sales: one order deducts van stock once (idempotency key), concurrent confirms safe, cancel restores stock', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const sm = await mkSalesman(); const c = await mkCustomer();
  await grn(wh.id, p.id, 20);
  await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.user.id, productId: p.id, quantity: 10, warehouseId: wh.id, createdById: admin.id }, tx));

  const pending = await orderService.createOrder({ customer_id: c.id, salesman_id: sm.user.id, order_type: 'VAN_SALE', status: 'PENDING', order_items: [{ product_id: p.id, quantity: 4, unit_price: 10 }] }, adminUser);
  const confirms = await settle([orderService.confirmOrder(pending.id, adminUser), orderService.confirmOrder(pending.id, adminUser), orderService.confirmOrder(pending.id, adminUser)]);
  assert.ok(okCount(confirms) >= 1);
  assert.equal(await vanQty(sm.user.id, p.id), 6, 'stock deducted exactly once despite concurrent confirms');
  assert.equal(await db.prisma.stockLedger.count({ where: { referenceType: 'ORDER', referenceId: pending.id, movementType: 'SALE' } }), 1);

  // the same order can never post a second sale, whatever path calls it
  await assert.rejects(db.prisma.$transaction((tx) => ledger.recordVanSale({ salesmanId: sm.user.id, orderId: pending.id, items: [{ productId: p.id, quantity: 4 }] }, {}, tx)), (e) => e.code === 'DUPLICATE_MOVEMENT');
  assert.equal(await vanQty(sm.user.id, p.id), 6);

  await orderService.cancelOrder(pending.id, adminUser, 'customer cancelled');
  assert.equal(await vanQty(sm.user.id, p.id), 10, 'cancelled order returns the units to the van');
  await orderService.cancelOrder(pending.id, adminUser, 'again'); // idempotent
  assert.equal(await vanQty(sm.user.id, p.id), 10);
  assert.ok((await audits('Order', pending.id)).includes('ORDER_CANCELLED'));
});

test('sales: insufficient van stock rejects the order and creates nothing', async () => {
  const p = await mkProduct(); const sm = await mkSalesman(); const c = await mkCustomer();
  await assert.rejects(orderService.createOrder({ customer_id: c.id, salesman_id: sm.user.id, status: 'CONFIRMED', order_items: [{ product_id: p.id, quantity: 1, unit_price: 10 }] }, adminUser));
  assert.equal(await db.prisma.order.count({ where: { customerId: c.id } }), 0);
});

/* ================================================================ returns */
async function invoicedFixture(qty = 10) {
  const wh = await mkWarehouse(); const p = await mkProduct(); const c = await mkCustomer();
  const order = await db.prisma.order.create({ data: { customerId: c.id, orderNumber: uniq('O'), totalAmount: qty * 10 } });
  const invoice = await db.prisma.invoice.create({
    data: { orderId: order.id, invoiceNo: uniq('I'), subtotal: qty * 10, taxTotal: qty * 0.5, grandTotal: qty * 10.5,
      invoiceItems: { create: [{ productId: p.id, qty, price: 10, discount: 0, tax: qty * 0.5, total: qty * 10.5 }] } }
  });
  await db.prisma.orderItem.create({ data: { orderId: order.id, productId: p.id, quantity: qty, unitPrice: 10, totalPrice: qty * 10 } });
  return { wh, p, c, invoice };
}

test('returns: invoice-linked, capped at invoiced quantity, approval creates credit note but does NOT restock', async () => {
  const { wh, p, c, invoice } = await invoicedFixture(10);
  const r1 = await returnService.createSalesReturn({ customer_id: c.id, invoice_id: invoice.id, items: [{ product_id: p.id, quantity: 6, condition: 'GOOD' }] }, adminUser);
  assert.equal(r1.invoiceId, invoice.id);
  await assert.rejects(returnService.createSalesReturn({ customer_id: c.id, invoice_id: invoice.id, items: [{ product_id: p.id, quantity: 5 }] }, adminUser), (e) => e.code === 'OVER_RETURN');
  const other = await mkCustomer();
  await assert.rejects(returnService.createSalesReturn({ customer_id: other.id, invoice_id: invoice.id, items: [{ product_id: p.id, quantity: 1 }] }, adminUser), (e) => e.code === 'INVOICE_CUSTOMER_MISMATCH');

  const approved = await inventory.approveSalesReturn(r1.id, 'APPROVED', adminUser);
  assert.equal(approved.status, 'APPROVED'); assert.ok(approved.creditNote.number);
  const cn = await db.prisma.creditNote.findUnique({ where: { id: approved.creditNote.id }, include: { lines: true } });
  assert.equal(cn.salesReturnId, r1.id); assert.equal(Number(cn.totalExVat), 60); assert.equal(Number(cn.totalVat), 3); assert.equal(Number(cn.totalIncVat), 63);
  assert.equal(await whQty(wh.id, p.id), 0); assert.equal(await master(p.id), 0, 'approval must not restore stock');
  await assert.rejects(inventory.approveSalesReturn(r1.id, 'APPROVED', adminUser), (e) => e.code === 'INVALID_STATE');
  assert.equal(await db.prisma.creditNote.count({ where: { salesReturnId: r1.id } }), 1, 'approving twice must not create a second credit note');
});

test('returns: inspection splits saleable / damaged / expired / rejected, once, with correct stock buckets', async () => {
  const { wh, p, c, invoice } = await invoicedFixture(20);
  const ret = await returnService.createSalesReturn({ customer_id: c.id, invoice_id: invoice.id, items: [{ product_id: p.id, quantity: 10 }] }, adminUser);
  await assert.rejects(inventory.inspectSalesReturn(ret.id, { warehouseId: wh.id, items: [] }, adminUser), (e) => e.code === 'INVALID_STATE', 'must be approved first');
  await inventory.approveSalesReturn(ret.id, 'APPROVED', adminUser);
  const item = ret.items[0];
  await assert.rejects(inventory.inspectSalesReturn(ret.id, { warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 5, damagedQty: 1 }] }, adminUser), (e) => e.code === 'QUANTITY_MISMATCH');
  await assert.rejects(inventory.inspectSalesReturn(ret.id, { warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 10, expiryDate: days(-2) }] }, adminUser), (e) => e.code === 'EXPIRED_BATCH');
  assert.equal(await whQty(wh.id, p.id), 0, 'rejected inspections leave no stock behind');

  await inventory.inspectSalesReturn(ret.id, { warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 5, damagedQty: 3, expiredQty: 1, rejectedQty: 1 }] }, adminUser);
  assert.equal(await whQty(wh.id, p.id, 'SALEABLE'), 5); assert.equal(await whQty(wh.id, p.id, 'DAMAGED'), 3); assert.equal(await whQty(wh.id, p.id, 'EXPIRED'), 1);
  assert.equal(await master(p.id), 5, 'only saleable units reach the sellable master total');
  await assert.rejects(inventory.inspectSalesReturn(ret.id, { warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 10 }] }, adminUser), (e) => e.code === 'ALREADY_INSPECTED' || e.code === 'INVALID_STATE');
  const done = await db.prisma.salesReturn.findUnique({ where: { id: ret.id } });
  assert.equal(done.status, 'COMPLETED'); assert.equal(done.inspectionStatus, 'INSPECTED');
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id })).drift, []);
  assert.ok((await audits('SalesReturn', ret.id)).includes('RETURN_INSPECTED'));
});

/* ================================================================ unload, adjustments, reversal */
test('unload: unsold stock returns to the warehouse by disposition; expired batch cannot be unloaded as saleable', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const sm = await mkSalesman();
  await grn(wh.id, p.id, 30, { batchNumber: 'U1', expiryDate: days(50) });
  await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.user.id, productId: p.id, quantity: 20, warehouseId: wh.id, createdById: admin.id }, tx));
  await assert.rejects(inventory.unloadVan({ warehouseId: wh.id, items: [{ productId: p.id, batchKey: 'U1', saleableQty: 21 }] }, sm.ctx), (e) => e.code === 'INSUFFICIENT_STOCK');
  const out = await inventory.unloadVan({ warehouseId: wh.id, items: [{ productId: p.id, batchKey: 'U1', saleableQty: 12, damagedQty: 2, expiredQty: 1 }] }, sm.ctx);
  assert.equal(out.entries.length, 3);
  assert.equal(await vanQty(sm.user.id, p.id), 5); assert.equal(await whQty(wh.id, p.id, 'SALEABLE'), 22);
  assert.equal(await whQty(wh.id, p.id, 'DAMAGED'), 2); assert.equal(await whQty(wh.id, p.id, 'EXPIRED'), 1); assert.equal(await master(p.id), 22);
  await db.prisma.vanStock.updateMany({ where: { salesmanId: sm.user.id, productId: p.id }, data: { expiryDate: days(-1) } });
  await assert.rejects(inventory.unloadVan({ warehouseId: wh.id, items: [{ productId: p.id, batchKey: 'U1', saleableQty: 1 }] }, sm.ctx), (e) => e.code === 'EXPIRED_BATCH');
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id })).drift, []);
});

test('adjustments: reason mandatory, cannot drive stock negative, ledger + audit written', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct();
  await grn(wh.id, p.id, 10);
  await assert.rejects(inventory.adjustWarehouse({ warehouseId: wh.id, productId: p.id, delta: -2 }, adminUser), (e) => e.code === 'REASON_REQUIRED');
  await assert.rejects(inventory.adjustWarehouse({ warehouseId: wh.id, productId: p.id, delta: -11, reason: 'count' }, adminUser), (e) => e.code === 'INSUFFICIENT_STOCK');
  const entry = await inventory.adjustWarehouse({ warehouseId: wh.id, productId: p.id, delta: -3, reason: 'cycle count shortage' }, adminUser);
  assert.equal(await whQty(wh.id, p.id), 7); assert.equal(await master(p.id), 7); assert.equal(entry.createdById, admin.id);
  assert.ok((await audits('StockLedger', entry.id)).includes('STOCK_ADJUSTED'));
});

test('ledger reversal: restores balances once, concurrent reversals safe, sales not directly reversible', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct();
  const g = await grn(wh.id, p.id, 10);
  const entry = await db.prisma.stockLedger.findFirst({ where: { referenceType: 'GRN', referenceId: g.id } });
  const results = await settle([ledger.reverseLedgerEntry(entry.id, adminUser), ledger.reverseLedgerEntry(entry.id, adminUser)]);
  assert.equal(okCount(results), 1);
  assert.equal(await whQty(wh.id, p.id), 0); assert.equal(await master(p.id), 0);
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id })).drift, []);
  const sale = await db.prisma.stockLedger.create({ data: { movementType: 'SALE', productId: p.id, quantity: 1, fromLocation: 'VAN:x', toLocation: 'CUSTOMER' } });
  await assert.rejects(ledger.reverseLedgerEntry(sale.id, adminUser), (e) => e.code === 'NOT_REVERSIBLE');
});

test('manual endpoints cannot conjure stock: RETURN_GOOD and TRANSFER are refused, ADJUSTMENT needs reason', async () => {
  const sm = await mkSalesman(); const p = await mkProduct();
  await assert.rejects(ledger.recordManualMovement({ movementType: 'RETURN_GOOD', salesmanId: sm.user.id, productId: p.id, quantity: 5 }, adminUser), (e) => e.code === 'USE_RETURN_INSPECTION');
  await assert.rejects(ledger.recordManualMovement({ movementType: 'TRANSFER', salesmanId: sm.user.id, productId: p.id, quantity: 5 }, adminUser), (e) => e.code === 'USE_TRANSFER_ENDPOINTS');
  await assert.rejects(ledger.recordManualMovement({ movementType: 'ADJUSTMENT', salesmanId: sm.user.id, productId: p.id, quantity: 5 }, adminUser), (e) => e.code === 'REASON_REQUIRED');
  assert.equal(await vanQty(sm.user.id, p.id), 0);
});

/* ================================================================ end-of-day reconciliation */
test('reconciliation: ledger-derived opening/flows, identity holds, variance posts an adjustment, no double approval', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const sm = await mkSalesman(); const other = await mkSalesman(); const c = await mkCustomer();
  await grn(wh.id, p.id, 100);
  await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.user.id, productId: p.id, quantity: 20, warehouseId: wh.id, createdById: admin.id }, tx));
  await orderService.createOrder({ customer_id: c.id, salesman_id: sm.user.id, status: 'CONFIRMED', order_items: [{ product_id: p.id, quantity: 5, unit_price: 10 }] }, adminUser);
  const t = await inventory.createVanTransfer({ toSalesmanId: other.user.id, items: [{ productId: p.id, quantity: 2 }] }, sm.ctx);
  await inventory.decideVanTransfer(t.id, 'APPROVED', officeUser); await inventory.completeVanTransfer(t.id, officeUser);
  await inventory.unloadVan({ warehouseId: wh.id, items: [{ productId: p.id, saleableQty: 3 }] }, sm.ctx);
  assert.equal(await vanQty(sm.user.id, p.id), 10);

  await assert.rejects(ledger.createReconciliation({ salesmanId: sm.user.id, items: [] }, adminUser), (e) => e.code === 'ITEMS_REQUIRED');
  const rec = await ledger.createReconciliation({ salesmanId: sm.user.id, items: [{ productId: p.id, physicalClosingStock: 9 }] }, adminUser);
  const line = rec.items[0];
  assert.equal(line.openingStock, 0); assert.equal(line.loadedStock, 20); assert.equal(line.soldStock, 5);
  assert.equal(line.transfersOut, 2); assert.equal(line.unloadedStock, 3); assert.equal(line.transfersIn, 0);
  assert.equal(line.expectedClosingStock, 10); assert.equal(line.systemClosingStock, 10);
  // opening + received + transfers in - sales - transfers out - unloaded - damaged - adjustments - physical = -variance
  const identity = line.openingStock + line.loadedStock + line.returnedStock + line.transfersIn - line.soldStock - line.transfersOut - line.unloadedStock - line.damagedExpiredStock + line.adjustmentsNet - line.physicalClosingStock;
  assert.equal(identity, -line.variance); assert.equal(line.variance, -1);

  await assert.rejects(ledger.createReconciliation({ salesmanId: sm.user.id, items: [{ productId: p.id, physicalClosingStock: 9 }] }, adminUser), (e) => e.code === 'RECONCILIATION_PENDING');
  // M4.1 policy: mandatory approval reason, no self-approval (even for an admin), then the variance reason rule
  await assert.rejects(ledger.approveReconciliation(rec.id, {}, checkerUser), (e) => e.code === 'APPROVAL_REASON_REQUIRED');
  await assert.rejects(ledger.approveReconciliation(rec.id, { approvalReason: 'short' }, checkerUser), (e) => e.code === 'APPROVAL_REASON_REQUIRED');
  await assert.rejects(ledger.approveReconciliation(rec.id, { approvalReason: 'recorded it myself, approving it' }, adminUser), (e) => e.code === 'SELF_APPROVAL' && e.statusCode === 403);
  await assert.rejects(ledger.approveReconciliation(rec.id, { approvalReason: 'recounted with the salesman present' }, checkerUser), (e) => e.code === 'REASON_REQUIRED');
  const results = await settle([ledger.approveReconciliation(rec.id, { approvalReason: 'recounted with the salesman present', varianceReason: 'one carton damaged, not declared' }, checkerUser), ledger.approveReconciliation(rec.id, { approvalReason: 'second concurrent approval attempt', varianceReason: 'x' }, checkerUser)]);
  assert.equal(okCount(results), 1, 'approval posts the correction exactly once');
  assert.equal(await vanQty(sm.user.id, p.id), 9);
  assert.equal(await db.prisma.stockLedger.count({ where: { referenceType: 'RECONCILIATION', referenceId: rec.id } }), 1);
  assert.ok((await audits('StockReconciliation', rec.id)).includes('RECONCILIATION_APPROVED'));
  assert.deepEqual((await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id })).drift, []);

  // second reconciliation starts from the previous physical count
  const rec2 = await ledger.createReconciliation({ salesmanId: sm.user.id, businessDate: days(1), items: [{ productId: p.id, physicalClosingStock: 9 }] }, adminUser);
  assert.equal(rec2.items[0].openingStock, 9); assert.equal(rec2.items[0].variance, 0);
});

test('reconciliation: the physical count must cover every line that has stock', async () => {
  const wh = await mkWarehouse(); const a = await mkProduct(); const b = await mkProduct(); const sm = await mkSalesman();
  await grn(wh.id, a.id, 5); await grn(wh.id, b.id, 5);
  for (const p of [a, b]) await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.user.id, productId: p.id, quantity: 5, warehouseId: wh.id, createdById: admin.id }, tx));
  await assert.rejects(ledger.createReconciliation({ salesmanId: sm.user.id, items: [{ productId: a.id, physicalClosingStock: 5 }] }, adminUser), (e) => e.code === 'COUNT_INCOMPLETE');
});

/* ================================================================ integrity checker */
test('integrity: detects tampered balances and stays clean after normal operations', async () => {
  const wh1 = await mkWarehouse(); const wh2 = await mkWarehouse(); const p = await mkProduct();
  await grn(wh1.id, p.id, 10); await grn(wh2.id, p.id, 7);
  assert.equal(await master(p.id), 17, 'master equals the sum over warehouses');
  assert.equal(await whQty(wh1.id, p.id) + await whQty(wh2.id, p.id), await master(p.id));
  assert.equal((await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id })).ok, true);
  await db.prisma.warehouseStock.updateMany({ where: { warehouseId: wh1.id, productId: p.id }, data: { quantity: 99 } }); // simulate out-of-band edit
  const bad = await ledger.verifyInventoryIntegrity(db.prisma, { productId: p.id });
  assert.equal(bad.ok, false); assert.equal(bad.drift[0].difference, 89);
});
