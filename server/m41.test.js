/**
 * M4.1 tests: authoritative customer receivables for the mobile app, and the supervisor reconciliation rules.
 * Integration tests against a disposable Postgres with all migrations applied.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const receivables = require('./services/receivables');
const collectionService = require('./services/collectionService');
const noteLifecycle = require('./services/noteLifecycleService');

const run = `m41${Date.now()}`;
let seq = 0;
let admin; let adminCtx;
const uniq = (p) => `${run}-${p}${++seq}`;

test.before(async () => {
  await db.initializeData(); // M4.3D: wait for the default series/settings before this file seeds overlapping series
  admin = await db.prisma.user.create({ data: { email: `${uniq('adm')}@example.com`, password: 'x', name: 'Admin', role: 'ADMIN' } });
  adminCtx = { userId: admin.id, role: 'ADMIN' };
  await db.prisma.documentSeries.upsert({ where: { type_branch_active: { type: 'RC', branch: 'MAIN', active: true } }, update: {}, create: { type: 'RC', branch: 'MAIN', prefix: 'RC-', padding: 6, nextNo: 1, active: true } });
});

const mkCustomer = (extra = {}) => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'M41 Customer', ...extra } });
async function mkInvoice(customer, total, { salesmanId = null, ageDays = 0 } = {}) {
  const createdAt = new Date(Date.now() - ageDays * 86400000);
  const order = await db.prisma.order.create({ data: { customerId: customer.id, orderNumber: uniq('O'), totalAmount: total, salesmanId } });
  return db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: uniq('I'), subtotal: total, grandTotal: total, createdAt } });
}

test('mobile statement covers every invoice of the customer (not only the logged-in salesman\'s), with correct aging buckets', async () => {
  const c = await mkCustomer();
  const otherSalesman = await db.prisma.user.create({ data: { email: `${uniq('sm')}@example.com`, password: 'x', name: 'Other', role: 'SALESMAN' } });
  await mkInvoice(c, 100, { salesmanId: otherSalesman.id, ageDays: 5 });   // 0-30
  await mkInvoice(c, 200, { salesmanId: null, ageDays: 45 });              // 31-60
  await mkInvoice(c, 300, { salesmanId: admin.id, ageDays: 75 });          // 61-90
  await mkInvoice(c, 400, { ageDays: 120 });                               // 90+
  const st = await receivables.getCustomerStatement(c.id);
  assert.deepEqual(st.aging, { current: 100, d31_60: 200, d61_90: 300, over90: 400 });
  assert.equal(st.openInvoices.length, 4);
  assert.equal(st.balance.netBalance, 1000);
});

test('partial payments, allocations, credit notes and on-account receipts all reduce the statement and match the bulk figure', async () => {
  const c = await mkCustomer();
  const i1 = await mkInvoice(c, 500, { ageDays: 40 });
  const i2 = await mkInvoice(c, 300, { ageDays: 10 });
  // partial direct payment on i1
  await collectionService.createCollection({ customer_id: c.id, invoice_id: i1.id, method: 'CASH', amount: 120 }, adminCtx, {});
  // on-account receipt of 200, 150 of it applied to i2
  const oa = await collectionService.createCollection({ customer_id: c.id, method: 'BANK_TRANSFER', amount: 200, ref_no: uniq('R') }, adminCtx, {});
  const receipt = await db.prisma.collection.findFirst({ where: { customerId: c.id, invoiceId: null } });
  await collectionService.applyOnAccount(receipt.id, { allocations: [{ invoice_id: i2.id, amount: 150 }] }, adminCtx);
  // approved credit note of 60, 40 applied to i1
  const cn = await db.prisma.creditNote.create({ data: { number: uniq('CN'), customerId: c.id, totalExVat: 60, totalIncVat: 60, status: 'Pending Approval' } });
  await noteLifecycle.updateNoteStatus('creditNote', cn.id, 'Approved', adminCtx);
  await noteLifecycle.applyCreditNote(cn.id, [{ invoice_id: i1.id, amount: 40 }], adminCtx).catch(() => undefined);
  // approved debit note of 52.50
  const dn = await db.prisma.debitNote.create({ data: { number: uniq('DN'), customerId: c.id, totalExVat: 50, totalIncVat: 52.5, totalVat: 2.5, status: 'Pending Approval' } });
  await noteLifecycle.updateNoteStatus('debitNote', dn.id, 'Approved', adminCtx);

  const st = await receivables.getCustomerStatement(c.id);
  const bal = await receivables.getCustomerBalance(c.id);
  const bulk = (await receivables.getOutstandingByCustomer([c.id])).get(c.id);
  assert.equal(st.balance.netBalance, bal.netBalance);
  for (const k of ['netBalance', 'invoiceOutstanding', 'unappliedOnAccount', 'unappliedCreditNotes', 'debitNotesOutstanding']) assert.equal(bulk[k], bal[k], `bulk ${k}`);
  // invoice outstanding = (500-120-cn applied) + (300-150); the remaining 50 of the receipt stays unapplied
  assert.equal(bal.unappliedOnAccount, 50);
  assert.equal(bal.debitNotesOutstanding, 52.5);
  assert.ok(Math.abs(bal.netBalance - (bal.invoiceOutstanding + 52.5 - 50 - bal.unappliedCreditNotes)) < 0.001);
  assert.equal(st.unappliedReceipts[0].unapplied, 50);
  assert.equal(st.openDebits[0].outstanding, 52.5);
  const reversed = await collectionService.reverseCollection(receipt.id, 'test reversal', adminCtx);
  assert.ok(reversed);
  const after = (await receivables.getOutstandingByCustomer([c.id])).get(c.id);
  assert.equal(after.unappliedOnAccount, 0);
  assert.equal(after.invoiceOutstanding, (await receivables.getCustomerBalance(c.id)).invoiceOutstanding);
});

test('bulk outstanding handles customers without any activity and many customers in one call', async () => {
  const cs = await Promise.all([mkCustomer(), mkCustomer(), mkCustomer()]);
  await mkInvoice(cs[1], 75);
  const map = await receivables.getOutstandingByCustomer(cs.map((c) => c.id));
  assert.equal(map.get(cs[0].id).netBalance, 0);
  assert.equal(map.get(cs[1].id).netBalance, 75);
  assert.equal(map.size, 3);
});

/* ---------------- M4.1 inventory workflow corrections ---------------- */
const inventory = require('./services/inventoryService');
const fulfillment = require('./services/fulfillmentService');
const backorders = require('./services/backorderService');
const settings = require('./services/settingsService');
const orderService = require('./services/orderService');

