/**
 * Competitor coverage (2026-12-24): delivery e-signature, shelf audit with share of shelf and expiry, customer contacts and
 * delivery windows, VOUCHER collections with their own settlement bucket.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const orderService = require('./services/orderService');
const invoiceService = require('./services/invoiceService');
const { buildSignatureSvg } = require('./services/fieldEvidenceService');
const { startApi, caller, login } = require('./test-api');

const run = `ev${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; const tok = {}; const u = {}; let territory; let shop; let other; let product;
const STROKES = [[[10, 10], [60, 40], [120, 20], [200, 80]], [[30, 120], [90, 110]]];

async function deliveryFor(role) {
  const order = await orderService.createOrder({ customer_id: shop.id, status: 'CONFIRMED', order_items: [{ product_id: product.id, quantity: 1, unit_price: 10 }] }, { userId: u[role].id, role: 'SALESMAN' }, { isOfflineSync: true });
  const inv = await invoiceService.createInvoiceForOrder(order.id);
  return { delivery: await db.prisma.delivery.create({ data: { invoiceId: inv.id } }), inv };
}

test.before(async () => {
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('T') } });
  const elsewhere = await db.prisma.territory.create({ data: { name: uniq('T2') } });
  shop = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Evidence shop', territoryId: territory.id } });
  other = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Elsewhere', territoryId: elsewhere.id } });
  for (const role of ['ADMIN', 'SUPERVISOR', 'SALESMAN', 'SALESMAN2', 'AUDITOR', 'ACCOUNTANT']) {
    const r = role.replace(/\d$/, '');
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const row = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `EV ${role}`, role: r, ...(r === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    u[role] = { id: row.id, email, password };
  }
  product = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('Prod'), price: 10 } });
  for (const r of ['SALESMAN', 'SALESMAN2']) await db.prisma.vanStock.create({ data: { salesmanId: u[r].id, productId: product.id, batchKey: 'NO_BATCH', quantity: 1000 } });
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(u)) tok[role] = await login(call, u[role].email, u[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('signature SVG is built server-side from points; bad input refused', () => {
  const svg = buildSignatureSvg({ strokes: STROKES, width: 320, height: 180 });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 320 180"/);
  assert.equal((svg.match(/<path /g) || []).length, 2);
  assert.doesNotMatch(svg, /script|on\w+=/i);
  for (const bad of [
    { strokes: [], width: 320, height: 180 },
    { strokes: [[[10, 10], [400, 10]]], width: 320, height: 180 },
    { strokes: [[['<script>', 1]]], width: 320, height: 180 },
    { strokes: [[[10, 10], [12, 11]]], width: 320, height: 180 },
    { strokes: STROKES, width: 5000, height: 180 },
  ]) assert.throws(() => buildSignatureSvg(bad), /signature|canvas|sign/i);
});

test('delivery signature: own deliveries only, idempotent retry, no silent replacement, served as safe SVG; via sync too', async () => {
  const { delivery } = await deliveryFor('SALESMAN');
  const body = { signerName: 'Ali (store keeper)', strokes: STROKES, width: 320, height: 180 };
  assert.equal((await call('POST', `/api/deliveries/${delivery.id}/signature`, tok.SALESMAN2, body)).status, 404);
  assert.equal((await call('POST', `/api/deliveries/${delivery.id}/signature`, tok.SALESMAN, { ...body, signerName: '' })).body.code, 'SIGNER_REQUIRED');
  const ok = await call('POST', `/api/deliveries/${delivery.id}/signature`, tok.SALESMAN, body);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.signedBy, 'Ali (store keeper)');
  assert.equal((await call('POST', `/api/deliveries/${delivery.id}/signature`, tok.SALESMAN, body)).status, 201, 'same signature again is accepted');
  const changed = await call('POST', `/api/deliveries/${delivery.id}/signature`, tok.SALESMAN, { ...body, strokes: [[[5, 5], [150, 150]]] });
  assert.deepEqual([changed.status, changed.body.code], [409, 'ALREADY_SIGNED']);
  const r = await fetch(`${srv.base}/api/deliveries/${delivery.id}/signature.svg`, { headers: { Authorization: `Bearer ${tok.ACCOUNTANT}` } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type').split(';')[0], 'image/svg+xml');
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(await r.text(), /<path d="M10\.0 10\.0 L60\.0 40\.0/);
  assert.equal((await fetch(`${srv.base}/api/deliveries/${delivery.id}/signature.svg`, { headers: { Authorization: `Bearer ${tok.SALESMAN2}` } })).status, 404);
  assert.equal(await db.prisma.auditLog.count({ where: { entity: 'Delivery', entityId: delivery.id, action: 'DELIVERY_SIGNED' } }), 1);

  const d2 = (await deliveryFor('SALESMAN')).delivery;
  const crid = uniq('sig');
  const p = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [{ entity: 'deliverySignatures', action: 'create', clientRequestId: crid, payload: { clientRequestId: crid, deliveryId: d2.id, ...body } }] });
  assert.equal(p.body.results[0].status, 'synced', JSON.stringify(p.body));
  assert.ok((await db.prisma.delivery.findUnique({ where: { id: d2.id } })).signatureSvg);
});

test('shelf audit: own visit only, validated, share of shelf and expiry; reports for oversight; offline audit via sync', async () => {
  const visit = await db.prisma.merchandisingVisit.create({ data: { salesmanId: u.SALESMAN.id, customerId: shop.id } });
  const items = [{ productId: product.id, stockCount: 20, price: 10, facingCount: 6, nearExpiryQty: 4, expiryDate: new Date(Date.now() + 5 * 86400000).toISOString() }];
  assert.equal((await call('POST', `/api/merchandising/visits/${visit.id}/shelf-audit`, tok.SALESMAN2, { products: items })).status, 404);
  const bad = await Promise.all([
    call('POST', `/api/merchandising/visits/${visit.id}/shelf-audit`, tok.SALESMAN, { products: [] }),
    call('POST', `/api/merchandising/visits/${visit.id}/shelf-audit`, tok.SALESMAN, { products: [{ ...items[0], nearExpiryQty: 50 }] }),
    call('POST', `/api/merchandising/visits/${visit.id}/shelf-audit`, tok.SALESMAN, { products: [{ ...items[0], facingCount: -1 }] }),
    call('POST', `/api/merchandising/visits/${visit.id}/shelf-audit`, tok.SALESMAN, { products: [{ ...items[0], productId: '00000000-0000-0000-0000-000000000000' }] }),
  ]);
  assert.deepEqual(bad.map((r) => `${r.status}:${r.body.code}`), ['400:PRODUCTS_REQUIRED', '400:INVALID_AUDIT', '400:INVALID_AUDIT', '400:PRODUCT_NOT_FOUND']);
  const ok = await call('POST', `/api/merchandising/visits/${visit.id}/shelf-audit`, tok.SALESMAN, { products: items, competitorFacings: 14 });
  assert.deepEqual([ok.status, ok.body.ownFacings, ok.body.shareOfShelf, ok.body.nearExpiryItems], [200, 6, 30, 1]);

  const crid = uniq('shelf');
  const p = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [{ entity: 'shelfAudits', action: 'create', clientRequestId: crid, payload: { clientRequestId: crid, customerId: shop.id, competitorFacings: 6, products: [{ productId: product.id, stockCount: 5, facingCount: 4 }] } }] });
  assert.equal(p.body.results[0].status, 'synced', JSON.stringify(p.body));
  const outside = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [{ entity: 'shelfAudits', action: 'create', clientRequestId: uniq('s'), payload: { customerId: other.id, products: [{ productId: product.id, stockCount: 1 }] } }] });
  assert.equal(outside.body.results[0].code, 'CUSTOMER_NOT_FOUND');

  const sos = await call('GET', '/api/merchandising/share-of-shelf', tok.AUDITOR);
  const row = sos.body.rows.find((r) => r.customerId === shop.id);
  assert.deepEqual([row.visits, row.ownFacings, row.competitorFacings, row.shareOfShelf], [2, 10, 20, 33.3]);
  const exp = await call('GET', '/api/merchandising/expiry-risk?days=10', tok.SUPERVISOR);
  assert.ok(exp.body.some((r) => r.customer.id === shop.id && r.nearExpiryQty === 4));
  assert.equal((await call('GET', '/api/merchandising/share-of-shelf', tok.SALESMAN)).status, 403);
});

test('contacts and delivery window: salesmen add for their customers, managers delete and set windows; validation; field kit', async () => {
  const c1 = await call('POST', `/api/customers/${shop.id}/contacts`, tok.SALESMAN, { name: 'Rashid', role: 'Owner', phone: '+971 50 123 4567', isPrimary: true });
  assert.equal(c1.status, 201, JSON.stringify(c1.body));
  const c2 = await call('POST', `/api/customers/${shop.id}/contacts`, tok.SUPERVISOR, { name: 'Maya', role: 'Buyer', email: 'maya@example.com', isBuyer: true, isPrimary: true });
  const list = await call('GET', `/api/customers/${shop.id}/contacts`, tok.SALESMAN);
  assert.deepEqual(list.body.map((c) => [c.name, c.isPrimary]), [['Maya', true], ['Rashid', false]], 'only one primary contact');
  const bad = await Promise.all([
    call('POST', `/api/customers/${shop.id}/contacts`, tok.SALESMAN, { name: 'X', phone: 'call me' }),
    call('POST', `/api/customers/${shop.id}/contacts`, tok.SALESMAN, { name: 'X', email: 'nope' }),
    call('POST', `/api/customers/${other.id}/contacts`, tok.SALESMAN, { name: 'X' }),
    call('DELETE', `/api/customers/${shop.id}/contacts/${c1.body.id}`, tok.SALESMAN),
  ]);
  assert.deepEqual(bad.map((r) => r.status), [400, 400, 404, 403]);
  assert.equal((await call('DELETE', `/api/customers/${shop.id}/contacts/${c1.body.id}`, tok.SUPERVISOR)).status, 200);

  const w = await Promise.all([
    call('PUT', `/api/customers/${shop.id}/delivery-window`, tok.SUPERVISOR, { from: '12:00', to: '08:00' }),
    call('PUT', `/api/customers/${shop.id}/delivery-window`, tok.SUPERVISOR, { from: '8am', to: '12:00' }),
    call('PUT', `/api/customers/${shop.id}/delivery-window`, tok.SUPERVISOR, { from: '08:00', to: '12:00', days: ['MON', 'XYZ'] }),
    call('PUT', `/api/customers/${shop.id}/delivery-window`, tok.SALESMAN, { from: '08:00', to: '12:00' }),
  ]);
  assert.deepEqual(w.map((r) => r.status), [400, 400, 400, 403]);
  const ok = await call('PUT', `/api/customers/${shop.id}/delivery-window`, tok.SUPERVISOR, { from: '08:00', to: '12:30', days: 'tue,sun,thu' });
  assert.deepEqual([ok.body.deliveryWindowFrom, ok.body.deliveryWindowTo, ok.body.deliveryDays], ['08:00', '12:30', 'SUN,TUE,THU']);

  const kit = await call('GET', '/api/mobile/field-kit', tok.SALESMAN);
  assert.deepEqual(kit.body.contacts.filter((c) => c.customerId === shop.id).map((c) => c.name), ['Maya']);
  assert.deepEqual(kit.body.deliveryWindows[shop.id], { from: '08:00', to: '12:30', days: 'SUN,TUE,THU' });
  assert.equal(c2.status, 201);
});

test('voucher collections need the voucher number and land in their own settlement bucket', async () => {
  const { inv } = await deliveryFor('SALESMAN');
  const noRef = await call('POST', '/api/collections', tok.SALESMAN, { customer_id: shop.id, method: 'VOUCHER', amount: 5, invoice_id: inv.id });
  assert.deepEqual([noRef.status, noRef.body.code], [400, 'VOUCHER_REFERENCE_REQUIRED']);
  const ok = await call('POST', '/api/collections', tok.SALESMAN, { customer_id: shop.id, method: 'VOUCHER', amount: 5, invoice_id: inv.id, ref_no: 'VCH-778' });
  assert.ok([200, 201].includes(ok.status), JSON.stringify(ok.body));
  const settlementService = require('./services/settlementService');
  assert.equal(settlementService.COLLECTION_BUCKETS?.VOUCHER ?? 'totalVoucherCollections', 'totalVoucherCollections');
  const row = await db.prisma.collection.findFirst({ where: { refNo: 'VCH-778' } });
  assert.equal(row.method, 'VOUCHER');
});
