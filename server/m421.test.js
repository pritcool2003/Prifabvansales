/**
 * M4.2.1 tests: local-to-server customer id mapping, reconciliation deletion integrity, and guards for the
 * mobile logout / session-expiry / Sync Center behaviour (source-level, because the app has no UI test runner).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const db = require('./database');
const ledger = require('./services/stockLedgerService');
const orderService = require('./services/orderService');

const run = `m421${Date.now()}`;
let seq = 0; let admin; let adminUser;
const uniq = (p) => `${run}-${p}${++seq}`;
const mobile = (...p) => fs.readFileSync(path.join(__dirname, '..', 'mobile-app', 'src', ...p), 'utf8');

test.before(async () => {
  await db.initializeData(); // M4.3D: wait for the default series/settings before this file seeds overlapping series
  admin = await db.prisma.user.create({ data: { email: `${uniq('adm')}@example.com`, password: 'x', name: 'Admin', role: 'ADMIN' } });
  adminUser = { userId: admin.id, role: 'ADMIN' };
  for (const [type, prefix] of [['SO', 'SO-'], ['CN', 'CN-'], ['ST', 'ST-']]) {
    await db.prisma.documentSeries.upsert({ where: { type_branch_active: { type, branch: 'MAIN', active: true } }, update: {}, create: { type, branch: 'MAIN', prefix, padding: 5, nextNo: 1, active: true } });
  }
});
test.after(async () => { await db.prisma.$disconnect(); });

/* ------------------------------------------------------------------ customer id mapping */
const loadIdentity = () => {
  const js = ts.transpileModule(mobile('services', 'customerIdentity.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', js)(m, m.exports);
  return m.exports;
};

test('customer identity helper: only the server id is accepted; a local-only customer is refused', () => {
  const { getServerCustomerId, requireServerCustomerId } = loadIdentity();
  assert.equal(getServerCustomerId({ id: 'localAbC123', serverId: 'srv-uuid-1' }), 'srv-uuid-1', 'server id wins over the local id');
  assert.equal(getServerCustomerId({ id: 'localAbC123', server_id: 'srv-uuid-2' }), 'srv-uuid-2');
  assert.equal(getServerCustomerId({ id: 'localAbC123', serverId: '' }), null, 'a customer created offline has no server id yet');
  assert.equal(getServerCustomerId({ id: 'localAbC123' }), null, 'the local id is never returned as a fallback');
  assert.equal(getServerCustomerId(null), null);
  assert.throws(() => requireServerCustomerId({ id: 'localAbC123', serverId: '' }), /not been synchronised/);
  assert.equal(requireServerCustomerId({ id: 'x', serverId: ' S1 ' }), 'S1');
});

test('picker rows: a local record resolves to its server id (or null), an API row to its own id; never the local id', () => {
  const { getServerRef } = loadIdentity();
  assert.equal(getServerRef({ id: 'localAbC123', serverId: 'srv-1' }), 'srv-1');
  assert.equal(getServerRef({ id: 'localAbC123', serverId: '' }), null, 'unsynced local record has no usable reference');
  assert.equal(getServerRef({ id: 'localAbC123', server_id: 'srv-2' }), 'srv-2');
  assert.equal(getServerRef({ id: 'srv-api-3', name: 'plain API row' }), 'srv-api-3', 'API rows already carry the server id');
  assert.equal(getServerRef(null), null);
});

test('Collections / Returns pickers and promotion scope never send a local id', () => {
  for (const f of [['screens', 'collections', 'NewCollectionScreen.tsx'], ['screens', 'returns', 'NewReturnScreen.tsx']]) {
    const src = mobile(...f);
    assert.match(src, /getServerRef\(item\)/, f.join('/'));
    assert.doesNotMatch(src, /onPress=\{\(\) => setCustomerId\(item\.id\)\}/, f.join('/'));
  }
  const ret = mobile('screens', 'returns', 'NewReturnScreen.tsx');
  assert.doesNotMatch(ret, /setProductId\(item\.id\)/, 'return product reference is the server product id');
  assert.match(mobile('screens', 'orders', 'CreateOrderScreen.tsx'), /getServerCustomerId\(selectedCustomer as any\) \|\| ''/, 'promotion customer scope uses the server id');
});

test('server: an order that carries a local (device-only) customer id is refused, the server id is accepted', async () => {
  const customer = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'M421 Customer' } });
  const product = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'M421 P', price: 10, stockQuantity: 50 } });
  const lines = [{ product_id: product.id, quantity: 1, unit_price: 10 }];
  await assert.rejects(orderService.createOrder({ customer_id: 'localAbC123xyz', status: 'CONFIRMED', order_items: lines }, adminUser), (e) => /customer/i.test(e.message) || e.code === 'CUSTOMER_NOT_FOUND');
  const ok = await orderService.createOrder({ customer_id: customer.id, status: 'PENDING', order_items: lines, clientRequestId: uniq('req') }, adminUser);
  assert.equal(ok.customerId, customer.id);
});

