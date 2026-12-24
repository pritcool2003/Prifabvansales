/**
 * Licensed modules (2026-12-24): signed licence keys, module switches enforced by the server (API paths, offline sync,
 * pre-sale orders, field kit), expiry with a grace period, and the "licensing not set up" default.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const fmt = require('./licensing/licenceFormat');
const { modulesFor } = require('./middleware/moduleGate');

// vendor key pair for this test; the API child process inherits LICENCE_PUBLIC_KEY_PEM (allowed outside production only)
const vendor = crypto.generateKeyPairSync('ed25519');
const other = crypto.generateKeyPairSync('ed25519');
process.env.LICENCE_PUBLIC_KEY_PEM = vendor.publicKey.export({ type: 'spki', format: 'pem' });
const db = require('./database');
const licence = require('./services/licenceService');
const orderService = require('./services/orderService');
const { startApi, caller, login } = require('./test-api');

const run = `lc${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; const tok = {}; const u = {}; let territory;
const issue = (over = {}, key = vendor.privateKey) => fmt.signLicence({ v: 1, licenceId: uniq('LIC'), company: 'Test Trading LLC', modules: [], issuedAt: new Date().toISOString(), expiresAt: '2099-12-31T23:59:59+04:00', ...over }, key);

test.before(async () => {
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('T') } });
  for (const role of ['ADMIN', 'SUPERVISOR', 'SALESMAN']) {
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const row = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `LC ${role}`, role, ...(role === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    u[role] = { id: row.id, email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(u)) tok[role] = await login(call, u[role].email, u[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('key format: genuine key verifies; changed payload, foreign signature, unknown module, wrong TRN are refused', () => {
  const key = issue({ modules: ['PRESALES'], companyTrn: '100200300400003' });
  const pub = vendor.publicKey;
  assert.equal(fmt.verifyKey(key, pub, { companyTrn: '100200300400003' }).ok, true);
  const [p, body, sig] = key.split('.');
  const forged = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  forged.modules.push('MERCHANDISING');
  const forgedBody = Buffer.from(JSON.stringify(forged)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.match(fmt.verifyKey(`${p}.${forgedBody}.${sig}`, pub).error, /signature is not valid/);
  assert.match(fmt.verifyKey(issue({ modules: ['PRESALES'] }, other.privateKey), pub).error, /signature is not valid/, 'a key signed by anyone else is refused');
  assert.match(fmt.verifyKey(issue({ modules: ['TELEPORT'] }), pub).error, /unknown modules/);
  assert.match(fmt.verifyKey(key, pub, { companyTrn: '999' }).error, /is for TRN 100200300400003/);
  assert.match(fmt.verifyKey('hello', pub).error, /Not a VanSales licence key/);
});

test('no licence installed: core only; optional module paths answer 403 MODULE_NOT_ENABLED', async () => {
  const m = await call('GET', '/api/modules', tok.SALESMAN);
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.equal(m.body.status, 'MISSING');
  assert.deepEqual(Object.entries(m.body.modules).filter(([, on]) => on).map(([k]) => k), ['VAN_SALES']);
  for (const path of ['/api/surveys', '/api/assets', '/api/merchandising/visits', '/api/planograms', '/api/deliveries', '/api/portal-admin/accounts', '/api/mobile/deliveries']) {
    const r = await call('GET', path, tok.ADMIN);
    assert.equal(r.status, 403, path); assert.equal(r.body.code, 'MODULE_NOT_ENABLED', path);
  }
  const portalLogin = await call('POST', '/api/portal/auth/login', null, { email: 'x@example.com', password: 'y' });
  assert.equal(portalLogin.body.code, 'MODULE_NOT_ENABLED', 'the customer portal is closed too');
  assert.equal((await call('GET', '/api/customers', tok.ADMIN)).status, 200, 'core paths are unaffected');
  assert.equal((await call('GET', '/api/sales-targets', tok.ADMIN)).status, 200);
});

test('installing: admin only; invalid keys refused; a valid key switches on exactly its modules', async () => {
  assert.equal((await call('PUT', '/api/licence', tok.SUPERVISOR, { key: issue({ modules: ['PRESALES'] }) })).status, 403);
  assert.equal((await call('GET', '/api/licence', tok.SALESMAN)).status, 403);
  const bad = await call('PUT', '/api/licence', tok.ADMIN, { key: issue({ modules: ['PRESALES'] }, other.privateKey) });
  assert.equal(bad.status, 400); assert.equal(bad.body.code, 'LICENCE_INVALID');
  const ok = await call('PUT', '/api/licence', tok.ADMIN, { key: issue({ modules: ['PRESALES', 'SURVEYS_ASSETS'], company: 'Al Noor Trading' }) });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.status, 'VALID'); assert.equal(ok.body.licence.company, 'Al Noor Trading');
  const m = (await call('GET', '/api/modules', tok.SALESMAN)).body;
  assert.deepEqual(Object.entries(m.modules).filter(([, on]) => on).map(([k]) => k).sort(), ['PRESALES', 'SURVEYS_ASSETS', 'VAN_SALES']);
  assert.equal((await call('GET', '/api/surveys', tok.ADMIN)).status, 200);
  assert.equal((await call('GET', '/api/merchandising/visits', tok.ADMIN)).status, 403);
  const aiStatus = await call('GET', '/api/ai/status', tok.ADMIN);
  assert.ok(aiStatus.body.features.ORDER_FROM_TEXT.problems.some((p) => /AI assistant module is not in this installation/.test(p)), 'AI needs its own licensed module');
  assert.notEqual((await call('POST', '/api/merchandising/photos', tok.SALESMAN, {})).status, 403, 'shared photo upload stays open while surveys/assets is on');
  const audit = await db.prisma.auditLog.findFirst({ where: { action: 'LICENCE_INSTALLED' } }).catch(() => null);
  if (audit) assert.equal(audit.entity, 'Licence');
});

test('offline sync refuses work for a module that is off; field kit says which modules are on', async () => {
  const crid = uniq('sa');
  const r = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [{ entity: 'shelfAudits', action: 'create', clientRequestId: crid, payload: { clientRequestId: crid, customerId: '00000000-0000-0000-0000-000000000000', products: [] } }] });
  const res = r.body.results[0];
  assert.equal(res.status, 'failed'); assert.equal(res.code, 'MODULE_NOT_ENABLED'); assert.equal(res.statusCode, 403);
  const kit = await call('GET', '/api/mobile/field-kit', tok.SALESMAN);
  assert.equal(kit.status, 200, JSON.stringify(kit.body));
  assert.equal(kit.body.modules.MERCHANDISING, false); assert.equal(kit.body.modules.SURVEYS_ASSETS, true);
});

test('pre-sale orders need the PRESALES module (server-side, any caller)', async () => {
  const p = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('Prod'), price: 10 } });
  const c = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('Cust'), territoryId: territory.id } });
  const make = () => orderService.createOrder({ customer_id: c.id, order_type: 'PRE_SALE', order_items: [{ product_id: p.id, quantity: 1, unit_price: 10 }] }, { userId: u.ADMIN.id, role: 'ADMIN' });
  licence.invalidate();
  assert.ok((await make()).id, 'PRESALES is in the installed licence');
  await call('PUT', '/api/licence', tok.ADMIN, { key: issue({ modules: ['SURVEYS_ASSETS'] }) });
  licence.invalidate();
  await assert.rejects(make(), (e) => e.code === 'MODULE_NOT_ENABLED' && e.statusCode === 403);
});

test('expiry: licensed modules stay on for the grace period, then only the core module', async () => {
  await call('PUT', '/api/licence', tok.ADMIN, { key: issue({ modules: ['MERCHANDISING'], expiresAt: '2026-06-30T23:59:59+04:00' }) });
  const on = (s) => Object.entries(s.modules).filter(([, v]) => v).map(([k]) => k).sort();
  const before = await licence.computeState(new Date('2026-06-20T08:00:00Z'));
  assert.equal(before.status, 'VALID'); assert.match(before.message, /expires in 11 day/); assert.deepEqual(on(before), ['MERCHANDISING', 'VAN_SALES']);
  const grace = await licence.computeState(new Date('2026-07-10T08:00:00Z'));
  assert.equal(grace.status, 'GRACE'); assert.deepEqual(on(grace), ['MERCHANDISING', 'VAN_SALES']);
  const after = await licence.computeState(new Date('2026-07-20T08:00:00Z'));
  assert.equal(after.status, 'EXPIRED'); assert.deepEqual(on(after), ['VAN_SALES']);
});

test('licence bound to a TRN stops working if the company TRN does not match', async () => {
  await db.prisma.settingsCompany.upsert({ where: { id: 1 }, update: { companyTrn: '100111222300003' }, create: { id: 1, companyTrn: '100111222300003' } });
  const wrong = await call('PUT', '/api/licence', tok.ADMIN, { key: issue({ modules: ['DELIVERY'], companyTrn: '100999888700003' }) });
  assert.equal(wrong.status, 400); assert.match(wrong.body.error, /is for TRN 100999888700003/);
  const right = await call('PUT', '/api/licence', tok.ADMIN, { key: issue({ modules: ['DELIVERY'], companyTrn: '100111222300003' }) });
  assert.equal(right.status, 200, JSON.stringify(right.body));
  assert.equal((await call('GET', '/api/deliveries', tok.ADMIN)).status, 200);
});

test('licensing not set up in the build: every module on; path table covers the optional modules', async () => {
  const saved = process.env.LICENCE_PUBLIC_KEY_PEM;
  delete process.env.LICENCE_PUBLIC_KEY_PEM;
  try {
    const s = await licence.computeState();
    assert.equal(s.status, 'NOT_CONFIGURED');
    assert.ok(Object.values(s.modules).every(Boolean));
  } finally { process.env.LICENCE_PUBLIC_KEY_PEM = saved; }
  assert.deepEqual(modulesFor('/api/merchandising/photos'), ['MERCHANDISING', 'SURVEYS_ASSETS']);
  assert.deepEqual(modulesFor('/api/portal-admin/accounts'), ['B2B_PORTAL']);
  assert.equal(modulesFor('/api/portalx'), null);
  assert.equal(modulesFor('/api/orders'), null);
  assert.equal(require('./licensing/vendorPublicKey') === null || typeof require('./licensing/vendorPublicKey') === 'string', true);
});