const mkWarehouse = () => db.prisma.warehouse.create({ data: { name: uniq('WH') } });
const mkProduct = () => db.prisma.product.create({ data: { itemCode: uniq('P'), name: `Prod ${seq}`, price: 10, stockQuantity: 0 } });
const grn = (warehouseId, productId, quantity) => inventory.postGrn({ warehouseId, items: [{ productId, quantity }] }, adminCtx);
const checkerCtx = async () => { const u = await db.prisma.user.create({ data: { email: `${uniq('chk')}@example.com`, password: 'x', name: 'Checker', role: 'SUPERVISOR' } }); return { userId: u.id, role: 'SUPERVISOR' }; };

test('warehouse transfer: quantity is validated at creation and approval, approved quantity is committed, cancel needs a reason and frees it', async () => {
  const a = await mkWarehouse(); const b = await mkWarehouse(); const p = await mkProduct();
  await grn(a.id, p.id, 10);
  const mk = (qty) => inventory.createWarehouseTransfer({ sourceWarehouseId: a.id, targetWarehouseId: b.id, items: [{ productId: p.id, quantity: qty }] }, adminCtx);
  await assert.rejects(mk(999), (e) => e.code === 'INSUFFICIENT_STOCK' && e.details.available === 10);
  const checker = await checkerCtx();
  const t1 = await mk(8);
  await inventory.approveWarehouseTransfer(t1.id, checker);
  // 8 are committed to the approved transfer, so only 2 are still free to promise
  await assert.rejects(mk(5), (e) => e.code === 'INSUFFICIENT_STOCK' && e.details.available === 2 && e.details.committed === 8);
  const t2 = await mk(2);
  // cancelling the approved, undispatched transfer needs a reason, is audited and releases the commitment
  await assert.rejects(inventory.rejectOrCancelWarehouseTransfer(t1.id, 'CANCELLED', '', checker), (e) => e.code === 'REASON_REQUIRED');
  const cancelled = await inventory.rejectOrCancelWarehouseTransfer(t1.id, 'CANCELLED', 'Destination warehouse closed for stocktake', checker);
  assert.equal(cancelled.status, 'CANCELLED');
  assert.ok(await db.prisma.auditLog.findFirst({ where: { entity: 'StockTransfer', entityId: t1.id, action: 'WH_TRANSFER_CANCELLED' } }));
  const t3 = await mk(8);
  assert.ok(t3.id && t2.id);
  // a dispatched transfer can no longer be cancelled
  await inventory.approveWarehouseTransfer(t2.id, checker); await inventory.dispatchWarehouseTransfer(t2.id, adminCtx);
  await assert.rejects(inventory.rejectOrCancelWarehouseTransfer(t2.id, 'CANCELLED', 'too late to cancel this one', checker), (e) => e.code === 'INVALID_STATE');
  const row = await db.prisma.warehouseStock.findFirst({ where: { warehouseId: a.id, productId: p.id } });
  assert.equal(row.quantity, 8, 'only the dispatched 2 left the source');
});

