// Fixture for the M4 browser workflow tests (scratch DB only). Prints the ids/codes the browser run uses.
const db = require('../database');
const inventory = require('../services/inventoryService');
const ledger = require('../services/stockLedgerService');
const orderService = require('../services/orderService');
const pdcService = require('../services/pdcService');
const noteLifecycle = require('../services/noteLifecycleService');
const collectionService = require('../services/collectionService');
const bcrypt = require('bcryptjs');

const run = `B4${String(Date.now()).slice(-6)}`;
(async () => {
  const hash = await bcrypt.hash('Admin#12345pw', 10);
  const admin = await db.prisma.user.upsert({ where: { email: 'ui.admin@example.com' }, update: { password: hash, role: 'ADMIN' }, create: { email: 'ui.admin@example.com', password: hash, name: 'UI Admin', role: 'ADMIN' } });
  const adminCtx = { userId: admin.id, role: 'ADMIN' };
  const mkUser = (email, name, role, extra = {}) => db.prisma.user.upsert({ where: { email }, update: { password: hash, role, ...extra }, create: { email, password: hash, name, role, ...extra } });
  const wh1 = await db.prisma.warehouse.create({ data: { name: `${run} Main WH`, location: 'Dubai' } });
  const wh2 = await db.prisma.warehouse.create({ data: { name: `${run} Second WH`, location: 'Sharjah' } });
  const territory = await db.prisma.territory.create({ data: { name: `${run} TER`, defaultWarehouseId: wh1.id } });
  const mkP = (n, price) => db.prisma.product.create({ data: { itemCode: `${run}-${n}`, name: `${run} Product ${n}`, price, stockQuantity: 0 } });
  const [p1, p2, p3] = [await mkP('A', 10), await mkP('B', 20), await mkP('C', 5)];
  const sm = await mkUser('m4.sales@example.com', 'M4 Salesman', 'SALESMAN', { territoryId: territory.id });
  const sup = await mkUser('m4.super@example.com', 'M4 Supervisor', 'SUPERVISOR');
  const whUser = await mkUser('m4.wh@example.com', 'M4 Warehouse', 'WAREHOUSE');
  await mkUser('m4.acct@example.com', 'M4 Accountant', 'ACCOUNTANT');
  await db.prisma.van.upsert({ where: { salesmanId: sm.id }, update: {}, create: { plateNumber: `${run}-VAN`, salesmanId: sm.id } }).catch(async () => db.prisma.van.create({ data: { plateNumber: `${run}-VAN`, salesmanId: sm.id } }));
  // warehouse stock + van stock
  await inventory.postGrn({ warehouseId: wh1.id, items: [{ productId: p1.id, quantity: 10 }, { productId: p2.id, quantity: 20 }, { productId: p3.id, quantity: 50 }] }, adminCtx);
  await db.prisma.$transaction((tx) => ledger.loadVanStock({ salesmanId: sm.id, productId: p3.id, quantity: 12, warehouseId: wh1.id, createdById: admin.id }, tx));
  const customer = await db.prisma.customer.create({ data: { customerCode: `${run}-CUST`, name: `${run} Customer`, territoryId: territory.id, creditLimit: 100000 } });
  // pending load request (supervisor approves, warehouse issues in the browser)
  const loadReq = await inventory.createLoadRequest({ salesmanId: sm.id, items: [{ productId: p2.id, quantity: 4 }] }, { userId: sm.id, role: 'SALESMAN' }).catch((e) => ({ error: e.message }));
  // pending stock reconciliation for the supervisor to approve
  const rec = await ledger.createReconciliation({ salesmanId: sm.id, items: [{ productId: p3.id, physicalClosingStock: 11 }] }, adminCtx).catch((e) => ({ error: e.message }));
  // office order bigger than stock -> partial fulfilment (approved in the browser)
  const order = await orderService.createOrder({ customer_id: customer.id, order_type: 'OFFICE', status: 'PENDING', order_items: [{ product_id: p1.id, quantity: 14, unit_price: 10 }], total_amount: 140 }, adminCtx, { allocateLater: true });
  // invoices, credit note, debit note, receipts, PDCs
  const mkInv = async (total) => { const o = await db.prisma.order.create({ data: { customerId: customer.id, orderNumber: `${run}-O${Math.random().toString(36).slice(2, 6)}`, totalAmount: total } }); return db.prisma.invoice.create({ data: { orderId: o.id, invoiceNo: `${run}-I${Math.random().toString(36).slice(2, 6)}`, subtotal: total, grandTotal: total } }); };
  const inv = [await mkInv(300), await mkInv(200), await mkInv(150)];
  const cn = await db.prisma.creditNote.create({ data: { number: `${run}-CN1`, customerId: customer.id, totalExVat: 80, totalIncVat: 80, status: 'Pending Approval' } });
  await noteLifecycle.updateNoteStatus('creditNote', cn.id, 'Approved', adminCtx);
  const dn = await db.prisma.debitNote.create({ data: { number: `${run}-DN1`, customerId: customer.id, totalExVat: 60, totalIncVat: 63, totalVat: 3, status: 'Pending Approval' } });
  await noteLifecycle.updateNoteStatus('debitNote', dn.id, 'Approved', adminCtx);
  const receipt = await collectionService.createCollection({ customer_id: customer.id, method: 'BANK_TRANSFER', amount: 100, ref_no: `${run}-RCPT-ONACCT` }, adminCtx, {});
  const receiptToReverse = await collectionService.createCollection({ customer_id: customer.id, invoice_id: inv[2].id, method: 'CASH', amount: 50, ref_no: `${run}-RCPT-REV` }, adminCtx, {});
  const mkPdc = (n, amt) => pdcService.receive({ customer_id: customer.id, cheque_no: `${run}-CH${n}`, bank_name: 'ENBD', amount: amt, due_date: new Date(Date.now() - 86400000).toISOString(), allocations: [{ invoice_id: inv[n - 1].id, amount: amt }] }, adminCtx);
  const pdc1 = await mkPdc(1, 100); const pdc2 = await mkPdc(2, 80);
  console.log(JSON.stringify({ run, wh1: wh1.id, wh2: wh2.id, products: [p1.id, p2.id, p3.id], salesman: sm.id, customer: customer.id, loadReq: loadReq.id || loadReq, rec: rec.id || rec, order: order.id, invoices: inv.map((i) => i.invoiceNo), cn: cn.number, dn: dn.number, receipt: receipt.receiptNo, receiptToReverse: receiptToReverse.receiptNo, pdc1: pdc1.chequeNo || pdc1.id, pdc2: pdc2.chequeNo || pdc2.id }, null, 1));
  process.exit(0);
})().catch((e) => { console.error('FIXTURE ERROR', e); process.exit(1); });
