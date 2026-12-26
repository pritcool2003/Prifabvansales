/**
 * Demo sample data (2026-12-24): load a small, realistic data set for testing and training, then either KEEP it
 * (it becomes ordinary data) or REMOVE exactly what it added.
 *
 * Load
 *   - Refused in production unless ALLOW_DEMO_DATA=true, and refused when invoices would be sent to a real e-invoicing
 *     provider (EINVOICE_ASP_MODE=http), so demo invoices can never reach the tax system.
 *   - Master data (users, territory, warehouse, vans, categories, products, customers, routes, beat plans, a slab promotion)
 *     is written directly. Stock and sales go through the real API on this server (opening balance with maker-checker,
 *     van loads, offline-sync van sales, invoices, collections, a pending return), so every ledger and balance is right.
 *   - Every root row is listed in demo_data_records. Demo users share one generated password that is returned once.
 *
 * Remove
 *   - Starts from the listed rows and follows the database foreign keys to everything that depends on them (order lines,
 *     stock movements, ledger rows, visits, a tester's phone orders for demo customers...).
 *   - A row that only points at demo data through an optional column (for example a real customer moved into the demo
 *     territory) is kept and the column is cleared. Optional links from rows made after the load that are not master data
 *     and have no required link to a real customer or product (for example e-invoice logs of demo invoices) are removed.
 *   - Refused, with the list, when a real document contains demo data (for example a real invoice with a demo product line),
 *     because removing that line would change a real document.
 *   - Audit log rows are kept; their user column is cleared.
 *   - Document numbers used by demo documents are given back only when nothing else was numbered after the load and no demo
 *     e-invoice was submitted; otherwise the gap stays and the answer says so.
 *   - Runs in one database transaction: all or nothing.
 *
 * Keep: the list is cleared, the batch is marked KEPT and nothing else changes.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../database');

const CONFIRM_REMOVE = 'REMOVE DEMO DATA';
const CONFIRM_KEEP = 'KEEP DEMO DATA';
const ACTIVE = ['LOADING', 'LOADED'];
/** Master tables: rows here are never removed through an optional link, only when listed or required by demo data. */
const MASTER_TABLES = new Set(['users', 'customers', 'products', 'categories', 'brands', 'territories', 'warehouses', 'vans', 'routes',
  'beat_plans', 'promotions', 'settings_company', 'document_series', 'vehicles']);
/** Tables never followed or removed. */
const SKIP_TABLES = new Set(['demo_data_batches', 'demo_data_records', '_prisma_migrations']);
/** Optional links to these are always cleared rather than followed (keeps the audit trail). */
const ALWAYS_CLEAR = new Set(['audit_log']);
/** Line tables: a demo row here under a real header means a real document contains demo data. */
const LINE_TABLE = /_(items|lines)$/;
/** Document tables checked before giving document numbers back. */
const NUMBERED_MODELS = ['Order', 'Invoice', 'Collection', 'SalesReturn', 'CreditNote', 'DebitNote', 'Customer', 'StockTransfer', 'LoadRequest', 'VanTransfer', 'PurchaseOrder', 'Grn', 'EndOfDaySettlement'];

class DemoDataError extends Error {
  constructor(message, statusCode = 400, code = 'DEMO_DATA', details) { super(message); this.statusCode = statusCode; this.code = code; this.details = details; }
}

const qi = (name) => `"${String(name).replace(/"/g, '""')}"`;
const r2 = (v) => Math.round(Number(v) * 100) / 100;

function tableOf(model) {
  const { Prisma } = require('@prisma/client');
  const m = Prisma.dmmf.datamodel.models.find((x) => x.name === model);
  if (!m) throw new Error(`Unknown model ${model}`);
  return m.dbName || m.name;
}

function loadAllowed() {
  const reasons = [];
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_DATA !== 'true') reasons.push('This is a production server. Demo data can only be loaded on a test or training server (or with ALLOW_DEMO_DATA=true).');
  if (String(process.env.EINVOICE_ASP_MODE || 'none').toLowerCase() === 'http') reasons.push('E-invoices are sent to a real e-invoicing provider on this server (EINVOICE_ASP_MODE=http). Demo invoices must not reach the tax system.');
  return { allowed: reasons.length === 0, reasons };
}

async function activeBatch(prisma = db.prisma) {
  return prisma.demoDataBatch.findFirst({ where: { status: { in: ACTIVE } }, orderBy: { loadedAt: 'desc' } });
}