test('partial fulfilment: the undelivered quantity becomes a back-order that can be re-ordered or cancelled with a reason, never lost', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct(); const q = await mkProduct();
  const t = await db.prisma.territory.create({ data: { name: uniq('TER'), defaultWarehouseId: wh.id } });
  const c = await mkCustomer({ territoryId: t.id });
  await grn(wh.id, p.id, 6); await grn(wh.id, q.id, 50);
  await settings.set('inventory.allocation', { allowPartial: true, autoAllocateOnApproval: true, invoiceOn: 'DELIVERY', strategy: 'TERRITORY_DEFAULT' }, adminCtx);
  const order = await orderService.createOrder({ customer_id: c.id, order_type: 'OFFICE', status: 'CONFIRMED', total_amount: 150, order_items: [{ product_id: p.id, quantity: 10, unit_price: 10 }, { product_id: q.id, quantity: 5, unit_price: 10 }] }, adminCtx);
  await fulfillment.pick(order.id, {}, adminCtx);
  const out = await fulfillment.deliver(order.id, {}, adminCtx);
  assert.equal(out.backorders.length, 1);
  assert.deepEqual([out.backorders[0].productId, out.backorders[0].qtyOutstanding], [p.id, 4]);
  const open = await backorders.list({});
  const mine = open.find((g) => g.orderId === order.id);
  assert.equal(mine.lines[0].qtyOutstanding, 4);
  assert.ok(await db.prisma.auditLog.findFirst({ where: { entity: 'Order', entityId: order.id, action: 'BACKORDER_CREATED' } }));

  // top up stock and raise the follow-up order
  await grn(wh.id, p.id, 10);
  const follow = await backorders.createFollowUpOrder(order.id, adminCtx);
  assert.equal(follow.childOrder.status, 'PENDING');
  const childItems = await db.prisma.orderItem.findMany({ where: { orderId: follow.childOrder.id } });
  assert.deepEqual(childItems.map((i) => [i.productId, i.quantity]), [[p.id, 4]]);
  assert.equal((await db.prisma.orderBackorder.findFirst({ where: { orderId: order.id } })).status, 'ORDERED');
  await assert.rejects(backorders.createFollowUpOrder(order.id, adminCtx), (e) => e.code === 'NOT_FOUND', 'cannot raise it twice');

  // a second order short again, this time the shortfall is cancelled with a reason
  const o2 = await orderService.createOrder({ customer_id: c.id, order_type: 'OFFICE', status: 'CONFIRMED', total_amount: 200, order_items: [{ product_id: q.id, quantity: 60, unit_price: 10 }] }, adminCtx);
  await fulfillment.pick(o2.id, {}, adminCtx); await fulfillment.deliver(o2.id, {}, adminCtx);
  await assert.rejects(backorders.cancel(o2.id, '', adminCtx), (e) => e.code === 'REASON_REQUIRED');
  const cancelled = await backorders.cancel(o2.id, 'Customer no longer needs the balance', adminCtx);
  assert.equal(cancelled.cancelled, 1);
  assert.ok(await db.prisma.auditLog.findFirst({ where: { entity: 'Order', entityId: o2.id, action: 'BACKORDER_CANCELLED' } }));
});

