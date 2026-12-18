/**
 * Takeover security pass: role matrix for routes that previously only required a valid login (any role, including USER,
 * could create credit notes, change discounts/promotions/brands/vehicles, read the audit log, live locations, all credit notes...).
 * For every route: each role outside the allowed list gets 403; each allowed role gets past authorization (any status but 401/403).
 * Uses the real API process (port 0) against this file's isolated scratch database. Run through scripts/run-tests.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');

const ROLES = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'WAREHOUSE', 'SALESMAN', 'USER'];
const OFFICE = ['ADMIN', 'ACCOUNTANT'];
const MANAGERS = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'];
const OVERSIGHT = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR'];
const FIELD = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'SALESMAN'];
const FIELD_WH = [...FIELD, 'WAREHOUSE'];
const BACKOFFICE = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'WAREHOUSE'];
const STAFF = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'WAREHOUSE', 'SALESMAN'];
const ID = '00000000-0000-4000-8000-000000000000';

// [method, path, allowed roles]
const MATRIX = [
  ['GET', '/api/series', OFFICE],
  ['GET', '/api/credit-notes', OVERSIGHT], ['POST', '/api/credit-notes', OFFICE],
  ['GET', '/api/debit-notes', OVERSIGHT], ['POST', '/api/debit-notes', OFFICE],
  ['GET', '/api/analytics/forecast', OVERSIGHT], ['GET', '/api/analytics/abc', OVERSIGHT], ['GET', '/api/analytics/salesman-score', OVERSIGHT],
  ['GET', '/api/analytics/my-score', STAFF],
  ['GET', '/api/reports/summary', OVERSIGHT],
  ['GET', '/api/sales-sessions', OVERSIGHT], ['POST', '/api/sales-sessions/start', MANAGERS],
  ['GET', '/api/sales-targets', OVERSIGHT], ['POST', '/api/sales-targets', MANAGERS],
  ['GET', '/api/deliveries', STAFF], ['PATCH', `/api/deliveries/${ID}`, FIELD_WH],
  ['GET', '/api/vehicles', STAFF], ['POST', '/api/vehicles', MANAGERS], ['PUT', `/api/vehicles/${ID}`, FIELD_WH], ['DELETE', `/api/vehicles/${ID}`, MANAGERS],
  ['GET', '/api/customer-pricing', OFFICE], ['POST', '/api/customer-pricing', OFFICE],
  ['GET', '/api/shifts/business-day', STAFF], ['POST', '/api/shifts/end', FIELD],
  ['GET', '/api/discounts', STAFF], ['POST', '/api/discounts', OFFICE], ['PUT', `/api/discounts/${ID}`, OFFICE], ['DELETE', `/api/discounts/${ID}`, OFFICE],
  ['GET', '/api/promotions', STAFF], ['POST', '/api/promotions', OFFICE], ['PUT', `/api/promotions/${ID}`, OFFICE], ['DELETE', `/api/promotions/${ID}`, OFFICE],
  ['GET', '/api/route-optimization/data', FIELD],
  ['GET', '/api/gamification/leaderboard', STAFF],
  ['POST', '/api/load-balancing/predict', FIELD_WH],
  ['GET', '/api/dashboard/stats', BACKOFFICE], ['GET', '/api/dashboard/activity', BACKOFFICE], ['GET', '/api/dashboard/fleet-status', BACKOFFICE],
  ['GET', '/api/customers/generate-code', ['ADMIN', 'ACCOUNTANT', 'SALESMAN']],
  ['GET', '/api/van-stock', STAFF], ['GET', '/api/van-stock/load-requests', STAFF], ['POST', '/api/van-stock/load-request', FIELD_WH],
  ['POST', `/api/invoices/${ID}/generate-einvoice`, OFFICE], ['POST', `/api/einvoice/generate/${ID}`, OFFICE],
  ['GET', `/api/invoices/${ID}/qr-code`, ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'SALESMAN']], // invoice:view
  ['POST', '/api/merchandising/visits', FIELD], ['GET', '/api/merchandising/visits', STAFF],
  ['GET', '/api/brands', STAFF], ['POST', '/api/brands', OFFICE], ['PUT', `/api/brands/${ID}`, OFFICE], ['DELETE', `/api/brands/${ID}`, ['ADMIN']],
  ['POST', '/api/tracking/location', FIELD_WH], ['GET', '/api/tracking/live', MANAGERS],
  ['POST', '/api/visits/check-in', FIELD], ['POST', '/api/visits/check-out', FIELD],
  ['POST', '/api/returns/photos', ['ADMIN', 'SALESMAN']],
  ['POST', '/api/load-requests', FIELD_WH],
  ['POST', '/api/beats/generate', MANAGERS],
  ['GET', '/api/competitors/market-share', OVERSIGHT], ['GET', '/api/competitors/promotions', OVERSIGHT],
  ['GET', '/api/audit-logs', ['ADMIN', 'ACCOUNTANT', 'AUDITOR']],
  ['GET', '/api/credit/aging', ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'SALESMAN']]
];

const run = `authz${Date.now()}`;
let srv; let call; const tok = {}; const ids = {};

test.before(async () => {
  await db.initializeData();
  for (const role of ROLES) {
    const email = `${run}-${role.toLowerCase()}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `AUTHZ ${role}`, role } });
    ids[role] = u.id; tok[role] = { email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of ROLES) tok[role] = await login(call, tok[role].email, tok[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('role matrix: refused roles get 403, allowed roles pass authorization', async () => {
  const got = {}; const want = {};
  for (const [method, path, allowed] of MATRIX) {
    for (const role of ROLES) {
      const r = await call(method, path, tok[role], method === 'GET' || method === 'DELETE' ? undefined : {});
      const key = `${method} ${path} as ${role}`;
      got[key] = allowed.includes(role) ? (r.status === 401 || r.status === 403 ? `refused ${r.status}` : 'passed') : (r.status === 403 ? 'refused 403' : `passed ${r.status}`);
      want[key] = allowed.includes(role) ? 'passed' : 'refused 403';
    }
  }
  assert.deepEqual(got, want);
});

test('GET /api/users/:id: a salesman can read only their own record', async () => {
  const own = await call('GET', `/api/users/${ids.SALESMAN}`, tok.SALESMAN);
  const other = await call('GET', `/api/users/${ids.ADMIN}`, tok.SALESMAN);
  const admin = await call('GET', `/api/users/${ids.SALESMAN}`, tok.ADMIN);
  assert.deepEqual({ own: own.status, other: other.status, admin: admin.status }, { own: 200, other: 403, admin: 200 });
});

test('sync bootstrap ships only the salesman\'s own customers\' special prices', async () => {
  const territory = await db.prisma.territory.create({ data: { name: `${run}-T` } });
  const otherTerritory = await db.prisma.territory.create({ data: { name: `${run}-T2` } });
  await db.prisma.user.update({ where: { id: ids.SALESMAN }, data: { territoryId: territory.id } });
  const mine = await db.prisma.customer.create({ data: { customerCode: `${run}-C1`, name: `${run} mine`, territoryId: territory.id } });
  const theirs = await db.prisma.customer.create({ data: { customerCode: `${run}-C2`, name: `${run} theirs`, territoryId: otherTerritory.id } });
  const p = await db.prisma.product.create({ data: { itemCode: `${run}-P`, name: `${run} product`, price: 10 } });
  const now = Date.now();
  const a = await db.prisma.customerPricing.create({ data: { customerId: mine.id, productId: p.id, specialPrice: 9, effectiveDate: new Date(now - 86400000), isActive: true } });
  const b = await db.prisma.customerPricing.create({ data: { customerId: theirs.id, productId: p.id, specialPrice: 8, effectiveDate: new Date(now - 86400000), isActive: true } });
  // a fresh login picks up the territory
  const r = await call('GET', '/api/sync/bootstrap?limit=1000', tok.SALESMAN);
  const prices = (r.body && r.body.entities && r.body.entities.prices && r.body.entities.prices.customerPrices) || [];
  assert.deepEqual({ status: r.status, mine: prices.some((x) => x.id === a.id), theirs: prices.some((x) => x.id === b.id) }, { status: 200, mine: true, theirs: false });
});

test('deleted accounts: existing access token, refresh and new sign-in are all refused; a role change forces a new sign-in', async () => {
  const email = `${run}-leaver@example.com`; const password = `Pw-${run}-Leaver-Aa1!`;
  const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: 'Leaver', role: 'SALESMAN' } });
  const res = await fetch(`${srv.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Mobile-Client': 'vansales-native' }, body: JSON.stringify({ email, password }) });
  const session = await res.json();
  const before = await call('GET', '/api/auth/me', session.token);
  const del = await call('DELETE', `/api/users/${u.id}`, tok.ADMIN);
  const after = await call('GET', '/api/auth/me', session.token);
  const relogin = await fetch(`${srv.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const refresh = await fetch(`${srv.base}/api/auth/refresh-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Mobile-Client': 'vansales-native' }, body: JSON.stringify({ refreshToken: session.refreshToken }) });
  assert.deepEqual({ before: before.status, del: del.status, after: `${after.status}/${after.body && after.body.code}`, relogin: relogin.status, refreshRefused: refresh.status >= 400 },
    { before: 200, del: 200, after: '401/AUTH_REVOKED', relogin: 401, refreshRefused: true });

  // role change: the old token stops working within the cache window (ACCOUNT_CHECK_TTL_MS, default 10 s)
  const e2 = `${run}-mover@example.com`; const p2 = `Pw-${run}-Mover-Aa1!`;
  const m = await db.prisma.user.create({ data: { email: e2, password: await bcrypt.hash(p2, 4), name: 'Mover', role: 'ADMIN' } });
  const t2 = await login(call, e2, p2);
  const ok1 = await call('GET', '/api/audit-logs', t2);
  await db.prisma.user.update({ where: { id: m.id }, data: { role: 'SALESMAN' } });
  await new Promise((r) => setTimeout(r, 10500));
  const ok2 = await call('GET', '/api/audit-logs', t2);
  assert.deepEqual([ok1.status, ok2.status, ok2.body && ok2.body.code], [200, 401, 'AUTH_REVOKED']);
});
