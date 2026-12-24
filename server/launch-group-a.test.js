/**
 * Launch readiness report, group A "Recommended" items (2026-12-24):
 *   1. orders.total_amount / total_discount_amount are calculated by the server (orderTotals.js) on every order path, equal to
 *      the invoice grand total, and the backfill script fixes existing rows (dry run by default, guarded --apply, idempotent);
 *   2. GET /api/files/:filename serves a file only to its uploader and back-office roles;
 *   3. POST /api/deliveries/:id/proof exists (note and/or photo, append-only, salesman scope, audited).
 * Run through scripts/run-tests.js (isolated scratch database, real API process).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
const bcrypt = require('bcryptjs');
const db = require('./database');
const orderService = require('./services/orderService');
const invoiceService = require('./services/invoiceService');
const { computeOrderTotals } = require('./services/orderTotals');
const { startApi, caller, login } = require('./test-api');

const run = `ga${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
const n = (v) => Math.round(Number(v) * 100) / 100;
let srv; let call; let territory; const ctx = {}; const tok = {};
const ROLES = ['ADMIN', 'ACCOUNTANT', 'SALESMAN', 'SALESMAN2', 'WAREHOUSE', 'AUDITOR'];
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

async function product(price, { vatClass, van = 1000 } = {}) {
  const p = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('GA product'), price, ...(vatClass ? { vatClass, vatPercentage: vatClass === 'STANDARD5' ? 5 : 0 } : {}) } });
  if (van) for (const r of ['SALESMAN', 'SALESMAN2']) await db.prisma.vanStock.create({ data: { salesmanId: ctx[r].userId, productId: p.id, batchKey: 'NO_BATCH', quantity: van } });
  return p;
}
const customer = () => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('GA customer'), territoryId: territory.id } });

async function upload(pathname, token, field = 'photo', buf = PNG, type = 'image/png') {
  const fd = new FormData();
  fd.append(field, new Blob([buf], { type }), 'proof.png');
  const r = await fetch(srv.base + pathname, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Mobile-Client': 'vansales-native' }, body: fd });
  let body = null; try { body = await r.json(); } catch { /* none */ }
  return { status: r.status, body };
}
const download = async (url, token) => (await fetch(srv.base + url, { headers: { Authorization: `Bearer ${token}` } })).status;

async function deliveryFor(salesmanRole) {
  const p = await product(10); const c = await customer();
  const order = await orderService.createOrder({ customer_id: c.id, status: 'CONFIRMED', order_items: [{ product_id: p.id, quantity: 2, unit_price: 10 }] }, ctx[salesmanRole], { isOfflineSync: true });
  const inv = await invoiceService.createInvoiceForOrder(order.id);
  return db.prisma.delivery.create({ data: { invoiceId: inv.id } });
}