async function status() {
  const batch = await activeBatch();
  const last = batch || await db.prisma.demoDataBatch.findFirst({ orderBy: { loadedAt: 'desc' } });
  let counts = null;
  if (batch) {
    const rows = await db.prisma.demoDataRecord.groupBy({ by: ['tableName'], where: { batchId: batch.id }, _count: { _all: true } });
    counts = Object.fromEntries(rows.map((r) => [r.tableName, r._count._all]));
  }
  return {
    loaded: Boolean(batch && batch.status === 'LOADED'),
    loading: Boolean(batch && batch.status === 'LOADING'),
    batch: batch ? { id: batch.id, status: batch.status, loadedAt: batch.loadedAt, summary: batch.summary } : null,
    last: last && !batch ? { id: last.id, status: last.status, loadedAt: last.loadedAt, finishedAt: last.finishedAt, error: last.error } : null,
    listed: counts,
    ...loadAllowed(),
    warnings: (await db.prisma.integrationOutboxEvent.count({ where: { status: 'EXPORTED' } })) > 0
      ? ['An ERP collects exports from this server. It will also receive demo invoices, collections and stock movements until you remove the demo data. Demo exports it has already taken must be reversed in the ERP.']
      : [],
  };
}

// ---------------------------------------------------------------------------------------------------------------- load

const PRODUCTS = [
  { k: 'P01', cat: 0, name: 'Demo Mineral Water 500ml x12', price: 9.5, cost: 6, minStockLevel: 24, barcode: '6290000000017' },
  { k: 'P02', cat: 0, name: 'Demo Mineral Water 1.5L x6', price: 11, cost: 7, minStockLevel: 20, barcode: '6290000000024' },
  { k: 'P03', cat: 1, name: 'Demo Orange Juice 1L', price: 7.5, cost: 4.8, minStockLevel: 24, barcode: '6290000000031' },
  { k: 'P04', cat: 1, name: 'Demo Mango Juice 250ml x6', price: 12, cost: 7.5, minStockLevel: 12, barcode: '6290000000048' },
  { k: 'P05', cat: 1, name: 'Demo Laban 1L', price: 6, cost: 3.9, minStockLevel: 24, barcode: '6290000000055' },
  { k: 'P06', cat: 2, name: 'Demo Potato Chips 45g x12', price: 15, cost: 9, minStockLevel: 10, barcode: '6290000000062' },
  { k: 'P07', cat: 2, name: 'Demo Date Biscuits 200g', price: 8, cost: 4.5, minStockLevel: 20, barcode: '6290000000079' },
  { k: 'P08', cat: 2, name: 'Demo Chocolate Bar 40g x24', price: 28, cost: 18, minStockLevel: 6, barcode: '6290000000086' },
];
const CUSTOMERS = [
  { k: 'C01', s: 0, name: 'Demo Al Noor Grocery', area: 'Deira', lat: 25.2697, lng: 55.3095, credit: 5000, days: 30 },
  { k: 'C02', s: 0, name: 'Demo Baraka Supermarket', area: 'Al Rigga', lat: 25.2631, lng: 55.3240, credit: 15000, days: 45 },
  { k: 'C03', s: 0, name: 'Demo Corner Cafeteria', area: 'Al Muraqqabat', lat: 25.2668, lng: 55.3317, credit: 2000, days: 15 },
  { k: 'C04', s: 0, name: 'Demo Al Ras Mini Mart', area: 'Al Ras', lat: 25.2712, lng: 55.2968, credit: 3000, days: 30 },
  { k: 'C05', s: 0, name: 'Demo Port Saeed Traders', area: 'Port Saeed', lat: 25.2553, lng: 55.3335, credit: 8000, days: 30 },
  { k: 'C06', s: 1, name: 'Demo Quoz Fresh Market', area: 'Al Quoz 1', lat: 25.1503, lng: 55.2367, credit: 10000, days: 30 },
  { k: 'C07', s: 1, name: 'Demo Barsha Grocery', area: 'Al Barsha 1', lat: 25.1131, lng: 55.2001, credit: 4000, days: 30 },
  { k: 'C08', s: 1, name: 'Demo Marina Convenience', area: 'Dubai Marina', lat: 25.0805, lng: 55.1403, credit: 6000, days: 30 },
  { k: 'C09', s: 1, name: 'Demo JLT Coffee Corner', area: 'JLT', lat: 25.0693, lng: 55.1416, credit: 2500, days: 15 },
  { k: 'C10', s: 1, name: 'Demo Tecom Supermarket', area: 'Tecom', lat: 25.0976, lng: 55.1767, credit: 12000, days: 45 },
];
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

function demoPassword() {
  return `Demo-${crypto.randomBytes(6).toString('base64').replace(/[^A-Za-z0-9]/g, 'x')}-${crypto.randomInt(10, 99)}a!`;
}

