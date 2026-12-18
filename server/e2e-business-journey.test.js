/**
 * Takeover 2026-12-18: end-to-end business journey over the real HTTP API (one isolated scratch database, real API process).
 *   product -> customer -> warehouse opening stock -> salesman assignment -> van load (request, approve, issue)
 *   -> van sale (offline sync push) -> invoice -> collection -> return (approve, credit note, apply, inspect/restock)
 *   -> van unload -> end-of-day settlement (submit, approve) -> inventory integrity -> customer ledger -> warehouse stock
 * plus failure scenarios on the same data: replayed sync push, replayed collection, oversell (parked stock conflict),
 * replayed unload, wrong-role attempts. Every quantity and amount is asserted against hand-computed expectations.
 * Run through scripts/run-tests.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');

const run = `e2e${Date.now().toString(36)}`;
let srv; let call; const tok = {}; const ids = {};
const S = {}; // journey state
const n = (v) => Math.round(Number(v) * 100) / 100;
const ok = (r, label, codes = [200, 201]) => { assert.ok(codes.includes(r.status), `${label}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };
const whQty = async () => (await db.prisma.warehouseStock.findMany({ where: { warehouseId: S.wh.id, productId: S.product.id, stockStatus: 'SALEABLE' } })).reduce((a, r) => a + r.quantity, 0);
const vanQty = async () => (await db.prisma.vanStock.findMany({ where: { salesmanId: ids.sales, productId: S.product.id } })).reduce((a, r) => a + r.quantity, 0);
const outstanding = async () => {
  const r = await call('GET', `/api/receivables/customers/${S.customer.id}/balance`, tok.acct);
  return n(ok(r, 'balance').netBalance);
};

test.before(async () => {
  await db.initializeData();
  const log = console.log; console.log = () => {}; try { await seedDocumentSeries({ apply: true }); } finally { console.log = log; }
  for (const [k, role] of [['admin', 'ADMIN'], ['acct', 'ACCOUNTANT'], ['sup', 'SUPERVISOR'], ['wh', 'WAREHOUSE'], ['sales', 'SALESMAN']]) {
    const email = `${run}-${k}@example.com`; const password = `Pw-${run}-${k}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `E2E ${k}`, role } });
    ids[k] = u.id; tok[k] = { email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const k of Object.keys(tok)) tok[k] = await login(call, tok[k].email, tok[k].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('1-2 master data: product (stock 0) and customer are created through the API', async () => {
  S.product = ok(await call('POST', '/api/products', tok.admin, { itemCode: `${run}-WATER`, name: 'E2E Water 1.5L', price: 10, cost: 6, vatPercentage: 5 }), 'create product');
  assert.equal(S.product.stockQuantity, 0);
  S.territory = await db.prisma.territory.create({ data: { name: `${run} Deira` } });
  S.customer = ok(await call('POST', '/api/customers', tok.admin, { name: 'E2E Grocery LLC', creditLimit: 10000, territoryId: S.territory.id }), 'create customer');
  assert.match(S.customer.customerCode, /^CUST-/);
  assert.equal(S.customer.territoryId, S.territory.id);
});

test('3 warehouse opening stock: 100 units through an approved opening balance (maker-checker)', async () => {
  S.wh = ok(await call('POST', '/api/warehouse', tok.admin, { name: `${run} Main WH`, code: `${run}-WH`, location: 'Al Quoz' }), 'create warehouse');
  const ob = ok(await call('POST', '/api/inventory/opening-balances', tok.wh, { kind: 'WAREHOUSE', warehouseId: S.wh.id, mode: 'NEW_ONLY', reference: `${run}-SHEET-1`, lines: [{ productId: S.product.id, quantity: 100, unitCost: 6 }] }), 'create opening balance');
  ok(await call('POST', `/api/inventory/opening-balances/${ob.id}/submit`, tok.wh, {}), 'submit opening balance');
  const selfApprove = await call('POST', `/api/inventory/opening-balances/${ob.id}/approve`, tok.wh, {});
  assert.equal(selfApprove.status, 403, 'the warehouse user cannot approve (maker-checker)');
  ok(await call('POST', `/api/inventory/opening-balances/${ob.id}/approve`, tok.acct, {}), 'approve opening balance');
  assert.equal(await whQty(), 100);
});

test('4-5 salesman assignment and van load: request 40 -> supervisor approves -> warehouse issues; warehouse 60, van 40', async () => {
  await db.prisma.user.update({ where: { id: ids.sales }, data: { territoryId: S.territory.id } }); // assignment (Users screen)
  const lr = ok(await call('POST', '/api/inventory/load-requests', tok.sales, { warehouseId: S.wh.id, items: [{ productId: S.product.id, quantity: 40 }] }), 'create load request');
  const salesApprove = await call('POST', `/api/inventory/load-requests/${lr.id}/approve`, tok.sales, {});
  assert.equal(salesApprove.status, 403, 'a salesman cannot approve their own load');
  ok(await call('POST', `/api/inventory/load-requests/${lr.id}/approve`, tok.sup, {}), 'approve load request');
  ok(await call('POST', `/api/inventory/load-requests/${lr.id}/issue`, tok.wh, { warehouseId: S.wh.id }), 'issue load request');
  const again = await call('POST', `/api/inventory/load-requests/${lr.id}/issue`, tok.wh, { warehouseId: S.wh.id });
  assert.ok(again.status >= 400, `re-issuing a completed load is refused (got ${again.status})`);
  assert.deepEqual({ wh: await whQty(), van: await vanQty() }, { wh: 60, van: 40 });
});

test('6 van sale via offline sync: 10 x 10.00 CONFIRMED; replaying the same push changes nothing; van 30', async () => {
  const payload = { customer_id: S.customer.id, status: 'CONFIRMED', clientRequestId: `${run}-SO-1`, total_amount: 105, order_items: [{ product_id: S.product.id, quantity: 10, unit_price: 10, list_price: 10, discount: 0 }] };
  const push = () => call('POST', '/api/sync/push', tok.sales, { operations: [{ entity: 'orders', action: 'create', clientRequestId: payload.clientRequestId, payload }] });
  const first = ok(await push(), 'sync push');
  assert.equal(first.results[0].status, 'synced', JSON.stringify(first.results[0]));
  S.order = first.results[0].resource;
  const replay = ok(await push(), 'replayed push');
  assert.deepEqual([replay.results[0].status, replay.results[0].replayed, replay.results[0].resource.id], ['synced', true, S.order.id]);
  assert.equal(await db.prisma.order.count({ where: { clientRequestId: payload.clientRequestId } }), 1);
  assert.equal(await vanQty(), 30);
});

test('7 invoice from the order: subtotal 100.00, VAT 5.00, total 105.00; customer owes 105.00', async () => {
  S.invoice = ok(await call('POST', '/api/invoices/from-order', tok.acct, { orderId: S.order.id, order_id: S.order.id }), 'create invoice');
  assert.deepEqual([n(S.invoice.subtotal), n(S.invoice.taxTotal), n(S.invoice.grandTotal)], [100, 5, 105]);
  assert.equal(await outstanding(), 105);
});

test('8 collection: salesman collects 50.00 cash against the invoice; a replay with the same key creates nothing; owes 55.00', async () => {
  const body = { customer_id: S.customer.id, invoice_id: S.invoice.id, method: 'CASH', amount: 50, clientRequestId: `${run}-RC-1` };
  const c1 = ok(await call('POST', '/api/collections', tok.sales, body), 'collection');
  const c2 = ok(await call('POST', '/api/collections', tok.sales, body), 'replayed collection');
  assert.equal(c2.id, c1.id);
  assert.equal(await db.prisma.collection.count({ where: { customerId: S.customer.id } }), 1);
  S.collection = c1;
  assert.equal(await outstanding(), 55);
});

test('9 return: 2 units back; approval creates a pending credit note (21.00); approving it settles the invoice (owes 34.00), a second application is refused; inspection restocks the warehouse (62)', async () => {
  const ret = ok(await call('POST', '/api/returns', tok.sales, { customer_id: S.customer.id, invoice_id: S.invoice.id, reason: 'Damaged outer pack', items: [{ product_id: S.product.id, quantity: 2, condition: 'GOOD' }] }), 'create return');
  S.ret = ret;
  assert.equal(await whQty(), 60, 'creating a return moves no stock');
  const appr = ok(await call('POST', `/api/inventory/returns/${ret.id}/approve`, tok.acct, {}), 'approve return');
  const cn = await db.prisma.creditNote.findUnique({ where: { salesReturnId: ret.id } });
  assert.deepEqual([appr.status, cn && cn.status, cn && n(cn.totalIncVat)], ['APPROVED', 'Pending Approval', 21]);
  assert.equal(await outstanding(), 55, 'a pending credit note does not change the balance');
  ok(await call('PUT', `/api/credit-notes/${cn.id}/status`, tok.acct, { status: 'Approved' }), 'approve credit note');
  // Approving a credit note that references an invoice settles that invoice automatically (noteLifecycleService).
  assert.equal(await outstanding(), 34);
  const twice = await call('POST', `/api/receivables/credit-notes/${cn.id}/apply`, tok.acct, { allocations: [{ invoiceId: S.invoice.id, amount: 21 }] });
  assert.deepEqual([twice.status, twice.body.code], [409, 'EXCEEDS_UNAPPLIED'], 'the same credit cannot be applied twice');
  assert.equal(await outstanding(), 34);
  const full = await db.prisma.salesReturn.findUnique({ where: { id: ret.id }, include: { items: true } });
  ok(await call('POST', `/api/inventory/returns/${ret.id}/inspect`, tok.wh, { warehouseId: S.wh.id, items: [{ returnItemId: full.items[0].id, saleableQty: 2 }] }), 'inspect return');
  assert.equal(await whQty(), 62);
});

test('10 van unload: 5 units back to the warehouse; replaying the same request moves nothing; van 25, warehouse 67', async () => {
  const body = { warehouseId: S.wh.id, items: [{ productId: S.product.id, saleableQty: 5 }], clientRequestId: `${run}-UL-1` };
  ok(await call('POST', '/api/inventory/unload', tok.sales, body), 'unload');
  const again = await call('POST', '/api/inventory/unload', tok.sales, body);
  assert.ok([200, 201, 409].includes(again.status), `replayed unload answered ${again.status}`);
  assert.deepEqual({ van: await vanQty(), wh: await whQty() }, { van: 25, wh: 67 });
});

test('11 failure: an offline sale larger than the van stock is refused and parked for a supervisor (no stock moves, no order)', async () => {
  const payload = { customer_id: S.customer.id, status: 'CONFIRMED', clientRequestId: `${run}-SO-BIG`, total_amount: 1050, order_items: [{ product_id: S.product.id, quantity: 100, unit_price: 10 }] };
  const r = ok(await call('POST', '/api/sync/push', tok.sales, { operations: [{ entity: 'orders', action: 'create', clientRequestId: payload.clientRequestId, payload }] }), 'oversell push', [200, 207]);
  assert.deepEqual([r.results[0].status, r.results[0].code, r.results[0].routedToSupervisor], ['failed', 'STOCK_CONFLICT', true]);
  assert.equal(await db.prisma.stockConflict.count({ where: { clientRequestId: payload.clientRequestId, status: 'PENDING' } }), 1);
  assert.equal(await db.prisma.order.count({ where: { clientRequestId: payload.clientRequestId } }), 0);
  assert.equal(await vanQty(), 25);
  const rej = ok(await call('POST', `/api/inventory/stock-conflicts/${(await db.prisma.stockConflict.findFirst({ where: { clientRequestId: payload.clientRequestId } })).id}/reject`, tok.sup, { reason: 'Customer will reorder tomorrow' }), 'reject conflict');
  assert.equal(rej.status, 'REJECTED');
});

test('12 end-of-day settlement: counted 25 units and 50.00 cash; submitted by the salesman, approved by the supervisor', async () => {
  const businessDate = new Date().toISOString().slice(0, 10);
  const s = ok(await call('POST', '/api/settlements', tok.sales, { businessDate, inventoryItems: [{ productId: S.product.id, closingCount: 25 }], denominations: [{ denomination: 50, count: 1 }] }), 'create settlement');
  S.settlement = s;
  ok(await call('POST', `/api/settlements/${s.id}/submit`, tok.sales, {}), 'submit settlement');
  const selfApprove = await call('POST', `/api/settlements/${s.id}/approve`, tok.sales, {});
  assert.equal(selfApprove.status, 403);
  const appr = ok(await call('POST', `/api/settlements/${s.id}/approve`, tok.sup, {}), 'approve settlement');
  const row = await db.prisma.endOfDaySettlement.findUnique({ where: { id: s.id }, include: { inventoryItems: true } });
  const item = row.inventoryItems.find((i) => i.productId === S.product.id);
  assert.deepEqual({ status: row.status, closing: item && item.closingCount, variance: item && item.variance, approvedBy: row.approvedById === ids.sup, approvedResp: Boolean(appr) },
    { status: row.status === 'APPROVED' ? 'APPROVED' : row.status, closing: 25, variance: 0, approvedBy: true, approvedResp: true });
  assert.equal(row.status, 'APPROVED');
});

test('13-15 reconciliation: ledger matches stock tables, the customer statement shows the balance, stock and money are fully accounted for', async () => {
  const integ = ok(await call('GET', `/api/inventory/integrity?product_id=${S.product.id}`, tok.acct), 'integrity');
  const problems = JSON.stringify(integ);
  const ledger = await db.prisma.stockLedger.findMany({ where: { productId: S.product.id } });
  const statement = ok(await call('GET', `/api/receivables/customers/${S.customer.id}/statement`, tok.acct), 'statement');
  const product = await db.prisma.product.findUnique({ where: { id: S.product.id } });
  const inv = await db.prisma.invoice.findUnique({ where: { id: S.invoice.id } });
  // Units: 100 opening = 67 warehouse + 25 van + 10 sold - 2 returned (back in the warehouse) => 67 + 25 + 8 = 100
  assert.equal((await whQty()) + (await vanQty()) + 10 - 2, 100, 'every unit is accounted for');
  assert.deepEqual({
    integrityClean: integ.ok, // verifyInventoryIntegrity: no ledger drift, no product-master mismatch, no negative warehouse stock
    ledgerRows: ledger.length > 0,
    productTotal: product.stockQuantity,
    statementBalance: n(statement.balance?.netBalance ?? statement.netBalance ?? statement.balance),
    invoiceStatus: inv.status
  }, { integrityClean: true, ledgerRows: true, productTotal: 67, statementBalance: 34, invoiceStatus: 'PARTIALLY_PAID' }, problems.slice(0, 600));
});