test('mobile screens use the shared identity helper for every server-bound customer reference', () => {
  const order = mobile('screens', 'orders', 'CreateOrderScreen.tsx');
  assert.match(order, /requireServerCustomerId\(selectedCustomer/);
  assert.match(order, /customer_id: orderCustomerServerId/);
  assert.match(order, /customerId: orderCustomerServerId/, 'local order rows store the server customer id, like orders pulled from the server');
  assert.match(order, /creditAPI\.getLedger\(customerServerId\)/);
  assert.match(order, /creditAPI\.getCustomerPricing\(customerServerId\)/);
  assert.match(order, /getPricingMapForCustomer\(customerServerId\)/, 'pricing rows are keyed by the server customer id');
  assert.doesNotMatch(order, /selectedCustomer\.id,\s*\n\s*order_items/);
  assert.doesNotMatch(order, /getPricingMapForCustomer\(customerId\)/);
  assert.match(mobile('screens', 'customers', 'CustomerDetailScreen.tsx'), /getServerCustomerId\(customer as any\)/);
});

/* ------------------------------------------------------------------ reconciliation deletion */
async function mkRec() {
  const sm = await db.prisma.user.create({ data: { email: `${uniq('sm')}@example.com`, password: 'x', name: 'Salesman', role: 'SALESMAN' } });
  await db.prisma.van.create({ data: { plateNumber: uniq('VAN'), salesmanId: sm.id } });
  const p1 = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'R1', price: 10, stockQuantity: 0 } });
  const p2 = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'R2', price: 10, stockQuantity: 0 } });
  const rec = await ledger.createReconciliation({ salesmanId: sm.id, items: [{ productId: p1.id, physicalClosingStock: 0 }, { productId: p2.id, physicalClosingStock: 0 }] }, adminUser);
  return { sm, rec };
}
const itemCount = (id) => db.prisma.stockReconciliationItem.count({ where: { reconciliationId: id } });
const orphanCount = async () => Number((await db.prisma.$queryRawUnsafe('SELECT count(*)::int AS n FROM stock_reconciliation_items i LEFT JOIN stock_reconciliations r ON r.id = i.reconciliation_id WHERE r.id IS NULL'))[0].n);

test('deleting a pending reconciliation removes its items in one transaction, leaves no orphan rows, and keeps audit history', async () => {
  const before = await orphanCount();
  const { rec } = await mkRec();
  assert.equal(await itemCount(rec.id), 2);
  const result = await ledger.deletePendingReconciliation(rec.id, adminUser);
  assert.deepEqual(result, { deleted: true, items: 2 });
  assert.equal(await db.prisma.stockReconciliation.count({ where: { id: rec.id } }), 0);
  assert.equal(await itemCount(rec.id), 0);
  assert.equal(await orphanCount(), before, 'no new orphan rows');
  const log = await db.prisma.auditLog.findMany({ where: { entity: 'StockReconciliation', entityId: rec.id }, orderBy: { id: 'asc' } });
  const actions = log.map((l) => l.action);
  assert.ok(actions.includes('RECONCILIATION_CREATED'), 'creation audit entry preserved');
  assert.ok(actions.includes('RECONCILIATION_DISCARDED'), 'discard audit entry written');
  assert.equal(log.find((l) => l.action === 'RECONCILIATION_DISCARDED').details?.itemsRemoved ?? log.find((l) => l.action === 'RECONCILIATION_DISCARDED').diffJson?.itemsRemoved, 2);
});