function makeApi(baseUrl, jwtSecret) {
  return async (user, method, path, body) => {
    const token = jwt.sign({ userId: user.id, email: user.email, role: user.role }, jwtSecret, { expiresIn: '15m' });
    const r = await fetch(baseUrl + path, { method, headers: { 'Content-Type': 'application/json', 'X-Mobile-Client': 'vansales-native', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    let json = null; try { json = await r.json(); } catch { /* no body */ }
    if (r.status >= 300) throw new DemoDataError(`Demo data step failed: ${method} ${path} answered ${r.status} ${JSON.stringify(json).slice(0, 300)}`, 500, 'DEMO_STEP_FAILED');
    return json;
  };
}

async function load({ actorId, baseUrl, jwtSecret }) {
  const gate = loadAllowed();
  if (!gate.allowed) throw new DemoDataError(gate.reasons.join(' '), 403, 'DEMO_NOT_ALLOWED');
  if (!baseUrl || !jwtSecret) throw new DemoDataError('The server address is not known', 500, 'DEMO_NO_SERVER');
  const series = await db.prisma.documentSeries.findMany({ select: { id: true, nextNo: true } });
  const batch = await db.prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(724011)');
    if (await activeBatch(tx)) throw new DemoDataError('Demo data is already loaded. Keep it or remove it first.', 409, 'DEMO_ALREADY_LOADED');
    return tx.demoDataBatch.create({ data: { loadedById: actorId || null, seriesSnapshot: series } });
  });
  const tag = batch.id.slice(0, 4).toUpperCase();
  const reg = async (model, ids) => {
    const tableName = tableOf(model);
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean).map(String);
    if (list.length) await db.prisma.demoDataRecord.createMany({ data: list.map((recordId) => ({ batchId: batch.id, tableName, recordId })), skipDuplicates: true });
  };
  try {
    const summary = await build({ batch, tag, reg, api: makeApi(baseUrl, jwtSecret) });
    await db.prisma.demoDataBatch.update({ where: { id: batch.id }, data: { status: 'LOADED', finishedAt: new Date(), summary: summary.public } });
    return { batchId: batch.id, ...summary.public, password: summary.password };
  } catch (e) {
    let cleanup = 'not attempted';
    try { await removeBatch(batch, { force: true }); cleanup = 'removed'; } catch (c) { cleanup = `failed: ${c.message}`; }
    await db.prisma.demoDataBatch.update({ where: { id: batch.id }, data: { status: cleanup === 'removed' ? 'FAILED' : 'LOADED', finishedAt: new Date(), error: `${e.message} (clean-up ${cleanup})`.slice(0, 1000) } }).catch(() => {});
    if (e instanceof DemoDataError) { e.message = `${e.message}. What was created so far was ${cleanup === 'removed' ? 'removed' : `kept (clean-up ${cleanup}); remove it from this page`}.`; throw e; }
    throw e;
  }
}