test.before(async () => {
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('TER') } });
  for (const key of ROLES) {
    const role = key.replace(/\d+$/, '');
    const email = `${uniq(key)}@example.com`; const password = `Pw-${run}-${key}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `GA ${key}`, role, ...(role === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    ctx[key] = { userId: u.id, role, email }; tok[key] = { email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const key of ROLES) tok[key] = await login(call, tok[key].email, tok[key].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

/* ---------------- 1. order totals ---------------- */

test('totals: computeOrderTotals matches the invoice rules (mixed VAT classes, line and invoice discounts, free goods)', () => {
  const t = computeOrderTotals([
    { quantity: 10, unitPrice: 10, totalPrice: 90, product: { vatClass: 'STANDARD5', vatPercentage: 5 } }, // 10 off
    { quantity: 4, unitPrice: 25, totalPrice: 100, product: { vatClass: 'ZERO', vatPercentage: 0 } },
    { quantity: 3, unitPrice: 0, totalPrice: 0, product: { vatClass: 'STANDARD5', vatPercentage: 5 } }, // free good
  ], 19);
  // invoice discount 19 split pro rata over 90 / 100: 9.00 / 10.00 -> 81 ex-VAT + 4.05 VAT, 90 zero-rated
  assert.deepEqual({ total: t.totalAmount, disc: t.totalDiscountAmount, sub: t.subtotal, tax: t.taxTotal }, { total: 175.05, disc: 29, sub: 171, tax: 4.05 });
  assert.deepEqual(computeOrderTotals([], 0), { totalAmount: 0, totalDiscountAmount: 0, subtotal: 0, taxTotal: 0 });
});

test('totals: client total is ignored on the salesman/sync path; stored total = VAT-inclusive = invoice grand total', async () => {
  const p = await product(12.5); const c = await customer();
  const order = await orderService.createOrder({ customer_id: c.id, status: 'CONFIRMED', total_amount: 1, order_items: [{ product_id: p.id, quantity: 8, unit_price: 12.5 }] }, ctx.SALESMAN, { isOfflineSync: true });
  const stored = await db.prisma.order.findUnique({ where: { id: order.id } });
  const inv = await invoiceService.createInvoiceForOrder(order.id);
  assert.deepEqual([n(order.totalAmount), n(stored.totalAmount), n(stored.totalDiscountAmount), n(inv.grandTotal)], [105, 105, 0, 105]);
});

test('totals: office order through the API (pre-VAT client total) is stored VAT-inclusive with its discounts', async () => {
  const p = await product(20); const c = await customer();
  const r = await call('POST', '/api/orders', tok.ADMIN, { customer_id: c.id, status: 'PENDING', order_type: 'OFFICE', total_amount: 180, invoice_discount: 10, order_items: [{ product_id: p.id, quantity: 10, unit_price: 20, discount: 10 }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.id || r.body.order?.id;
  const stored = await db.prisma.order.findUnique({ where: { id } });
  const inv = await invoiceService.createInvoiceForOrder(id);
  // 200 - 10 line - 10 invoice = 180 ex VAT + 9.00 VAT
  assert.deepEqual([n(stored.totalAmount), n(stored.totalDiscountAmount), n(inv.grandTotal)], [189, 20, 189]);
});

test('totals: backfill script — dry run changes nothing, --apply needs --confirm-database, apply fixes rows, second run is a no-op', async () => {
  const p = await product(10); const c = await customer();
  const o = await orderService.createOrder({ customer_id: c.id, status: 'CONFIRMED', order_items: [{ product_id: p.id, quantity: 3, unit_price: 10 }] }, ctx.SALESMAN, { isOfflineSync: true });
  await db.prisma.order.update({ where: { id: o.id }, data: { totalAmount: 30, totalDiscountAmount: 0 } }); // legacy pre-VAT value
  const script = path.join(__dirname, '..', 'scripts', 'recalculate-order-totals.js');
  const env = { ...process.env };
  const runIt = (...args) => JSON.parse(execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8' }).split('\nDry run only')[0]);
  const dry = runIt();
  assert.equal(dry.mode, 'DRY_RUN');
  assert.ok(dry.orders === undefined && dry.changed >= 1 && dry.largestDifferences.some((d) => d.id === o.id && d.before === 30 && d.after === 31.5));
  assert.equal(n((await db.prisma.order.findUnique({ where: { id: o.id } })).totalAmount), 30, 'dry run wrote nothing');
  assert.throws(() => execFileSync(process.execPath, [script, '--apply'], { env, encoding: 'utf8', stdio: 'pipe' }), /confirm-database/);
  const dbName = new URL(process.env.DATABASE_URL).pathname.slice(1);
  const applied = runIt('--apply', `--confirm-database=${dbName}`);
  assert.equal(applied.mode, 'APPLY');
  assert.equal(n((await db.prisma.order.findUnique({ where: { id: o.id } })).totalAmount), 31.5);
  assert.equal(runIt().changed, 0, 'idempotent');
  assert.ok(await db.prisma.auditLog.findFirst({ where: { action: 'ORDER_TOTALS_RECALCULATED' } }));
});

/* ---------------- 2. file ownership ---------------- */

test('files: uploader and back-office roles can download; another salesman cannot (404); unknown and legacy files', async () => {
  const up = await upload('/api/merchandising/photos', tok.SALESMAN);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const url = up.body.photoUrl;
  const rec = await db.prisma.storedFile.findUnique({ where: { filename: url.split('/').pop() } });
  assert.equal(rec.uploadedById, ctx.SALESMAN.userId);
  const status = {};
  for (const key of ROLES) status[key] = await download(url, tok[key]);
  assert.deepEqual(status, { ADMIN: 200, ACCOUNTANT: 200, SALESMAN: 200, SALESMAN2: 404, WAREHOUSE: 200, AUDITOR: 200 });
  assert.equal(await download('/api/files/does-not-exist.png', tok.ADMIN), 404);
  // a file stored before ownership was recorded: back office only
  await db.prisma.storedFile.delete({ where: { filename: rec.filename } });
  assert.deepEqual([await download(url, tok.SALESMAN), await download(url, tok.ADMIN)], [404, 200]);
  assert.equal((await fetch(srv.base + url)).status, 401);
});

/* ---------------- 3. delivery proof ---------------- */

test('proof: note via JSON is appended (never overwrites), status unchanged, audited; validation errors', async () => {
  const d = await deliveryFor('SALESMAN');
  const a = await call('POST', `/api/deliveries/${d.id}/proof`, tok.SALESMAN, { proofNotes: 'Received by store keeper', proofDate: '2026-12-24T08:00:00.000Z' });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const b = await call('POST', `/api/deliveries/${d.id}/proof`, tok.SALESMAN, { proofNotes: 'GRN 4471' });
  assert.equal(b.status, 201);
  const row = await db.prisma.delivery.findUnique({ where: { id: d.id } });
  const lines = row.notes.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\[Proof \S+ \(device 2026-12-24T08:00:00\.000Z\) by .+\] Received by store keeper$/);
  assert.match(lines[1], /GRN 4471$/);
  assert.equal(row.status, 'PENDING');
  assert.equal(await db.prisma.auditLog.count({ where: { entity: 'Delivery', entityId: d.id, action: 'DELIVERY_PROOF_ADDED' } }), 2);
  const bad = await Promise.all([
    call('POST', `/api/deliveries/${d.id}/proof`, tok.SALESMAN, { proofNotes: '   ' }),
    call('POST', `/api/deliveries/${d.id}/proof`, tok.SALESMAN, { proofNotes: 'x'.repeat(1001) }),
    call('POST', `/api/deliveries/00000000-0000-0000-0000-000000000000/proof`, tok.SALESMAN, { proofNotes: 'x' }),
  ]);
  assert.deepEqual(bad.map((r) => `${r.status}:${r.body?.code}`), ['400:PROOF_REQUIRED', '400:PROOF_TOO_LONG', '404:DELIVERY_NOT_FOUND']);
});

test('proof: another salesman gets 404; office may add; AUDITOR is refused by the write guard', async () => {
  const d = await deliveryFor('SALESMAN');
  const r = await Promise.all([
    call('POST', `/api/deliveries/${d.id}/proof`, tok.SALESMAN2, { proofNotes: 'not mine' }),
    call('POST', `/api/deliveries/${d.id}/proof`, tok.ACCOUNTANT, { proofNotes: 'office check' }),
    call('POST', `/api/deliveries/${d.id}/proof`, tok.AUDITOR, { proofNotes: 'x' }),
  ]);
  assert.deepEqual(r.map((x) => x.status), [404, 201, 403]);
  const row = await db.prisma.delivery.findUnique({ where: { id: d.id } });
  assert.doesNotMatch(row.notes, /not mine/);
});

test('proof: photo upload sets proof_url, the file belongs to the uploader, a second photo replaces it and is named in the note', async () => {
  const d = await deliveryFor('SALESMAN');
  const first = await upload(`/api/deliveries/${d.id}/proof`, tok.SALESMAN, 'proof');
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const url1 = first.body.delivery.proofUrl;
  assert.match(url1, /^\/api\/files\/[0-9a-f-]+\.png$/);
  assert.deepEqual([await download(url1, tok.SALESMAN), await download(url1, tok.SALESMAN2), await download(url1, tok.WAREHOUSE)], [200, 404, 200]);
  const second = await upload(`/api/deliveries/${d.id}/proof`, tok.SALESMAN, 'proof');
  const row = await db.prisma.delivery.findUnique({ where: { id: d.id } });
  assert.equal(row.proofUrl, second.body.delivery.proofUrl);
  assert.ok(row.notes.includes(`replaces ${url1}`));
  const fake = await upload(`/api/deliveries/${d.id}/proof`, tok.SALESMAN, 'proof', Buffer.from('not a png at all'), 'image/png');
  assert.equal(fake.status, 400);
});

test('mobile: the proof action uses an in-app dialog (Alert.prompt is iOS-only) and posts to the new route', () => {
  const src = require('fs').readFileSync(path.join(__dirname, '..', 'mobile-app', 'src', 'screens', 'deliveries', 'DeliveriesScreen.tsx'), 'utf8');
  assert.doesNotMatch(src, /Alert\.prompt\(/);
  assert.match(src, /testID="delivery-proof-dialog"/);
  assert.match(src, /`\/deliveries\/\$\{proofFor\.id\}\/proof`/);
});