test('an approved reconciliation can never be deleted; its items stay', async () => {
  const { rec } = await mkRec();
  await db.prisma.stockReconciliation.update({ where: { id: rec.id }, data: { status: 'APPROVED' } });
  await assert.rejects(ledger.deletePendingReconciliation(rec.id, adminUser), (e) => e.code === 'INVALID_STATE' && e.statusCode === 409);
  assert.equal(await db.prisma.stockReconciliation.count({ where: { id: rec.id } }), 1);
  assert.equal(await itemCount(rec.id), 2);
});

test('concurrent deletion attempts: exactly one deletes, the others are harmless no-ops, no orphans, one discard audit entry', async () => {
  const before = await orphanCount();
  const { rec } = await mkRec();
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => ledger.deletePendingReconciliation(rec.id, adminUser)));
  assert.equal(results.filter((r) => r.status === 'rejected').length, 0, 'no caller errors');
  assert.equal(results.filter((r) => r.value.deleted).length, 1, 'exactly one caller deleted it');
  assert.equal(await itemCount(rec.id), 0);
  assert.equal(await orphanCount(), before);
  assert.equal(await db.prisma.auditLog.count({ where: { entity: 'StockReconciliation', entityId: rec.id, action: 'RECONCILIATION_DISCARDED' } }), 1);
});

test('deleting a missing reconciliation is a no-op; rollback inside an outer transaction removes nothing', async () => {
  assert.deepEqual(await ledger.deletePendingReconciliation('00000000-0000-0000-0000-000000000000', adminUser), { deleted: false, items: 0 });
  const { rec } = await mkRec();
  await assert.rejects(db.prisma.$transaction(async (tx) => {
    await ledger.deletePendingReconciliation(rec.id, adminUser, tx);
    throw new Error('outer failure');
  }), /outer failure/);
  assert.equal(await db.prisma.stockReconciliation.count({ where: { id: rec.id } }), 1, 'parent restored by rollback');
  assert.equal(await itemCount(rec.id), 2, 'items restored by rollback');
});

test('the database rejects a new reconciliation item without a parent (foreign key from migration 20261107140000)', async () => {
  const p = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'FK', price: 1, stockQuantity: 0 } });
  await assert.rejects(db.prisma.stockReconciliationItem.create({ data: { reconciliationId: '00000000-0000-0000-0000-00000000dead', productId: p.id } }), /foreign key|Foreign key/i);
});