async function build({ tag, reg, api }) {
  const prisma = db.prisma;
  const password = demoPassword();
  const hash = await bcrypt.hash(password, 10);
  const email = (k) => `${k}.${tag.toLowerCase()}@demo.vansales.test`;
  const mkUser = async (k, name, role) => {
    const u = await prisma.user.create({ data: { email: email(k), password: hash, name, role } });
    await reg('User', u.id); return u;
  };

  // People, places and vans
  const wh = await prisma.warehouse.create({ data: { name: `Demo Main Warehouse ${tag}`, location: 'Al Quoz Industrial 3, Dubai' } }); await reg('Warehouse', wh.id);
  const terr = [
    await prisma.territory.create({ data: { name: `Demo Deira ${tag}`, description: 'Demo sample territory', defaultWarehouseId: wh.id } }),
    await prisma.territory.create({ data: { name: `Demo Al Quoz ${tag}`, description: 'Demo sample territory', defaultWarehouseId: wh.id } }),
  ];
  await reg('Territory', terr.map((t) => t.id));
  const sup = await mkUser('supervisor', 'Demo Supervisor', 'SUPERVISOR');
  const store = await mkUser('warehouse', 'Demo Storekeeper', 'WAREHOUSE');
  const acct = await mkUser('accountant', 'Demo Accountant', 'ACCOUNTANT');
  const sales = [await mkUser('salesman1', 'Demo Salesman Ahmed', 'SALESMAN'), await mkUser('salesman2', 'Demo Salesman Ravi', 'SALESMAN')];
  for (let i = 0; i < sales.length; i++) await prisma.user.update({ where: { id: sales[i].id }, data: { territoryId: terr[i].id } });
  for (let i = 0; i < sales.length; i++) {
    const v = await prisma.van.create({ data: { plateNumber: `DEMO ${tag} ${i + 1}`, model: 'Demo refrigerated van', salesmanId: sales[i].id } });
    await reg('Van', v.id);
  }

  // Catalogue
  const cats = [];
  for (const name of ['Demo Water', 'Demo Juices and Dairy', 'Demo Snacks']) { const c = await prisma.category.create({ data: { name, description: 'Demo sample category' } }); cats.push(c); }
  await reg('Category', cats.map((c) => c.id));
  const prod = {};
  for (const p of PRODUCTS) {
    const row = await prisma.product.create({ data: { itemCode: `DEMO-${tag}-${p.k}`, sku: `DEMO-${tag}-${p.k}`, name: p.name, price: p.price, cost: p.cost, minStockLevel: p.minStockLevel, barcode: p.barcode, categoryId: cats[p.cat].id, vatPercentage: 5 } });
    prod[p.k] = row; await reg('Product', row.id);
  }
  const promo = await prisma.promotion.create({ data: {
    name: `Demo water slab ${tag}`, description: 'Demo: 5% off 24+ packs, 10% off 48+ packs of 500ml water', type: 'SLAB', value: 0, scope: 'specific_products',
    startDate: new Date(Date.now() - 86400000), endDate: new Date(Date.now() + 90 * 86400000), productIds: [prod.P01.id],
    ruleConfig: { basis: 'QTY', tiers: [{ min: 24, discountPercent: 5 }, { min: 48, discountPercent: 10 }] } } });
  const promoPct = await prisma.promotion.create({ data: {
    name: `Demo snacks 10% off ${tag}`, description: 'Demo: 10% off snacks category', type: 'PERCENTAGE', value: 10, scope: 'specific_categories',
    startDate: new Date(Date.now() - 86400000), endDate: new Date(Date.now() + 90 * 86400000), categoryIds: [cats[2].id], productIds: [] } });
  await reg('Promotion', [promo.id, promoPct.id]);

  // Customers, routes and beat plans (every day, so they show on today's route)
  const cust = {};
  for (const c of CUSTOMERS) {
    const row = await prisma.customer.create({ data: {
      customerCode: `DEMO-${tag}-${c.k}`, name: c.name, address: `${c.area}, Dubai`, city: 'Dubai', emirate: 'Dubai', region: c.area,
      latitude: c.lat, longitude: c.lng, geofenceRadius: 150, creditLimit: c.credit, creditDays: c.days, customerType: 'Retail', territoryId: terr[c.s].id,
      isBlocked: c.k === 'C05', status: c.k === 'C05' ? 'BLOCKED' : 'active',
      phone: null, email: null, notifyOptIn: false } });
    cust[c.k] = row; await reg('Customer', row.id);
  }
  for (let s = 0; s < sales.length; s++) {
    const mine = CUSTOMERS.filter((c) => c.s === s);
    const route = await prisma.route.create({ data: { name: `Demo route ${s + 1} ${tag}`, description: 'Demo sample route', territoryId: terr[s].id } });
    await reg('Route', route.id);
    for (let i = 0; i < mine.length; i++) await prisma.routeCustomer.create({ data: { routeId: route.id, customerId: cust[mine[i].k].id, sequence: i + 1, visitDays: 'Sun,Mon,Tue,Wed,Thu,Fri,Sat' } });
    const plan = await prisma.beatPlan.create({ data: { name: `Demo beat plan ${s + 1} ${tag}`, salesmanId: sales[s].id, startDate: new Date(Date.now() - 86400000), isActive: true } });
    await reg('BeatPlan', plan.id);
    await prisma.beatPlanItem.createMany({ data: DAYS.flatMap((day) => mine.map((c, i) => ({ beatPlanId: plan.id, customerId: cust[c.k].id, dayOfWeek: day, sequence: i + 1 }))) });
  }

  // Warehouse opening stock (storekeeper prepares, accountant approves)
  const stockQty = { P01: 400, P02: 300, P03: 300, P04: 200, P05: 300, P06: 150, P07: 250, P08: 100 };
  const ob = await api(store, 'POST', '/api/inventory/opening-balances', { kind: 'WAREHOUSE', warehouseId: wh.id, mode: 'NEW_ONLY', reference: `DEMO-${tag}-OPENING`,
    lines: PRODUCTS.map((p) => ({ productId: prod[p.k].id, quantity: stockQty[p.k], unitCost: p.cost })) });
  await reg('OpeningBalance', ob.id);
  await api(store, 'POST', `/api/inventory/opening-balances/${ob.id}/submit`, {});
  await api(acct, 'POST', `/api/inventory/opening-balances/${ob.id}/approve`, {});

  // Van loads (salesman requests, supervisor approves, storekeeper issues)
  const loadQty = { P01: 60, P02: 40, P03: 48, P04: 24, P05: 36, P06: 20, P07: 30, P08: 12 };
  for (const s of sales) {
    const lr = await api(s, 'POST', '/api/inventory/load-requests', { warehouseId: wh.id, items: PRODUCTS.map((p) => ({ productId: prod[p.k].id, quantity: loadQty[p.k] })) });
    await reg('LoadRequest', lr.id);
    await api(sup, 'POST', `/api/inventory/load-requests/${lr.id}/approve`, {});
    await api(store, 'POST', `/api/inventory/load-requests/${lr.id}/issue`, { warehouseId: wh.id });
  }

  // Van sales through offline sync, invoices, collections, one pending return
  const sale = async (s, ck, lines, ref) => {
    const payload = { customer_id: cust[ck].id, status: 'CONFIRMED', clientRequestId: `DEMO-${tag}-${ref}`, order_items: lines.map(([k, q]) => ({ product_id: prod[k].id, quantity: q, unit_price: Number(prod[k].price), list_price: Number(prod[k].price), discount: 0 })) };
    const push = await api(s, 'POST', '/api/sync/push', { operations: [{ entity: 'orders', action: 'create', clientRequestId: payload.clientRequestId, payload }] });
    const res = push.results && push.results[0];
    if (!res || res.status !== 'synced') throw new DemoDataError(`Demo sale ${ref} was not accepted: ${JSON.stringify(res).slice(0, 300)}`, 500, 'DEMO_STEP_FAILED');
    await reg('Order', res.resource.id);
    const inv = await api(acct, 'POST', '/api/invoices/from-order', { orderId: res.resource.id, order_id: res.resource.id });
    await reg('Invoice', inv.id);
    return inv;
  };
  const invoices = [];
  const i1 = await sale(sales[0], 'C01', [['P01', 6], ['P03', 4], ['P07', 5]], 'S1'); invoices.push(i1);
  const i2 = await sale(sales[0], 'C02', [['P02', 10], ['P05', 6], ['P06', 2]], 'S2'); invoices.push(i2);
  const i3 = await sale(sales[1], 'C06', [['P01', 12], ['P04', 3]], 'S3'); invoices.push(i3);
  const i4 = await sale(sales[1], 'C08', [['P08', 2], ['P06', 3], ['P03', 6]], 'S4'); invoices.push(i4);
  const collect = async (s, inv, ck, amount, ref) => {
    const c = await api(s, 'POST', '/api/collections', { customer_id: cust[ck].id, invoice_id: inv.id, method: 'CASH', amount: r2(amount), clientRequestId: `DEMO-${tag}-${ref}` });
    await reg('Collection', c.id);
  };
  await collect(sales[0], i1, 'C01', i1.grandTotal, 'R1');
  await collect(sales[1], i3, 'C06', 50, 'R2');
  const ret = await api(sales[0], 'POST', '/api/returns', { customer_id: cust.C02.id, invoice_id: i2.id, reason: 'Demo: damaged pack', items: [{ product_id: prod.P02.id, quantity: 1, condition: 'DAMAGED' }] });
  await reg('SalesReturn', ret.id);

  // Customer-specific pricing, pending expense, and supervisor broadcast message for fuller mobile/web testing
  const cp1 = await prisma.customerPricing.create({ data: { customerId: cust.C02.id, productId: prod.P01.id, specialPrice: 8.5, effectiveDate: new Date(Date.now() - 86400000), isActive: true } });
  const cp2 = await prisma.customerPricing.create({ data: { customerId: cust.C02.id, productId: prod.P03.id, specialPrice: 6.75, effectiveDate: new Date(Date.now() - 86400000), isActive: true } });
  await reg('CustomerPricing', [cp1.id, cp2.id]);
  const exp = await prisma.expense.create({ data: { expenseNumber: `DEMO-${tag}-EXP1`, salesmanId: sales[0].id, category: 'FUEL', amount: 85, date: new Date(), description: 'Demo: van fuel refill', status: 'Pending' } });
  await reg('Expense', exp.id);
  const msg = await prisma.message.create({ data: { senderId: sup.id, recipientId: sales[0].id, body: 'Demo welcome: please verify van stock before starting your route today.', priority: 'NORMAL' } });
  await reg('Message', msg.id);

  const logins = [sup, store, acct, ...sales].map((u) => ({ email: u.email, name: u.name, role: u.role }));
  return {
    password,
    public: {
      tag, logins,
      created: { warehouses: 1, territories: 2, users: logins.length, vans: 2, categories: cats.length, products: PRODUCTS.length, customers: CUSTOMERS.length, routes: 2, beatPlans: 2, promotions: 2, customerPricing: 2, sales: 4, invoices: invoices.length, collections: 2, returns: 1, expenses: 1, messages: 1 },
    },
  };
}