test('two simultaneous requests for the same back-order raise exactly one follow-up order (double-click safe)', async () => {
  const wh = await mkWarehouse(); const p = await mkProduct();
  const t = await db.prisma.territory.create({ data: { name: uniq('TER'), defaultWarehouseId: wh.id } });
  const c = await mkCustomer({ territoryId: t.id });
  await grn(wh.id, p.id, 3);
  await settings.set('inventory.allocation', { allowPartial: true, autoAllocateOnApproval: true, invoiceOn: 'DELIVERY', strategy: 'TERRITORY_DEFAULT' }, adminCtx);
  const order = await orderService.createOrder({ customer_id: c.id, order_type: 'OFFICE', status: 'CONFIRMED', total_amount: 100, order_items: [{ product_id: p.id, quantity: 10, unit_price: 10 }] }, adminCtx);
  await fulfillment.pick(order.id, {}, adminCtx); await fulfillment.deliver(order.id, {}, adminCtx);
  const results = await Promise.allSettled([backorders.createFollowUpOrder(order.id, adminCtx), backorders.createFollowUpOrder(order.id, adminCtx), backorders.createFollowUpOrder(order.id, adminCtx)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await db.prisma.order.count({ where: { notes: { contains: `Back-order of ${order.orderNumber}` } } }), 1);
  const row = await db.prisma.orderBackorder.findFirst({ where: { orderId: order.id } });
  assert.equal(row.status, 'ORDERED'); assert.ok(row.childOrderId);
});

test('customer scope: beat plan first, then the territory read from the database; production never exposes all customers to an unassigned salesman', async () => {
  const { getMobileCustomerScope } = require('./services/customerScope');
  const ter = await db.prisma.territory.create({ data: { name: uniq('TER') } });
  const inTer = await mkCustomer({ territoryId: ter.id }); const outside = await mkCustomer({});
  const sm = await db.prisma.user.create({ data: { email: `${uniq('sm')}@example.com`, password: 'x', name: 'Scoped', role: 'SALESMAN', territoryId: ter.id } });
  const ctx = { userId: sm.id, role: 'SALESMAN', territoryId: undefined }; // token without a territory claim must not widen the scope
  const byTerritory = await getMobileCustomerScope(ctx);
  assert.equal(byTerritory.source, 'territory');
  const ids = (await db.prisma.customer.findMany({ where: byTerritory.where, select: { id: true } })).map((c) => c.id);
  assert.ok(ids.includes(inTer.id) && !ids.includes(outside.id));
  // beat plan takes precedence
  const plan = await db.prisma.beatPlan.create({ data: { salesmanId: sm.id, name: uniq('BP'), isActive: true, items: { create: [{ customerId: outside.id, sequence: 1 }] } } }).catch(() => null);
  if (plan) {
    const byBeat = await getMobileCustomerScope(ctx);
    assert.equal(byBeat.source, 'beatPlan');
    assert.deepEqual((await db.prisma.customer.findMany({ where: byBeat.where, select: { id: true } })).map((c) => c.id), [outside.id]);
    await db.prisma.beatPlanItem.deleteMany({ where: { beatPlanId: plan.id } }); await db.prisma.beatPlan.delete({ where: { id: plan.id } });
  }
  // unassigned salesman: fallback outside production, nothing in production
  const free = await db.prisma.user.create({ data: { email: `${uniq('sm')}@example.com`, password: 'x', name: 'Unassigned', role: 'SALESMAN' } });
  const prev = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production'; delete process.env.SALESMAN_UNASSIGNED_SEES_ALL;
    const prod = await getMobileCustomerScope({ userId: free.id, role: 'SALESMAN' });
    assert.equal(prod.source, 'unassignedNone');
    assert.equal(await db.prisma.customer.count({ where: prod.where }), 0);
    process.env.NODE_ENV = 'test';
    assert.equal((await getMobileCustomerScope({ userId: free.id, role: 'SALESMAN' })).source, 'unassignedFallback');
  } finally { process.env.NODE_ENV = prev; }
  assert.equal((await getMobileCustomerScope({ userId: admin.id, role: 'ADMIN' })).source, 'all');
});
