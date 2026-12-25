/**
 * Security review (2026-12-25) regression tests: token types, session revocation, user updates.
 * Run through scripts/run-tests.js (isolated database, real API process).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./database');
const { startApi, caller } = require('./test-api');

const SECRET = 'security-review-secret-0123456789abcdef0123456789';
let srv; let call; const users = {};

const loginFull = async (email, password) => {
  const r = await call('POST', '/api/auth/login', null, { email, password });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};

test.before(async () => {
  await db.initializeData();
  for (const [k, role] of [['admin', 'ADMIN'], ['rep', 'SALESMAN']]) {
    const email = `sec-${k}@example.com`; const password = `Sec-${k}-Pass-2026!`;
    users[k] = { ...(await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `Sec ${k}`, role } })), plain: password };
  }
  srv = await startApi({ jwt: SECRET }); call = caller(srv);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('a refresh token is not accepted as an access token, before or after logout', async () => {
  const s = await loginFull(users.rep.email, users.rep.plain);
  assert.equal((await call('GET', '/api/auth/me', s.token)).status, 200, 'the access token works');
  for (const p of ['/api/auth/me', '/api/notifications', '/api/shifts/business-day']) {
    assert.equal((await call('GET', p, s.refreshToken)).status, 401, `refresh token refused on ${p}`);
  }
  await call('POST', '/api/auth/logout', null, { refreshToken: s.refreshToken });
  assert.equal((await call('GET', '/api/auth/me', s.refreshToken)).status, 401);
  assert.equal((await call('POST', '/api/auth/refresh-token', null, { refreshToken: s.refreshToken })).status >= 400, true, 'a logged-out refresh token cannot be renewed');
});

test('an access token cannot be used to refresh, and unsigned or foreign tokens are refused', async () => {
  const s = await loginFull(users.rep.email, users.rep.plain);
  const r = await call('POST', '/api/auth/refresh-token', null, { refreshToken: s.token });
  assert.ok(r.status >= 400, `access token refused by refresh (${r.status})`);
  const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ userId: users.admin.id, role: 'ADMIN', exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url')}.`;
  assert.equal((await call('GET', '/api/auth/me', none)).status, 401, 'alg=none refused');
  const otherKey = jwt.sign({ userId: users.admin.id, email: users.admin.email, role: 'ADMIN' }, 'some-other-secret-0123456789abcdef0123456789', { expiresIn: '5m' });
  assert.equal((await call('GET', '/api/auth/me', otherKey)).status, 401, 'token signed with another key refused');
  const hs512 = jwt.sign({ userId: users.admin.id, email: users.admin.email, role: 'ADMIN' }, SECRET, { algorithm: 'HS512', expiresIn: '5m' });
  assert.equal((await call('GET', '/api/auth/me', hs512)).status, 401, 'only HS256 accepted');
});

test('an admin password reset signs the user out everywhere', async () => {
  const admin = await loginFull(users.admin.email, users.admin.plain);
  const rep = await loginFull(users.rep.email, users.rep.plain);
  const r = await call('PUT', `/api/users/${users.rep.id}`, admin.token, { name: 'Sec rep', email: users.rep.email, role: 'SALESMAN', password: 'Brand-new-Pass-2026!' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const renew = await call('POST', '/api/auth/refresh-token', null, { refreshToken: rep.refreshToken });
  assert.ok(renew.status >= 400, `old refresh token no longer renews (${renew.status})`);
  assert.equal(await db.prisma.refreshToken.count({ where: { userId: users.rep.id } }), 0);
  users.rep.plain = 'Brand-new-Pass-2026!';
});

test('user updates: unknown roles, short passwords and self-demotion are refused', async () => {
  const admin = await loginFull(users.admin.email, users.admin.plain);
  assert.equal((await call('PUT', `/api/users/${users.rep.id}`, admin.token, { name: 'x', email: users.rep.email, role: 'SUPERUSER' })).status, 400);
  assert.equal((await call('PUT', `/api/users/${users.rep.id}`, admin.token, { name: 'x', email: users.rep.email, role: 'SALESMAN', password: 'short' })).status, 400);
  assert.equal((await call('PUT', `/api/users/${users.admin.id}`, admin.token, { name: 'x', email: users.admin.email, role: 'SALESMAN' })).status, 400);
  const rep = await loginFull(users.rep.email, users.rep.plain);
  assert.equal((await call('PUT', `/api/users/${users.rep.id}`, rep.token, { name: 'x', email: users.rep.email, role: 'ADMIN' })).status, 403, 'a salesman cannot change users');
});

test('unknown and wrong-password logins get the same answer', async () => {
  const a = await call('POST', '/api/auth/login', null, { email: 'nobody-here@example.com', password: 'Whatever-2026!' });
  const b = await call('POST', '/api/auth/login', null, { email: users.rep.email, password: 'Wrong-pass-2026!' });
  assert.deepEqual([a.status, a.body.error], [b.status, b.body.error]);
});