// -------------------------------------------------------------------------------------------------------------- remove

async function schemaGraph(tx) {
  const fks = await tx.$queryRawUnsafe(`
    SELECT cl.relname::text AS child, a.attname::text AS col, pl.relname::text AS parent, pa.attname::text AS pcol, c.confdeltype::text AS ondelete, NOT a.attnotnull AS nullable
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
    JOIN pg_class pl ON pl.oid = c.confrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND n.nspname = current_schema() AND array_length(c.conkey, 1) = 1`);
  const pks = await tx.$queryRawUnsafe(`
    SELECT cl.relname::text AS t, a.attname::text AS col FROM pg_index i
    JOIN pg_class cl ON cl.oid = i.indrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
    WHERE i.indisprimary AND i.indnatts = 1 AND n.nspname = current_schema()`);
  const created = await tx.$queryRawUnsafe(`SELECT table_name::text AS t FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'created_at'`);
  const pk = Object.fromEntries(pks.map((r) => [r.t, r.col]));
  const usable = fks.filter((f) => !SKIP_TABLES.has(f.child) && !SKIP_TABLES.has(f.parent));
  return { fks: usable, pk, hasCreated: new Set(created.map((r) => r.t)) };
}

/** Everything that would be removed or cleared for one batch. Read-only. */
async function plan(tx, batch) {
  const g = await schemaGraph(tx);
  const listed = await tx.demoDataRecord.findMany({ where: { batchId: batch.id }, select: { tableName: true, recordId: true } });
  const closure = new Map(); // table -> Set(pk text)
  const add = (t, id) => { if (!closure.has(t)) closure.set(t, new Set()); const s = closure.get(t); if (s.has(id)) return false; s.add(id); return true; };
  let frontier = new Map();
  const push = (t, id) => { if (add(t, id)) { if (!frontier.has(t)) frontier.set(t, new Set()); frontier.get(t).add(id); } };
  for (const r of listed) if (g.pk[r.tableName]) push(r.tableName, r.recordId);
  const linkRows = new Map(); // `${child}|${col}` -> Map(id -> createdAt)
  const noPk = new Map(); // `${child}|${col}` -> Set(parent value) for tables without a single-column key (join tables)
  const byParent = new Map();
  for (const f of g.fks) { if (!byParent.has(f.parent)) byParent.set(f.parent, []); byParent.get(f.parent).push(f); }

  const loadedAt = batch.loadedAt;
  for (let round = 0; round < 50; round++) {
    while (frontier.size) {
      const current = frontier; frontier = new Map();
      for (const [parent, idSet] of current) {
        const ids = [...idSet];
        for (const f of byParent.get(parent) || []) {
          let values = ids;
          if (f.pcol !== g.pk[parent]) values = (await tx.$queryRawUnsafe(`SELECT ${qi(f.pcol)}::text AS v FROM ${qi(parent)} WHERE ${qi(g.pk[parent])}::text = ANY($1::text[]) AND ${qi(f.pcol)} IS NOT NULL`, ids)).map((r) => r.v);
          if (!values.length) continue;
          const childPk = g.pk[f.child];
          if (!childPk) { const key = `${f.child}|${f.col}`; if (!noPk.has(key)) noPk.set(key, new Set()); values.forEach((v) => noPk.get(key).add(v)); continue; }
          const createdSel = g.hasCreated.has(f.child) ? `, "created_at" AS c` : ', NULL::timestamp AS c';
          const rows = await tx.$queryRawUnsafe(`SELECT ${qi(childPk)}::text AS id${createdSel} FROM ${qi(f.child)} WHERE ${qi(f.col)}::text = ANY($1::text[])`, values);
          const member = !f.nullable || f.ondelete === 'c';
          for (const row of rows) {
            if (member && !ALWAYS_CLEAR.has(f.child)) push(f.child, row.id);
            else { const key = `${f.child}|${f.col}`; if (!linkRows.has(key)) linkRows.set(key, new Map()); linkRows.get(key).set(row.id, row.c); }
          }
        }
      }
    }
    // Optional links: follow the ones that are clearly demo by-products, clear the rest.
    let grew = false;
    for (const [key, rows] of linkRows) {
      const [child] = key.split('|');
      if (MASTER_TABLES.has(child) || ALWAYS_CLEAR.has(child)) continue;
      const candidates = [...rows.entries()].filter(([id, c]) => !(closure.get(child) || new Set()).has(id) && c && new Date(c) >= loadedAt).map(([id]) => id);
      if (!candidates.length) continue;
      const realAnchor = new Set();
      for (const f of g.fks.filter((x) => x.child === child && !x.nullable && (x.parent === 'customers' || x.parent === 'products'))) {
        const refs = await tx.$queryRawUnsafe(`SELECT ${qi(g.pk[child])}::text AS id, ${qi(f.col)}::text AS v FROM ${qi(child)} WHERE ${qi(g.pk[child])}::text = ANY($1::text[])`, candidates);
        for (const r of refs) if (!(closure.get(f.parent) || new Set()).has(r.v)) realAnchor.add(r.id);
      }
      for (const id of candidates) if (!realAnchor.has(id)) { push(child, id); grew = true; }
    }
    if (!grew && !frontier.size) break;
  }

  // What gets cleared instead of removed
  const clear = [];
  for (const [key, rows] of linkRows) {
    const [child, col] = key.split('|');
    const ids = [...rows.keys()].filter((id) => !(closure.get(child) || new Set()).has(id));
    if (ids.length) clear.push({ table: child, column: col, ids });
  }

  // Real documents that contain demo rows
  const blockers = [];
  for (const [t, set] of closure) {
    if (!set.size) continue;
    for (const f of g.fks.filter((x) => x.child === t && (x.ondelete === 'c' || (!x.nullable && LINE_TABLE.test(t))) && x.pcol === g.pk[x.parent])) {
      const refs = await tx.$queryRawUnsafe(`SELECT ${qi(g.pk[t])}::text AS id, ${qi(f.col)}::text AS v FROM ${qi(t)} WHERE ${qi(g.pk[t])}::text = ANY($1::text[]) AND ${qi(f.col)} IS NOT NULL`, [...set]);
      for (const r of refs) if (!(closure.get(f.parent) || new Set()).has(r.v)) blockers.push({ table: t, id: r.id, realParentTable: f.parent, realParentId: r.v });
    }
  }

  const counts = Object.fromEntries([...closure].filter(([, s]) => s.size).map(([t, s]) => [t, s.size]).sort((a, b) => b[1] - a[1]));
  return { g, closure, clear, noPk, blockers, counts };
}

