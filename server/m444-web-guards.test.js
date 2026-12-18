/**
 * M4.4.4 static guards for the warehouse transfer web screens, plus unit tests of the receipt-input validator.
 * STATIC: they read the source and prove what the code contains, not what a browser shows (e2e/warehouse-transfers.spec.js does that).
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const matrix = require('./services/permissionMatrix');

const ROOT = path.join(__dirname, '..');
const src = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r/g, '');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const detail = strip(src('app', 'dashboard', 'warehouse', 'transfers', '[id]', 'page.tsx'));
const list = strip(src('app', 'dashboard', 'warehouse', 'page.tsx'));
const perms = src('lib', 'workflow-permissions.ts');
const P = matrix.PERMISSIONS;
const rolesWith = (perm) => Object.values(matrix.ROLES).filter((r) => matrix.getPermissionsForRole(r).includes(perm)).sort();
const listOf = (name) => JSON.parse(perms.match(new RegExp(`${name} = (\\[[^\\]]*\\])`))[1].replace(/'/g, '"')).sort();

test('transfer role hints equal the server: receive/create/dispatch/cancel = stock:adjust, approve = APPROVERS, resolve = requireRole(ADMIN, ACCOUNTANT)', () => {
  const routes = src('server', 'routes', 'inventory.js');
  assert.deepEqual(listOf('TRANSFER_RECEIVER_ROLES'), rolesWith(P.STOCK_ADJUST));
  assert.deepEqual(listOf('TRANSFER_OPERATOR_ROLES'), rolesWith(P.STOCK_ADJUST));
  const approvers = JSON.parse(routes.match(/const APPROVERS = (\[[^\]]*\])/)[1].replace(/'/g, '"')).sort();
  assert.deepEqual(listOf('TRANSFER_APPROVER_ROLES'), approvers);
  const resolve = routes.match(/router\.post\('\/warehouse-transfers\/:id\/resolve', requireRole\((\[[^\]]*\])\)/);
  assert.ok(resolve, 'resolve route found'); assert.deepEqual(listOf('TRANSFER_RESOLVER_ROLES'), JSON.parse(resolve[1].replace(/'/g, '"')).sort());
  assert.match(routes, /router\.post\('\/warehouse-transfers\/:id\/receive', requirePermission\(PERMISSIONS\.STOCK_ADJUST\)/, 'receive stays on stock:adjust (decision U5)');
});

test('the permission matrix is unchanged by M4.4.4 (WAREHOUSE receives but cannot resolve; SUPERVISOR approves but cannot receive)', () => {
  const has = (role, p) => matrix.getPermissionsForRole(role).includes(p);
  assert.equal(has('WAREHOUSE', P.STOCK_ADJUST), true); assert.equal(has('SUPERVISOR', P.STOCK_ADJUST), false); assert.equal(has('AUDITOR', P.STOCK_ADJUST), false); assert.equal(has('SALESMAN', P.STOCK_ADJUST), false);
});

test('every transfer status has a label, including CLOSED_WITH_VARIANCE, REJECTED and CANCELLED', () => {
  for (const s of ['PENDING', 'APPROVED', 'IN_TRANSIT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED_WITH_VARIANCE', 'REJECTED', 'CANCELLED']) assert.match(perms, new RegExp(`${s}: \\{ label:`), s);
});

test('the web never posts an empty receive: the list page has no receive call; the detail page always sends explicit per-line cumulative quantities', () => {
  assert.doesNotMatch(list, /\/receive/, 'the list page no longer posts to /receive');
  assert.match(list, /action: 'approve' \| 'dispatch' \| 'cancel'/);
  const api = strip(src('lib', 'api.ts'));
  assert.match(api, /async receiveWarehouseTransfer\(id: string, items: Array<\{ itemId: string; receivedQty: number \}>\)[\s\S]*body: JSON\.stringify\(\{ items \}\)/);
  assert.doesNotMatch(detail, /JSON\.stringify\(\{\}\)|receiveWarehouseTransfer\(id, \[\]\)/);
  assert.equal((detail.match(/apiClient\.receiveWarehouseTransfer\(/g) || []).length, 3, 'selected lines, all remaining, nothing arrived');
  assert.match(detail, /receivedQty: Number\(targets\[i\.id\]\)/); assert.match(detail, /receivedQty: i\.dispatchedQty/); assert.match(detail, /receivedQty: 0/);
});

test('zero receipt is only reachable through an explicit destructive confirmation, and only while nothing has been received', () => {
  const m = detail.match(/const receiveNothing = \(\) => run\(\s*\{[\s\S]*?confirmLabel: 'Nothing arrived',\s*destructive: true/);
  assert.ok(m, 'confirmation with destructive flag');
  assert.match(detail, /transfer\.status === 'IN_TRANSIT' && nobodyReceivedYet/);
});

test('resolution: both actions need a reason through the confirmation dialog, which states the stock effect; WRITE_OFF says it is stock-ledger only (decision U6)', () => {
  assert.equal((detail.match(/fields: \[\{ name: 'reason', label: 'Reason', required: true, minLength: 5 \}\]/g) || []).length, 1);
  assert.match(detail, /recorded in the stock ledger only: no financial or general-ledger entry is posted/);
  assert.match(detail, /no financial or general-ledger entry is posted/);
  assert.match(detail, /canResolveTransfer\(user\?\.role\)/); assert.match(detail, /canReceiveTransfer\(user\?\.role\)/);
  assert.match(detail, /resolveWarehouseTransfer\(id, action, r\.values\.reason\)/);
});

test('single guarded request path: re-entry ref, confirmation first, reload after every attempt; batch rows are never merged', () => {
  assert.match(detail, /busy\.current/); assert.match(detail, /await load\(\); *\n? *\}/);
  assert.match(detail, /items\.map\(\(i\) => \(\s*<TableRow key=\{i\.id\}/, 'one table row per item row (batch split lines stay separate)');
  assert.doesNotMatch(detail, /groupBy|Map\(\s*items|new Map\(/, 'no merging of rows by product');
  assert.match(detail, /errors\[i\.id\]/); assert.match(detail, /disabled=\{processing \|\| invalid \|\| changed\.length === 0\}/);
});

test('no financial arithmetic or accounting calls in the transfer screens; quantities come from the server', () => {
  for (const [name, t] of Object.entries({ detail, list })) {
    assert.doesNotMatch(t, /toFixed|useCurrency|formatAmount|convertAmount|general-ledger\/|\/journal/, `${name}: no money maths or posting`);
  }
  assert.match(detail, /i\.outstandingQty/); assert.doesNotMatch(detail, /dispatchedQty - /, 'outstanding is not derived on the client (T2)');
  assert.match(detail, /getWarehouseTransferHistory/); assert.match(src('lib', 'api.ts'), /reference_type=STOCK_TRANSFER&reference_id=/);
});

test('stale loads cannot overwrite inputs: only the latest started load applies its result (strict-mode double mount race)', () => {
  assert.match(detail, /const seq = \+\+loadSeq\.current;/); assert.match(detail, /if \(seq !== loadSeq\.current\) return;/);
  assert.match(detail, /if \(seq === loadSeq\.current\) setLoading\(false\)/);
});

test('receipt input validator: whole units between "already received" and "dispatched"', () => {
  const js = ts.transpileModule(src('lib', 'transfer-receipt.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const ctx = { exports: {}, module: { exports: {} } }; vm.runInNewContext(js, ctx);
  const v = ctx.exports.validateReceiptTarget;
  assert.equal(v('4', 0, 10), null); assert.equal(v('0', 0, 10), null); assert.equal(v('10', 0, 10), null); assert.equal(v('7', 4, 10), null); assert.equal(v('4', 4, 10), null, 'unchanged is valid (a no-op)');
  assert.match(v('11', 0, 10), /exceed the 10 dispatched/); assert.match(v('3', 4, 10), /less than the 4 already received/);
  for (const bad of ['', '  ', '-1', '2.5', 'abc', '1e1']) assert.ok(v(bad, 0, 10), `"${bad}" refused`);
  assert.equal(v(' 5 ', 0, 10), null, 'surrounding spaces are tolerated');
});
