/**
 * Takeover 2026-12-18: product master API, journey (beat) plan permissions and the purchase-order list.
 *  - POST/PUT /api/products used to pass the body to Prisma as-is: the web form's payload (supervisorCategory) and the
 *    server's own snake_case timestamps made every create/update fail with 500, and stock could be overwritten without a
 *    ledger entry. Now fields are whitelisted and validated; stock changes only through the ledger.
 *  - A salesman could create a beat plan containing any customer, which widened the customers their app may access.
 * Run through scripts/run-tests.js (isolated scratch database, real API process).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');

const run = `tpp${Date.now()}`;
let srv; let call; const tok = {}; const ids = {};

test.before(async () => {
  await db.initializeData();
  for (const [k, role] of [['admin', 'ADMIN'], ['sales', 'SALESMAN'], ['wh', 'WAREHOUSE']]) {
    const email = `${run}-${k}@example.com`; const password = `Pw-${run}-${k}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `TPP ${k}`, role } });
    ids[k] = u.id; tok[k] = { email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const k of Object.keys(tok)) tok[k] = await login(call, tok[k].email, tok[k].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('products: the web add-form payload creates the product with stock 0; non-zero stock is refused; unknown fields are ignored', async () => {
  const form = { itemCode: `${run}-A`, name: 'Takeover Water 500ml', description: '', imageUrl: '', categoryId: '', brandId: '', itemGroup: '', itemLob: '', barcode: '', sku: '', erpCode: '', hsn: '',
    price: 2.5, cost: 1.2, weight: null, volume: null, shelfLife: null, stockQuantity: 0, minStockLevel: 5, isPromotional: false, isTaxApplicable: true, hasExcise: false, isNewLaunch: false, vatPercentage: 5, supervisorCategory: 'BEV', hacked: 'x' };
  const ok = await call('POST', '/api/products', tok.admin, form);
  const withStock = await call('POST', '/api/products', tok.admin, { ...form, itemCode: `${run}-B`, stockQuantity: 10 });
  const row = ok.body && ok.body.id ? await db.prisma.product.findUnique({ where: { id: ok.body.id } }) : null;
  assert.deepEqual({ status: ok.status, stock: row && row.stockQuantity, price: row && Number(row.price), cat: row && row.salesmanSupervisorCategory, categoryId: row && row.categoryId, refused: `${withStock.status}/${withStock.body.code}` },
    { status: 201, stock: 0, price: 2.5, cat: 'BEV', categoryId: null, refused: '400/STOCK_VIA_LEDGER_ONLY' });
});

test('products: GET by id, validated update, price change audited, duplicate item code 409, stock edits refused', async () => {
  const p = await db.prisma.product.create({ data: { itemCode: `${run}-C`, name: 'Takeover Juice', price: 4 } });
  await db.prisma.product.create({ data: { itemCode: `${run}-D`, name: 'Other' } });
  const got = await call('GET', `/api/products/${p.id}`, tok.admin);
  const upd = await call('PUT', `/api/products/${p.id}`, tok.admin, { price: 4.25, name: 'Takeover Juice 1L' });
  const bad = await call('PUT', `/api/products/${p.id}`, tok.admin, { price: -1 });
  const dup = await call('PUT', `/api/products/${p.id}`, tok.admin, { itemCode: `${run}-D` });
  const stock = await call('PUT', `/api/products/${p.id}`, tok.admin, { stockQuantity: 99 });
  const missing = await call('PUT', '/api/products/00000000-0000-4000-8000-000000000000', tok.admin, { price: 1 });
  const audit = await db.prisma.auditLog.findFirst({ where: { entity: 'Product', entityId: p.id, action: 'PRODUCT_PRICE_CHANGED' } });
  const after = await db.prisma.product.findUnique({ where: { id: p.id } });
  assert.deepEqual({
    get: `${got.status}/${got.body.id === p.id}`, upd: upd.status, bad: `${bad.status}/${bad.body.code}`, dup: `${dup.status}/${dup.body.code}`, stock: `${stock.status}/${stock.body.code}`, missing: missing.status,
    price: Number(after.price), name: after.name, qty: after.stockQuantity, audit: Boolean(audit && audit.userId === ids.admin && audit.diffJson.before.price === '4' && audit.diffJson.after.price === '4.25')
  }, { get: '200/true', upd: 200, bad: '400/INVALID_PRODUCT', dup: '409/DUPLICATE_ITEM_CODE', stock: '400/STOCK_VIA_LEDGER_ONLY', missing: 404, price: 4.25, name: 'Takeover Juice 1L', qty: 0, audit: true });
});

test('journey plans: a salesman cannot create, edit or toggle plans; the office can, with validated customers; the salesman can re-sequence their own plan', async () => {
  const c1 = await db.prisma.customer.create({ data: { customerCode: `${run}-C1`, name: 'Stop one' } });
  const c2 = await db.prisma.customer.create({ data: { customerCode: `${run}-C2`, name: 'Stop two' } });
  const body = { name: 'Beat A', salesmanId: ids.sales, startDate: '2026-12-01', customerStops: [{ customerId: c1.id, dayOfWeek: 'MONDAY' }, { customerId: c2.id, dayOfWeek: 'TUESDAY' }] };
  const bySalesman = await call('POST', '/api/journey-plans', tok.sales, body);
  const badCustomer = await call('POST', '/api/journey-plans', tok.admin, { ...body, customerStops: [{ customerId: '00000000-0000-4000-8000-000000000000' }] });
  const notSalesman = await call('POST', '/api/journey-plans', tok.admin, { ...body, salesmanId: ids.wh });
  const created = await call('POST', '/api/journey-plans', tok.admin, body);
  const id = created.body && created.body.id;
  const editBySalesman = await call('PUT', `/api/journey-plans/${id}`, tok.sales, { name: 'mine now' });
  const toggleBySalesman = await call('PUT', `/api/journey-plans/${id}/toggle`, tok.sales, {});
  const items = await db.prisma.beatPlanItem.findMany({ where: { beatPlanId: id }, orderBy: { sequence: 'asc' } });
  const reseq = await call('PUT', `/api/journey-plans/${id}/stops/resequence`, tok.sales, { stops: items.slice().reverse().map((it, i) => ({ id: it.id, sequence: i + 1 })) });
  const edit = await call('PUT', `/api/journey-plans/${id}`, tok.admin, { name: 'Beat A2', customerStops: [{ customerId: c2.id, dayOfWeek: 'FRIDAY' }] });
  const after = await db.prisma.beatPlan.findUnique({ where: { id }, include: { items: true } });
  assert.deepEqual({
    bySalesman: bySalesman.status, badCustomer: `${badCustomer.status}/${badCustomer.body.code}`, notSalesman: `${notSalesman.status}/${notSalesman.body.code}`, created: created.status,
    editBySalesman: editBySalesman.status, toggleBySalesman: toggleBySalesman.status, reseqNotForbidden: reseq.status !== 403 && reseq.status !== 401, edit: edit.status,
    name: after.name, stops: after.items.map((i) => `${i.customerId === c2.id ? 'c2' : 'c1'}/${i.dayOfWeek}`).join()
  }, {
    bySalesman: 403, badCustomer: '400/INVALID_JOURNEY_PLAN', notSalesman: '400/INVALID_JOURNEY_PLAN', created: 201,
    editBySalesman: 403, toggleBySalesman: 403, reseqNotForbidden: true, edit: 200, name: 'Beat A2', stops: 'c2/FRIDAY'
  });
});

test('purchase orders: list endpoint returns real orders to buyers and refuses salesmen', async () => {
  const sup = await db.prisma.supplier.create({ data: { name: `${run} supplier` } });
  const po = await db.prisma.purchaseOrder.create({ data: { poNumber: `${run}-PO1`, supplierId: sup.id, totalAmount: 120.5 } });
  const asWh = await call('GET', '/api/purchase-orders', tok.wh);
  const asSales = await call('GET', '/api/purchase-orders', tok.sales);
  const row = Array.isArray(asWh.body) ? asWh.body.find((x) => x.id === po.id) : null;
  assert.deepEqual({ wh: asWh.status, sales: asSales.status, row: row && `${row.po_number}/${row.supplier_name}/${row.total_amount}/${row.status}` }, { wh: 200, sales: 403, row: `${run}-PO1/${run} supplier/120.5/PENDING` });
});