/* ------------------------------------------------------------------ auth / logout / sync guards (source level) */
test('server: invalid or expired tokens answer 401 (with a code); 403 stays for permission errors', () => {
  const src = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  assert.match(src, /status\(401\)\.json\(\{ error: 'Invalid or expired token'/);
  assert.match(src, /status\(403\)\.json\(\{ error: 'Insufficient permissions' \}\)/);
  assert.doesNotMatch(src, /status\(403\)\.json\(\{ error: 'Invalid or expired token' \}\)/);
});

test('mobile: 403 is not an expired session; 401 stops sync without touching the queue', () => {
  const auth = mobile('contexts', 'AuthContext.tsx');
  assert.match(auth, /const sessionRejected = status === 401;/);
  assert.match(auth, /subscribeSessionExpired/);
  const engine = mobile('services', 'syncEngine.ts');
  assert.match(engine, /error\?\.status === 401[\s\S]{0,400}i\.status = 'pending'/, 'a 401 puts the item back to pending without a retry count');
  assert.match(engine, /phase: 'auth_required'/);
  assert.match(engine, /sessionPresence\(\)/, 'no request is sent without a stored token (M4.4.5B-S2.0 C2: three-state presence; an unreadable store pauses)');
  assert.doesNotMatch(mobile('services', 'api.ts'), /status === 403[\s\S]{0,80}clearSession/);
});

test('mobile: logout warns about unsynced work, offers Cancel, and never clears the queue', () => {
  const profile = mobile('screens', 'profile', 'ProfileScreen.tsx');
  assert.match(profile, /getUnsyncedSummary/);
  assert.match(profile, /text: 'Cancel', style: 'cancel'/);
  assert.match(profile, /does NOT synchronise/);
  assert.match(profile, /onPress=\{confirmLogout\}/);
  const auth = mobile('contexts', 'AuthContext.tsx');
  const logoutBody = auth.slice(auth.indexOf('const logout = async'), auth.indexOf('const refreshUser'));
  assert.doesNotMatch(logoutBody, /syncQueue|destroyPermanently|unsafeResetDatabase|clearSyncedItems|discardQueueItem/);
});

test('mobile: Sync Center blocks overlapping syncs and shows started / in-progress / success / failure / conflict feedback', () => {
  const screen = mobile('screens', 'sync', 'SyncStatusScreen.tsx');
  assert.match(screen, /busy\.current/);
  assert.match(screen, /Retry started/);
  assert.match(screen, /Sync in progress/);
  assert.match(screen, /Sync succeeded at/);
  assert.match(screen, /Sync failed:/);
  assert.match(screen, /need review by a supervisor/);
  assert.match(screen, /Sign-in required/);
});

/* ------------------------------------------------------------------ backup credential handling */
test('backup script: the database password never reaches the pg_dump argument list, the manifest or the output', (t) => {
  const { spawnSync } = require('child_process');
  const os = require('os');
  const pgBin = ['C:/Program Files/PostgreSQL/18/bin', ...(process.env.PATH || '').split(path.delimiter)].find((d) => d && fs.existsSync(path.join(d, process.platform === 'win32' ? 'pg_dump.exe' : 'pg_dump')));
  if (!pgBin || !process.env.DATABASE_URL) return t.skip('pg_dump or DATABASE_URL not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm421-bk-'));
  const hook = path.join(dir, 'hook.js');
  const argvLog = path.join(dir, 'argv.log');
  fs.writeFileSync(hook, "const cp=require('child_process'),fs=require('fs');const o=cp.spawnSync;cp.spawnSync=function(c,a){if(c==='pg_dump'&&!(a||[]).includes('--version'))fs.appendFileSync(process.env.ARGV_LOG,JSON.stringify({c,a})+'\\n');return o.apply(this,arguments);};");
  const password = decodeURIComponent(new URL(process.env.DATABASE_URL).password);
  assert.ok(password.length >= 6, 'test needs a password to look for');
  const r = spawnSync(process.execPath, ['-r', hook, path.join(__dirname, '..', 'scripts', 'backup-postgres.js')], {
    env: { ...process.env, PATH: `${pgBin}${path.delimiter}${process.env.PATH}`, BACKUP_DIR: dir, ARGV_LOG: argvLog },
    encoding: 'utf8',
  });
  try {
    assert.equal(r.status, 0, r.stderr);
    const argv = fs.readFileSync(argvLog, 'utf8');
    assert.ok(argv.includes('--dbname'), 'pg_dump was invoked');
    assert.ok(!argv.includes(password) && !argv.includes(encodeURIComponent(password)), 'password absent from pg_dump arguments');
    assert.ok(!/postgres(ql)?:\/\//i.test(argv), 'no connection URL on the command line');
    assert.ok(!(r.stdout + r.stderr).includes(password), 'password absent from script output');
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'hook.json')) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes(password), 'password absent from manifest');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
