/**
 * Competitor coverage (2026-12-24): the phone checks supervisor approval codes offline with the same algorithm as the server.
 * Executes mobile-app/src/services/approvalCodes.ts (transpiled, with the app's own @noble/hashes) against
 * server/services/fieldControlService.computeCode, and checks the phone wiring statically.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const ts = require('typescript');
const { computeCode } = require('./services/fieldControlService');

const M = path.join(__dirname, '..', 'mobile-app');
const read = (...p) => fs.readFileSync(path.join(M, ...p), 'utf8');
const mobileRequire = require('module').createRequire(path.join(M, 'package.json'));

function loadApprovalCodes(kit) {
  const out = ts.transpileModule(read('src', 'services', 'approvalCodes.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
  const ctx = { exports: {}, module: { exports: {} }, console, Promise, Date, Number, String, Math };
  ctx.require = (id) => (id === './fieldKit' ? { cachedFieldKit: async () => kit } : mobileRequire(id));
  vm.runInNewContext(out, ctx);
  return ctx.exports;
}

test('phone and server compute identical codes (200 random vectors, both types)', () => {
  const A = loadApprovalCodes(null);
  for (let i = 0; i < 200; i += 1) {
    const key = crypto.randomBytes(32).toString('hex');
    const p = { type: i % 2 ? 'GEOFENCE' : 'CREDIT_LIMIT', customerId: crypto.randomUUID(), maxAmount: i % 2 ? null : Math.round(Math.random() * 100000) / 100, validDate: `2026-12-${String(1 + (i % 28)).padStart(2, '0')}` };
    assert.equal(A.computeApprovalCode(key, p), computeCode(key, p), JSON.stringify(p));
  }
  assert.equal(A.uaeDate(new Date('2026-12-24T20:30:00Z')), '2026-12-25');
});

test('phone check: accepts the right code; rejects wrong code, amount above approval, missing key', async () => {
  const key = 'f'.repeat(64);
  const A = loadApprovalCodes({ approvalKey: key });
  const today = A.uaeDate();
  const code = computeCode(key, { type: 'CREDIT_LIMIT', customerId: 'c1', maxAmount: 250, validDate: today });
  assert.equal(await A.checkApprovalCode({ type: 'CREDIT_LIMIT', customerId: 'c1', code, maxAmount: 250, amountNeeded: 200 }), null);
  assert.match(await A.checkApprovalCode({ type: 'CREDIT_LIMIT', customerId: 'c1', code, maxAmount: 250, amountNeeded: 300 }), /allows 250\.00/);
  assert.match(await A.checkApprovalCode({ type: 'CREDIT_LIMIT', customerId: 'c2', code, maxAmount: 250, amountNeeded: 10 }), /does not match/);
  assert.match(await A.checkApprovalCode({ type: 'CREDIT_LIMIT', customerId: 'c1', code, maxAmount: 999, amountNeeded: 10 }), /does not match/);
  assert.match(await loadApprovalCodes(null).checkApprovalCode({ type: 'GEOFENCE', customerId: 'c1', code: '123456' }), /Connect once/);
});

test('wiring: order entry sends the approval; route check-in reports blocked attempts and offers the code; messages queue offline', () => {
  const order = read('src', 'screens', 'orders', 'CreateOrderScreen.tsx');
  assert.match(order, /creditApprovalPayload\(selectedCustomer\)/);
  assert.match(order, /hasCreditApproval\(selectedCustomer, projectedBalance - creditLimit\)/);
  const lines = order.split('\n');
  assert.equal(lines[296].trim(), 'list_price: i.listPrice,');
  assert.equal(lines[297].trim(), 'discount: 0,');
  const route = read('src', 'screens', 'route', 'RouteScreen.tsx');
  assert.match(route, /reportLocationAlert\('MOCK_LOCATION'/);
  assert.match(route, /reportLocationAlert\('OUTSIDE_GEOFENCE'/);
  assert.match(route, /type="GEOFENCE"/);
  assert.match(read('src', 'services', 'api.ts'), /approvalCode: payload\.approvalCode/);
  const engine = read('src', 'services', 'syncEngine.ts');
  for (const k of ["field_alerts: 'fieldAlerts'", "messages: 'messages'", "survey_responses: 'surveyResponses'", "asset_verifications: 'assetVerifications'"]) assert.ok(engine.includes(k), k);
  assert.ok(JSON.parse(read('package.json')).dependencies['@noble/hashes']);
});