/** ERP export events point at demo rows by id only (no foreign key). Unsent ones are removed; ones the ERP already took stay as evidence. */
async function outboxPlan(tx, closure) {
  const types = ['Invoice', 'Collection', 'StockLedger', 'CreditNote', 'PDC', 'Order', 'SalesReturn', 'DebitNote'];
  const remove = []; let exported = 0;
  for (const type of types) {
    let t; try { t = tableOf(type); } catch { continue; }
    const ids = [...(closure.get(t) || [])];
    if (!ids.length) continue;
    const rows = await tx.integrationOutboxEvent.findMany({ where: { aggregateType: type, aggregateId: { in: ids } }, select: { id: true, status: true } });
    for (const r of rows) { if (r.status === 'EXPORTED') exported++; else remove.push(r.id); }
  }
  return { remove, exported };
}

async function seriesDecision(tx, batch, closure) {
  const snapshot = Array.isArray(batch.seriesSnapshot) ? batch.seriesSnapshot : [];
  if (!snapshot.length) return { rewind: false, reason: 'No numbering snapshot was taken.' };
  const later = [];
  for (const model of NUMBERED_MODELS) {
    let t; try { t = tableOf(model); } catch { continue; }
    const ids = [...(closure.get(t) || [])];
    const rows = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${qi(t)} WHERE "created_at" >= $1 AND NOT ("id"::text = ANY($2::text[]))`, batch.loadedAt, ids);
    if (rows[0].n > 0) later.push(`${t} (${rows[0].n})`);
  }
  const invIds = [...(closure.get(tableOf('Invoice')) || [])];
  const submitted = invIds.length ? (await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${qi(tableOf('Invoice'))} WHERE "id" = ANY($1::text[]) AND "submission_status" = 'SUBMITTED'`, invIds))[0].n : 0;
  if (submitted) return { rewind: false, reason: `${submitted} demo invoice(s) were submitted for e-invoicing, so their numbers are not reused.` };
  if (later.length) return { rewind: false, reason: `Other documents were numbered after the demo data was loaded (${later.join(', ')}), so the numbers used by demo documents stay unused.` };
  return { rewind: true, snapshot };
}

