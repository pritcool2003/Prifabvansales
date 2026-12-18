/**
 * VS-PRICING-1 (design revision 3, §20.5): the customer-pricing route /api/customer-pricing.
 * Covers T26 (D-7 overlap boundaries B1-B10), T27-T28 (D-3 permissions), T29 and T50-T52 (D-5 validation, partial update, accepted date forms).
 * Uses the existing port-0 API starter (server/test-api.js, read-only use) against this file's isolated scratch database.
 * Every multi-case test collects all outcomes first and compares them in one assertion, so a failure shows every case.
 * Run only through scripts/run-tests.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');

const run = `vspr${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const DAY = 24 * 3600000;
const ROLES = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'WAREHOUSE', 'SALESMAN', 'USER'];
const OFFICE = ['ADMIN', 'ACCOUNTANT'];
const A_EFF = '2026-12-01T00:00:00.000Z';
const A_EXP = '2026-12-31T00:00:00.000Z';

let srv; let call; let territory;
const tok = {};

const mkCustomer = (extra = {}) => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('VSPR customer'), territoryId: territory.id, ...extra } });
const mkProduct = (extra = {}) => db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('VSPR product'), price: 10, ...extra } });
const pair = async () => ({ c: await mkCustomer(), p: await mkProduct() });
const ruleRow = (pr, price, eff, exp, extra = {}) => db.prisma.customerPricing.create({
  data: { customerId: pr.c.id, productId: pr.p.id, specialPrice: price, effectiveDate: new Date(eff), expiryDate: exp === null ? null : new Date(exp), isActive: true, ...extra }
});
const row = (id) => db.prisma.customerPricing.findUnique({ where: { id } });
const countPair = (pr) => db.prisma.customerPricing.count({ where: { customerId: pr.c.id, productId: pr.p.id } });
const snapAll = async () => JSON.stringify(await db.prisma.customerPricing.findMany({ orderBy: { id: 'asc' } }));
const iso = (d) => (d ? new Date(d).toISOString() : null);
const money = (v) => (v === null || v === undefined ? null : Number(v));
const body = (pr, price, eff, exp) => ({ customerId: pr.c.id, productId: pr.p.id, specialPrice: price, effectiveDate: eff, ...(exp === undefined ? {} : { expiryDate: exp }) });

const post = (b, who = 'ADMIN') => call('POST', '/api/customer-pricing', tok[who], b);
const put = (id, b, who = 'ADMIN') => call('PUT', `/api/customer-pricing/${id}`, tok[who], b);
const del = (id, who = 'ADMIN') => call('DELETE', `/api/customer-pricing/${id}`, tok[who]);
const get = (p, who = 'ADMIN') => call('GET', p, tok[who]);
const rawPost = async (text, who = 'ADMIN') => {
  const r = await fetch(`${srv.base}/api/customer-pricing`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[who]}` }, body: text });
  let json = null; try { json = await r.json(); } catch { /* no body */ }
  return { status: r.status, body: json };
};
const codeOf = (r) => `${r.status}/${(r.body && r.body.code) || ''}`;

