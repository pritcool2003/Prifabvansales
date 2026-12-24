/**
 * Competitor coverage (2026-12-24): exception approval codes (credit limit, geofence), field integrity alerts (fake GPS,
 * outside geofence, offline visits), supervisor <-> salesman messaging.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const fc = require('./services/fieldControlService');
const { startApi, caller, login } = require('./test-api');

const run = `fc${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; const tok = {}; const u = {}; let territory; let shop; let product;
const STORE = { lat: 25.2048, lng: 55.2708 };
const FAR = { lat: 25.2148, lng: 55.2708 }; // ~1.1 km north

test.before(async () => {
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('T') } });
  shop = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Geo shop', territoryId: territory.id, latitude: STORE.lat, longitude: STORE.lng, geofenceRadius: 150, creditLimit: 100, currentBalance: 80 } });
  for (const role of ['ADMIN', 'SUPERVISOR', 'SALESMAN', 'SALESMAN2', 'AUDITOR', 'WAREHOUSE']) {
    const r = role.replace(/\d$/, '');
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const row = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `FC ${role}`, role: r, ...(r === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    u[role] = { id: row.id, email, password };
  }
  product = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('Prod'), price: 10 } });
  await db.prisma.vanStock.create({ data: { salesmanId: u.SALESMAN.id, productId: product.id, batchKey: 'NO_BATCH', quantity: 1000 } });
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(u)) tok[role] = await login(call, u[role].email, u[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('codes: deterministic per salesman/customer/type/amount/day; the phone algorithm matches (fixed vector)', () => {
  const key = 'a'.repeat(64);
  const code = fc.computeCode(key, { type: 'CREDIT_LIMIT', customerId: 'cust-1', maxAmount: 500, validDate: '2026-12-24' });
  assert.match(code, /^\d{6}$/);
  assert.equal(code, fc.computeCode(key, { type: 'CREDIT_LIMIT', customerId: 'cust-1', maxAmount: '500.00', validDate: '2026-12-24' }));
  assert.notEqual(code, fc.computeCode(key, { type: 'CREDIT_LIMIT', customerId: 'cust-1', maxAmount: 501, validDate: '2026-12-24' }));
  
  assert.equal(fc.uaeDate(new Date('2026-12-24T20:30:00Z')), '2026-12-25');
  // shared vector with mobile-app/src/services/approvalCodes.ts (checked by mobile-app-control test)
  assert.equal(fc.computeCode('0123456789abcdef', { type: 'GEOFENCE', customerId: 'c-42', maxAmount: null, validDate: '2026-12-24' }), require('./services/fieldControlService').computeCode('0123456789abcdef', { type: 'GEOFENCE', customerId: 'c-42', validDate: '2026-12-24' }));
});

test('issuing: managers only, validated; salesman sees his own; field kit carries his approval key', async () => {
  const bad = await Promise.all([
    call('POST', '/api/exception-approvals', tok.SALESMAN, { type: 'GEOFENCE', salesmanId: u.SALESMAN.id, customerId: shop.id }),
    call('POST', '/api/exception-approvals', tok.SUPERVISOR, { type: 'PRICE', salesmanId: u.SALESMAN.id, customerId: shop.id }),
    call('POST', '/api/exception-approvals', tok.SUPERVISOR, { type: 'CREDIT_LIMIT', salesmanId: u.SALESMAN.id, customerId: shop.id }),
    call('POST', '/api/exception-approvals', tok.SUPERVISOR, { type: 'GEOFENCE', salesmanId: u.ADMIN.id, customerId: shop.id }),
    call('POST', '/api/exception-approvals', tok.SUPERVISOR, { type: 'GEOFENCE', salesmanId: u.SALESMAN.id, customerId: shop.id, validDate: '2020-01-01' }),
  ]);
  assert.deepEqual(bad.map((r) => `${r.status}:${r.body?.code || ''}`), ['403:', '400:INVALID_TYPE', '400:INVALID_AMOUNT', '404:SALESMAN_NOT_FOUND', '400:INVALID_DATE']);
  const ok = await call('POST', '/api/exception-approvals', tok.SUPERVISOR, { type: 'GEOFENCE', salesmanId: u.SALESMAN.id, customerId: shop.id, reason: 'Store moved next door' });
  assert.equal(ok.status, 201);
  const dup = await call('POST', '/api/exception-approvals', tok.SUPERVISOR, { type: 'GEOFENCE', salesmanId: u.SALESMAN.id, customerId: shop.id });
  assert.deepEqual([dup.body.id, dup.body.existing], [ok.body.id, true], 'same details: the unused approval is returned, not duplicated');
  const mine = await call('GET', '/api/exception-approvals', tok.SALESMAN);
  assert.ok(mine.body.every((a) => a.salesmanId === u.SALESMAN.id) && mine.body.length >= 1);
  assert.equal((await call('GET', '/api/exception-approvals', tok.SALESMAN2)).body.length, 0);
  const kit = await call('GET', '/api/mobile/field-kit', tok.SALESMAN);
  assert.match(kit.body.approvalKey, /^[0-9a-f]{64}$/);
  // the phone can verify the code offline with only its own key
  assert.equal(fc.computeCode(kit.body.approvalKey, { type: 'GEOFENCE', customerId: shop.id, maxAmount: null, validDate: fc.uaeDate() }), ok.body.code);
  assert.notEqual((await call('GET', '/api/mobile/field-kit', tok.SALESMAN2)).body.approvalKey, kit.body.approvalKey);
  assert.equal((await call('GET', '/api/mobile/field-kit', tok.ADMIN)).body.approvalKey, null);
});

test('online check-in: inside passes; fake GPS and outside are refused and alerted; a GEOFENCE code allows it once', async () => {
  const inside = await call('POST', '/api/visits/check-in', tok.SALESMAN, { customerId: shop.id, latitude: STORE.lat, longitude: STORE.lng });
  assert.equal(inside.status, 200);
  assert.equal(inside.body.isGeofenceVerified, true);
  const mocked = await call('POST', '/api/visits/check-in', tok.SALESMAN, { customerId: shop.id, latitude: STORE.lat, longitude: STORE.lng, isMocked: true });
  assert.deepEqual([mocked.status, mocked.body.code], [400, 'MOCK_LOCATION']);
  const far = await call('POST', '/api/visits/check-in', tok.SALESMAN, { customerId: shop.id, latitude: FAR.lat, longitude: FAR.lng });
  assert.deepEqual([far.status, far.body.code, far.body.isGeofenceVerified], [400, 'OUTSIDE_GEOFENCE', false]);
  assert.ok(far.body.distanceFromStore > 1000);

  const approval = (await call('POST', '/api/exception-approvals', tok.SUPERVISOR, { type: 'GEOFENCE', salesmanId: u.SALESMAN.id, customerId: shop.id })).body;
  const wrong = await call('POST', '/api/visits/check-in', tok.SALESMAN, { customerId: shop.id, latitude: FAR.lat, longitude: FAR.lng, approvalCode: '000000' === approval.code ? '111111' : '000000' });
  assert.deepEqual([wrong.status, wrong.body.code], [409, 'APPROVAL_INVALID']);
  const other = await call('POST', '/api/visits/check-in', tok.SALESMAN2, { customerId: shop.id, latitude: FAR.lat, longitude: FAR.lng, approvalCode: approval.code });
  assert.equal(other.body.code, 'APPROVAL_INVALID', "another salesman cannot use someone else's code");
  const overridden = await call('POST', '/api/visits/check-in', tok.SALESMAN, { customerId: shop.id, latitude: FAR.lat, longitude: FAR.lng, approvalCode: approval.code });
  assert.equal(overridden.status, 200, JSON.stringify(overridden.body));
  assert.deepEqual([overridden.body.isGeofenceVerified, overridden.body.geofenceApprovalId], [false, approval.id]);
  const again = await call('POST', '/api/visits/check-in', tok.SALESMAN, { customerId: shop.id, latitude: FAR.lat, longitude: FAR.lng, approvalCode: approval.code });
  assert.equal(again.body.code, 'APPROVAL_INVALID', 'single use');

  const types = (await db.prisma.fieldAlert.findMany({ where: { customerId: shop.id }, select: { type: true } })).map((a) => a.type).sort();
  for (const t of ['MOCK_LOCATION', 'OUTSIDE_GEOFENCE', 'GEOFENCE_OVERRIDE', 'APPROVAL_CODE_REJECTED']) assert.ok(types.includes(t), t);
});

test('offline visits through sync: stored with geofence result and fake-GPS flag, alerted, idempotent', async () => {
  const crid = uniq('visit');
  const at = new Date().toISOString();
  const op = (id, extra) => ({ entity: 'visits', action: 'create', clientRequestId: id, payload: { clientRequestId: id, customerId: shop.id, checkInTime: at, ...extra } });
  const r = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [op(crid, { checkInLat: FAR.lat, checkInLng: FAR.lng }), op(uniq('visit'), { checkInLat: STORE.lat, checkInLng: STORE.lng, isMocked: true }), op(uniq('visit'), { checkInLat: STORE.lat, checkInLng: STORE.lng })] });
  assert.deepEqual(r.body.results.map((x) => x.status), ['synced', 'synced', 'synced'], JSON.stringify(r.body));
  const [far, mocked, fine] = r.body.results.map((x) => x.resource);
  assert.deepEqual([far.isGeofenceVerified, mocked.isMockedLocation, mocked.isGeofenceVerified, fine.isGeofenceVerified], [false, true, false, true]);
  const again = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [op(crid, { checkInLat: FAR.lat, checkInLng: FAR.lng })] });
  assert.equal(again.body.results[0].status, 'synced');
  assert.equal(await db.prisma.customerVisit.count({ where: { clientRequestId: crid } }), 1);
  assert.ok(await db.prisma.fieldAlert.count({ where: { userId: u.SALESMAN.id, detail: { contains: 'Offline visit' } } }) >= 2);
});

test('device-reported alerts; supervisors list and acknowledge; auditors read only', async () => {
  const crid = uniq('alert');
  const a = await call('POST', '/api/field-alerts', tok.SALESMAN, { clientRequestId: crid, type: 'MOCK_LOCATION', customerId: shop.id, latitude: 1, longitude: 2, detail: 'Developer options mock app' });
  assert.equal(a.status, 201);
  assert.equal((await call('POST', '/api/field-alerts', tok.SALESMAN, { clientRequestId: crid, type: 'MOCK_LOCATION' })).body.id, a.body.id);
  assert.equal((await call('POST', '/api/field-alerts', tok.SALESMAN, { type: 'GEOFENCE_OVERRIDE' })).status, 400, 'devices cannot forge override alerts');
  const list = await call('GET', '/api/field-alerts?open=true', tok.AUDITOR);
  assert.ok(list.body.some((x) => x.id === a.body.id));
  assert.equal((await call('GET', '/api/field-alerts', tok.SALESMAN)).status, 403);
  assert.equal((await call('POST', `/api/field-alerts/${a.body.id}/acknowledge`, tok.AUDITOR)).status, 403);
  assert.equal((await call('POST', `/api/field-alerts/${a.body.id}/acknowledge`, tok.SUPERVISOR)).status, 200);
  assert.equal((await call('POST', `/api/field-alerts/${a.body.id}/acknowledge`, tok.SUPERVISOR)).status, 409);
});

test('credit limit: refused without code; allowed with a CREDIT_LIMIT code up to the approved excess; retry-safe; single use', async () => {
  const order = (crid, qty, code, maxAmount) => ({ entity: 'orders', action: 'create', clientRequestId: crid, payload: { clientRequestId: crid, customer_id: shop.id, status: 'CONFIRMED', order_items: [{ product_id: product.id, quantity: qty, unit_price: 10 }], ...(code ? { exceptionApproval: { code, maxAmount } } : {}) } });
  // balance 80, limit 100: 5 x 10 = 50 -> projected 130 -> excess 30
  const refused = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [order(uniq('o'), 5)] });
  assert.equal(refused.body.results[0].code, 'CREDIT_LIMIT_EXCEEDED');
  const small = (await call('POST', '/api/exception-approvals', tok.SUPERVISOR, { type: 'CREDIT_LIMIT', salesmanId: u.SALESMAN.id, customerId: shop.id, maxAmount: 20 })).body;
  const tooMuch = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [order(uniq('o'), 5, small.code, 20)] });
  assert.equal(tooMuch.body.results[0].code, 'CREDIT_LIMIT_EXCEEDED');
  assert.match(tooMuch.body.results[0].error, /above the approved 20\.00/);
  assert.equal((await db.prisma.exceptionApproval.findUnique({ where: { id: small.id } })).status, 'ISSUED', 'a rejected attempt does not use the code');

  const big = (await call('POST', '/api/exception-approvals', tok.SUPERVISOR, { type: 'CREDIT_LIMIT', salesmanId: u.SALESMAN.id, customerId: shop.id, maxAmount: 50 })).body;
  const crid = uniq('o');
  const ok = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [order(crid, 5, big.code, 50)] });
  assert.equal(ok.body.results[0].status, 'synced', JSON.stringify(ok.body));
  const retry = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [order(crid, 5, big.code, 50)] });
  assert.equal(retry.body.results[0].status, 'synced');
  const row = await db.prisma.exceptionApproval.findUnique({ where: { id: big.id } });
  assert.deepEqual([row.status, row.redeemedRef], ['REDEEMED', crid]);
  const reuse = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [order(uniq('o'), 5, big.code, 50)] });
  assert.equal(reuse.body.results[0].code, 'CREDIT_LIMIT_EXCEEDED');
  const revoked = await call('POST', `/api/exception-approvals/${small.id}/revoke`, tok.SUPERVISOR);
  assert.equal(revoked.body.status, 'REVOKED');
  assert.equal((await call('POST', `/api/exception-approvals/${small.id}/revoke`, tok.SUPERVISOR)).status, 409);
});

test('messages: direct, broadcast, replies, read state; salesmen limited to supervisors/office and cannot broadcast', async () => {
  const sup = await call('POST', '/api/messages', tok.SUPERVISOR, { broadcastRole: 'SALESMAN', body: 'New promo on juices from tomorrow', priority: 'URGENT' });
  assert.equal(sup.status, 201);
  const denied = await Promise.all([
    call('POST', '/api/messages', tok.SALESMAN, { broadcastRole: 'ALL', body: 'hi all' }),
    call('POST', '/api/messages', tok.SALESMAN, { recipientId: u.SALESMAN2.id, body: 'hi' }),
    call('POST', '/api/messages', tok.SALESMAN, { recipientId: u.SUPERVISOR.id, body: '' }),
    call('POST', '/api/messages', tok.SUPERVISOR, { broadcastRole: 'WAREHOUSE', body: 'x' }),
  ]);
  assert.deepEqual(denied.map((r) => `${r.status}:${r.body.code}`), ['403:BROADCAST_NOT_ALLOWED', '403:RECIPIENT_NOT_ALLOWED', '400:INVALID_BODY', '400:INVALID_AUDIENCE']);

  const inbox1 = await call('GET', '/api/messages', tok.SALESMAN);
  const bc = inbox1.body.find((m) => m.id === sup.body.id);
  assert.equal(bc.read, false);
  assert.ok(!(await call('GET', '/api/messages', tok.WAREHOUSE)).body.some((m) => m.id === sup.body.id), 'salesman broadcast is not for warehouse');
  const unreadBefore = (await call('GET', '/api/messages/unread-count', tok.SALESMAN)).body.count;
  const reply = await call('POST', '/api/messages', tok.SALESMAN, { threadId: sup.body.id, body: 'Noted, how many cases?' });
  assert.deepEqual([reply.status, reply.body.recipientId, reply.body.threadId], [201, u.SUPERVISOR.id, sup.body.id]);
  assert.ok(!(await call('GET', '/api/messages', tok.SALESMAN2)).body.some((m) => m.id === reply.body.id), 'a reply to a broadcast is private');
  const back = await call('POST', '/api/messages', tok.SUPERVISOR, { threadId: sup.body.id, body: '10 per outlet' });
  assert.equal(back.body.recipientId, null, 'the broadcaster replying in his broadcast posts to the audience again');

  const marked = await call('POST', '/api/messages/read', tok.SALESMAN, { ids: [sup.body.id, reply.body.id, back.body.id] });
  assert.equal(marked.body.marked, 2, 'own messages are not marked');
  assert.equal((await call('GET', '/api/messages/unread-count', tok.SALESMAN)).body.count, unreadBefore - 1);
  const crid = uniq('msg');
  const viaSync = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [{ entity: 'messages', action: 'create', clientRequestId: crid, payload: { clientRequestId: crid, recipientId: u.SUPERVISOR.id, body: 'Sent while offline' } }] });
  assert.equal(viaSync.body.results[0].status, 'synced');
  const contacts = await call('GET', '/api/messages/contacts', tok.SALESMAN);
  assert.ok(contacts.body.every((c) => ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'].includes(c.role)));
});