async function preview() {
  const batch = await activeBatch();
  if (!batch) throw new DemoDataError('No demo data is loaded', 404, 'DEMO_NOT_LOADED');
  return db.prisma.$transaction(async (tx) => {
    const p = await plan(tx, batch);
    const s = await seriesDecision(tx, batch, p.closure);
    const o = await outboxPlan(tx, p.closure);
    if (o.remove.length) p.counts.integration_outbox_events = o.remove.length;
    return {
      batchId: batch.id, loadedAt: batch.loadedAt,
      erpAlreadyExported: o.exported,
      remove: p.counts,
      totalRows: Object.values(p.counts).reduce((a, b) => a + b, 0),
      clear: p.clear.map((c) => ({ table: c.table, column: c.column, rows: c.ids.length })),
      blockers: p.blockers.slice(0, 50), blocked: p.blockers.length > 0,
      numbering: s.rewind ? 'Document numbers used by demo documents will be given back.' : s.reason,
    };
  }, { timeout: 120000 });
}

async function deleteRows(tx, p) {
  const { g, closure } = p;
  // 1. clear optional links that stay
  for (const c of p.clear) await tx.$executeRawUnsafe(`UPDATE ${qi(c.table)} SET ${qi(c.column)} = NULL WHERE ${qi(g.pk[c.table])}::text = ANY($1::text[])`, c.ids);
  // 2. join tables without a key
  for (const [key, vals] of p.noPk) { const [child, col] = key.split('|'); await tx.$executeRawUnsafe(`DELETE FROM ${qi(child)} WHERE ${qi(col)}::text = ANY($1::text[])`, [...vals]); }
  // 3. links inside the removed set that would block the order (self references, cycles): clear the optional ones
  for (const f of g.fks) {
    if (!f.nullable || !closure.has(f.child) || !closure.has(f.parent)) continue;
    await tx.$executeRawUnsafe(`UPDATE ${qi(f.child)} SET ${qi(f.col)} = NULL WHERE ${qi(g.pk[f.child])}::text = ANY($1::text[]) AND ${qi(f.col)} IS NOT NULL`, [...closure.get(f.child)]);
  }
  // 4. delete children before parents
  const tables = [...closure.keys()].filter((t) => closure.get(t).size);
  const deps = new Map(tables.map((t) => [t, new Set()])); // table -> tables that must go first
  for (const f of g.fks) if (!f.nullable && f.child !== f.parent && deps.has(f.child) && deps.has(f.parent)) deps.get(f.parent).add(f.child);
  const done = new Set(); const order = [];
  while (order.length < tables.length) {
    const ready = tables.filter((t) => !done.has(t) && [...deps.get(t)].every((d) => done.has(d)));
    if (!ready.length) throw new DemoDataError(`Cannot order the removal (tables ${tables.filter((t) => !done.has(t)).join(', ')} depend on each other)`, 500, 'DEMO_REMOVE_ORDER');
    for (const t of ready) { done.add(t); order.push(t); }
  }
  let removed = 0;
  for (const t of order) removed += await tx.$executeRawUnsafe(`DELETE FROM ${qi(t)} WHERE ${qi(g.pk[t])}::text = ANY($1::text[])`, [...closure.get(t)]);
  return removed;
}