test.before(async () => {
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('TER') } });
  const creds = {};
  for (const role of ROLES) {
    const email = `${uniq(role.toLowerCase())}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `VSPR ${role}`, role, ...(role === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    creds[role] = { email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of ROLES) tok[role] = await login(call, creds[role].email, creds[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('T26 D-7: route boundary cases B1 to B10 (§14.2): inclusive overlaps refused with PRICE_RULE_OVERLAP naming the existing rule; nothing written', async () => {
  const withA = async (extra = {}, exp = A_EXP) => { const pr = await pair(); const a = await ruleRow(pr, 8.5, A_EFF, exp, extra); return { pr, a }; };
  const res = async ({ pr, a }, r) => `${codeOf(r)}${r.status === 409 ? `/namesA=${JSON.stringify(r.body).includes(a.id)}` : ''}/rules=${await countPair(pr)}`;
  const REFUSED = '409/PRICE_RULE_OVERLAP/namesA=true/rules=1';
  const ALLOWED = '201//rules=2';
  const got = {}; const want = {};
  let x;
  x = await withA(); got.B1 = await res(x, await post(body(x.pr, 9, '2026-12-31T00:00:00.000Z'))); want.B1 = REFUSED;
  x = await withA(); got.B2 = await res(x, await post(body(x.pr, 9, '2026-12-31T00:00:00.001Z'))); want.B2 = ALLOWED;
  x = await withA(); got.B3 = await res(x, await post(body(x.pr, 9, '2027-01-01'))); want.B3 = ALLOWED;
  x = await withA(); got.B4 = await res(x, await post(body(x.pr, 9, '2026-11-01', '2026-12-01T00:00:00.000Z'))); want.B4 = REFUSED;
  x = await withA(); got.B5 = await res(x, await post(body(x.pr, 9, '2026-11-01', '2026-11-30T23:59:59.999Z'))); want.B5 = ALLOWED;
  x = await withA(); got.B6 = await res(x, await post(body(x.pr, 9, '2026-12-10'))); want.B6 = REFUSED;
  x = await withA({}, null); got.B7 = await res(x, await post(body(x.pr, 9, '2027-06-01'))); want.B7 = REFUSED;
  x = await withA({ isActive: false }); got.B8 = await res(x, await post(body(x.pr, 9, A_EFF, A_EXP))); want.B8 = ALLOWED;
  const reactivate = await put(x.a.id, { isActive: true });
  got.B8reactivate = `${codeOf(reactivate)}/active=${(await row(x.a.id)).isActive}`; want.B8reactivate = '409/PRICE_RULE_OVERLAP/active=false';
  x = await withA();
  const otherP = await mkProduct(); const otherC = await mkCustomer();
  const r1 = await post({ customerId: x.pr.c.id, productId: otherP.id, specialPrice: 9, effectiveDate: A_EFF, expiryDate: A_EXP });
  const r2 = await post({ customerId: otherC.id, productId: x.pr.p.id, specialPrice: 9, effectiveDate: A_EFF, expiryDate: A_EXP });
  got.B9 = `${r1.status}|${r2.status}|rules=${await countPair(x.pr)}`; want.B9 = '201|201|rules=1';
  x = await withA(); got.B10 = await res(x, await post(body(x.pr, 8.5, A_EFF, A_EXP))); want.B10 = REFUSED;
  assert.deepEqual(got, want);
});

test('T27 D-3: writes (POST, PUT, DELETE) as SALESMAN, SUPERVISOR, WAREHOUSE, AUDITOR, USER: 403 and nothing changed; as ADMIN and ACCOUNTANT: allowed', async () => {
  const got = {}; const want = {};
  for (const role of ROLES) {
    const pr = await pair();
    const existing = await ruleRow(await pair(), 8.5, A_EFF, A_EXP);
    const before = JSON.stringify(await row(existing.id));
    const c = await post(body(pr, 8.5, '2026-12-01', '2026-12-31'), role);
    const created = await countPair(pr);
    const u = await put(existing.id, { specialPrice: 7.25 }, role);
    const afterPut = await row(existing.id);
    const d = await del(existing.id, role);
    const stillThere = Boolean(await row(existing.id));
    if (OFFICE.includes(role)) {
      got[role] = `${c.status}/${created}|${u.status}/${money(afterPut && afterPut.specialPrice)}|${d.status}/${stillThere}`;
      want[role] = '201/1|200/7.25|200/false';
    } else {
      got[role] = `${c.status}/${created}|${u.status}/${JSON.stringify(afterPut) === before}|${d.status}/${stillThere}`;
      want[role] = '403/0|403/true|403/true';
    }
  }
  assert.deepEqual(got, want);
});

test('T28 D-3: GET list and GET /:id: ADMIN and ACCOUNTANT 200, every other role 403; the mobile pricing route is unchanged', async () => {
  const pr = await pair();
  const r = await ruleRow(pr, 8.5, Date.now() - DAY, Date.now() + 10 * DAY);
  const got = {}; const want = {};
  for (const role of ROLES) {
    const list = await get('/api/customer-pricing', role);
    const one = await get(`/api/customer-pricing/${r.id}`, role);
    if (OFFICE.includes(role)) {
      got[role] = `${list.status}/${Array.isArray(list.body) && list.body.some((x) => x.id === r.id)}|${one.status}/${Boolean(one.body && one.body.id === r.id)}`;
      want[role] = '200/true|200/true';
    } else {
      got[role] = `${list.status}|${one.status}`;
      want[role] = '403|403';
    }
  }
  for (const role of ['SALESMAN', 'ADMIN', 'SUPERVISOR']) {
    const m = await get(`/api/mobile/customers/${pr.c.id}/pricing`, role);
    got[`mobile.${role}`] = m.status === 200 ? `200/${Array.isArray(m.body && m.body.data) && m.body.data.some((x) => x.id === r.id)}` : String(m.status);
  }
  want['mobile.SALESMAN'] = '200/true'; want['mobile.ADMIN'] = '200/true'; want['mobile.SUPERVISOR'] = '403';
  assert.deepEqual(got, want);
});

test('T29 D-5: PUT without expiryDate keeps it; expiryDate null clears it; expiryDate "" is refused', async () => {
  const r = await ruleRow(await pair(), 8.5, A_EFF, A_EXP);
  const a = await put(r.id, { specialPrice: 7.75 });
  const afterA = await row(r.id);
  const b = await put(r.id, { expiryDate: null });
  const afterB = await row(r.id);
  const snap = JSON.stringify(afterB);
  const c = await put(r.id, { expiryDate: '' });
  assert.deepEqual({
    omitted: `${a.status}/${iso(afterA.expiryDate)}/${money(afterA.specialPrice)}`,
    cleared: `${b.status}/${iso(afterB.expiryDate)}`,
    empty: `${codeOf(c)}/unchanged=${JSON.stringify(await row(r.id)) === snap}`
  }, { omitted: `200/${A_EXP}/7.75`, cleared: '200/null', empty: '400/INVALID_PRICING_RULE/unchanged=true' });
});

test('T50 D-5: invalid inputs are refused with 400 INVALID_PRICING_RULE and nothing is written', async () => {
  const pr = await pair();
  const goneC = await mkCustomer({ deletedAt: new Date() }); const goneP = await mkProduct({ deletedAt: new Date() });
  const ok = { customerId: pr.c.id, productId: pr.p.id, specialPrice: 8.5, effectiveDate: '2026-12-01', expiryDate: '2026-12-31' };
  const without = (k) => { const b = { ...ok }; delete b[k]; return b; };
  const target = await ruleRow(await pair(), 8.5, A_EFF, A_EXP);
  const cases = {
    'POST price "8.50"': () => post({ ...ok, specialPrice: '8.50' }),
    'POST price NaN (serialised as null)': () => post({ ...ok, specialPrice: null }),
    'POST price Infinity (1e999)': () => rawPost(JSON.stringify(ok).replace('"specialPrice":8.5', '"specialPrice":1e999')),
    'POST price 8.505': () => post({ ...ok, specialPrice: 8.505 }),
    'POST price 0': () => post({ ...ok, specialPrice: 0 }),
    'POST price -1': () => post({ ...ok, specialPrice: -1 }),
    'POST price 100000000.00': () => post({ ...ok, specialPrice: 100000000 }),
    'POST customerId missing': () => post(without('customerId')),
    'POST customerId non-string': () => post({ ...ok, customerId: 123 }),
    'POST customerId unknown': () => post({ ...ok, customerId: crypto.randomUUID() }),
    'POST customerId soft-deleted': () => post({ ...ok, customerId: goneC.id }),
    'POST productId missing': () => post(without('productId')),
    'POST productId non-string': () => post({ ...ok, productId: 123 }),
    'POST productId unknown': () => post({ ...ok, productId: crypto.randomUUID() }),
    'POST productId soft-deleted': () => post({ ...ok, productId: goneP.id }),
    'POST effectiveDate 2026-02-30': () => post({ ...ok, effectiveDate: '2026-02-30' }),
    'POST effectiveDate 31/12/2026': () => post({ ...ok, effectiveDate: '31/12/2026' }),
    'POST effectiveDate ""': () => post({ ...ok, effectiveDate: '' }),
    'POST effectiveDate offset-less date-time': () => post({ ...ok, effectiveDate: '2026-12-01T10:00:00' }),
    'POST expiryDate offset-less date-time': () => post({ ...ok, expiryDate: '2026-12-31T10:00:00' }),
    'POST expiry before effective': () => post({ ...ok, effectiveDate: '2026-12-10', expiryDate: '2026-12-01' }),
    'POST isActive (not allowed)': () => post({ ...ok, isActive: true }),
    'POST special_price key': () => post({ ...ok, special_price: 8.5 }),
    'PUT effectiveDate null': () => put(target.id, { effectiveDate: null }),
    'PUT isActive "true"': () => put(target.id, { isActive: 'true' }),
    'PUT customerId': () => put(target.id, { customerId: pr.c.id }),
    'PUT productId': () => put(target.id, { productId: pr.p.id }),
    'PUT special_price key': () => put(target.id, { special_price: 7 }),
    'PUT empty body': () => put(target.id, {}),
    'PUT specialPrice "7.00"': () => put(target.id, { specialPrice: '7.00' }),
    'PUT effectiveDate 2026-02-30': () => put(target.id, { effectiveDate: '2026-02-30' }),
    'PUT expiry before effective (merged state)': () => put(target.id, { expiryDate: '2026-11-15' })
  };
  const got = {}; const want = {};
  for (const [name, send] of Object.entries(cases)) {
    const before = await snapAll();
    const r = await send();
    got[name] = `${codeOf(r)}/unchanged=${(await snapAll()) === before}`;
    want[name] = '400/INVALID_PRICING_RULE/unchanged=true';
  }
  assert.deepEqual(got, want);
});

test('T51 D-5: PUT/DELETE of an unknown id 404; deactivation-only PUT accepted on a rule with legacy invalid values; refused writes leave existing rows byte-equal', async () => {
  const unknown = crypto.randomUUID();
  const pu = await put(unknown, { specialPrice: 7 });
  const du = await del(unknown);
  const pr = await pair();
  const legacy = await ruleRow(pr, 0, '2026-12-20T00:00:00.000Z', '2026-12-10T00:00:00.000Z'); // invalid by D-5 today: price 0 and expiry before effective
  const before = await row(legacy.id);
  const deact = await put(legacy.id, { isActive: false });
  const afterDeact = await row(legacy.id);
  const sameOtherFields = ['customerId', 'productId', 'specialPrice', 'effectiveDate', 'expiryDate'].every((k) => JSON.stringify(afterDeact[k]) === JSON.stringify(before[k]));
  const all = await snapAll();
  const refusedPrice = await put(legacy.id, { specialPrice: '1' });
  const refusedReactivate = await put(legacy.id, { isActive: true });
  const refusedPost = await post({ customerId: pr.c.id, productId: pr.p.id, specialPrice: 0, effectiveDate: '2026-12-01' });
  assert.deepEqual({
    putUnknown: codeOf(pu), deleteUnknown: codeOf(du),
    deactivateLegacy: `${deact.status}/active=${afterDeact.isActive}/otherFieldsUnchanged=${sameOtherFields}`,
    refusedPrice: codeOf(refusedPrice), refusedReactivate: codeOf(refusedReactivate), refusedPost: codeOf(refusedPost),
    rowsByteEqual: (await snapAll()) === all
  }, {
    putUnknown: '404/PRICING_RULE_NOT_FOUND', deleteUnknown: '404/PRICING_RULE_NOT_FOUND',
    deactivateLegacy: '200/active=false/otherFieldsUnchanged=true',
    refusedPrice: '400/INVALID_PRICING_RULE', refusedReactivate: '400/INVALID_PRICING_RULE', refusedPost: '400/INVALID_PRICING_RULE',
    rowsByteEqual: true
  });
});

test('T52 D-5 / E1: accepted date forms are stored exactly as new Date(value) today; GET output format unchanged', async () => {
  const pr = await pair();
  const c1 = await post(body(pr, 8.5, '2026-12-01', '2026-12-31'));
  const id = c1.body && c1.body.id;
  const r1 = id ? await row(id) : null;
  const u = id ? await put(id, { expiryDate: '2026-12-31T23:59:59.999+04:00' }) : { status: null };
  const r2 = id ? await row(id) : null;
  const one = id ? await get(`/api/customer-pricing/${id}`) : { status: null, body: null };
  const pr2 = await pair();
  const c2 = await post(body(pr2, 9, '2027-02-01T08:30:00.000Z', '2027-02-28T23:59:59.999Z'));
  const r3 = c2.body && c2.body.id ? await row(c2.body.id) : null;
  assert.deepEqual({
    dateOnly: `${c1.status}/${r1 && iso(r1.effectiveDate)}/${r1 && iso(r1.expiryDate)}`,
    offset: `${u.status}/${r2 && iso(r2.expiryDate)}`,
    zulu: `${c2.status}/${r3 && iso(r3.effectiveDate)}/${r3 && iso(r3.expiryDate)}`,
    getFormat: `${one.status}/${one.body && one.body.effective_date}/${one.body && one.body.expiry_date}/${one.body && one.body.special_price}`
  }, {
    dateOnly: '201/2026-12-01T00:00:00.000Z/2026-12-31T00:00:00.000Z',
    offset: '200/2026-12-31T19:59:59.999Z',
    zulu: '201/2027-02-01T08:30:00.000Z/2027-02-28T23:59:59.999Z',
    getFormat: '200/2026-12-01/2026-12-31/8.5'
  });
});