async function removeBatch(batch, { force = false } = {}) {
  return db.prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(724011)');
    const p = await plan(tx, batch);
    if (p.blockers.length && !force) throw new DemoDataError('Real documents contain demo data, so nothing was removed. Cancel or correct those documents first.', 409, 'DEMO_IN_REAL_DOCUMENTS', p.blockers.slice(0, 50));
    if (p.blockers.length) throw new DemoDataError('Real documents contain demo data', 409, 'DEMO_IN_REAL_DOCUMENTS', p.blockers.slice(0, 50));
    const s = await seriesDecision(tx, batch, p.closure);
    const o = await outboxPlan(tx, p.closure);
    let removed = await deleteRows(tx, p);
    if (o.remove.length) { removed += (await tx.integrationOutboxEvent.deleteMany({ where: { id: { in: o.remove } } })).count; p.counts.integration_outbox_events = o.remove.length; }
    if (s.rewind) {
      for (const row of s.snapshot) await tx.documentSeries.updateMany({ where: { id: row.id, nextNo: { gt: row.nextNo } }, data: { nextNo: row.nextNo } });
      // Series first used by demo documents were created at 1 when first used; they start at 1 again.
      await tx.documentSeries.updateMany({ where: { id: { notIn: s.snapshot.map((r) => r.id) } }, data: { nextNo: 1 } });
    }
    await tx.demoDataRecord.deleteMany({ where: { batchId: batch.id } });
    await tx.demoDataBatch.update({ where: { id: batch.id }, data: { status: 'REMOVED', finishedAt: new Date() } });
    return { removed, tables: p.counts, erpAlreadyExported: o.exported, cleared: p.clear.map((c) => ({ table: c.table, column: c.column, rows: c.ids.length })), numbering: s.rewind ? 'Document numbers were given back.' : s.reason };
  }, { timeout: 300000 });
}

async function remove({ confirm }) {
  if (confirm !== CONFIRM_REMOVE) throw new DemoDataError(`Type ${CONFIRM_REMOVE} to confirm`, 400, 'CONFIRMATION_REQUIRED');
  const batch = await activeBatch();
  if (!batch) throw new DemoDataError('No demo data is loaded', 404, 'DEMO_NOT_LOADED');
  if (batch.status === 'LOADING') throw new DemoDataError('Demo data is still loading', 409, 'DEMO_LOADING');
  return { batchId: batch.id, ...(await removeBatch(batch)) };
}

async function keep({ confirm }) {
  if (confirm !== CONFIRM_KEEP) throw new DemoDataError(`Type ${CONFIRM_KEEP} to confirm`, 400, 'CONFIRMATION_REQUIRED');
  const batch = await activeBatch();
  if (!batch) throw new DemoDataError('No demo data is loaded', 404, 'DEMO_NOT_LOADED');
  if (batch.status === 'LOADING') throw new DemoDataError('Demo data is still loading', 409, 'DEMO_LOADING');
  await db.prisma.$transaction([
    db.prisma.demoDataRecord.deleteMany({ where: { batchId: batch.id } }),
    db.prisma.demoDataBatch.update({ where: { id: batch.id }, data: { status: 'KEPT', finishedAt: new Date() } }),
  ]);
  return { batchId: batch.id, status: 'KEPT' };
}

module.exports = { status, load, preview, remove, keep, loadAllowed, DemoDataError, CONFIRM_REMOVE, CONFIRM_KEEP };
