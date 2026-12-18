/**
 * M4.4.2 (decision D1): the mobile app must not offer Verify / Deposit for collections and must never send `status` or
 * `depositReference` to PUT /api/collections/:id.
 *
 * Honest scope: the mobile app has no UI test runner (see TESTING_STRATEGY.md). Part A is a STATIC source guard (reads
 * mobile-app/src, like m421.test.js); it proves what the code contains, not what an emulator shows. Part B runs against the
 * REAL API (scratch database): it replays the exact requests the removed buttons used to send and shows the server refuses them
 * without changing anything, and that the supported mobile collection flow (create through the sync push, idempotent replay) works.
 */
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKit, num, balance, db } = require('./m441-helpers');

const SRC = process.env.M442_MOBILE_SRC || path.join(__dirname, '..', 'mobile-app', 'src'); // override only for the original-code proof (see report)
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const sources = walk(SRC).filter((f) => /\.(ts|tsx|js|jsx)$/.test(f) && !f.includes(`${path.sep}__tests__${path.sep}`));
const screen = read('screens', 'collections', 'CollectionsScreen.tsx');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const code = stripComments(screen);

/* ---------------- Part A: static source guards ---------------- */
test('A1 CollectionsScreen has no Verify/Deposit handler, button, prompt or status payload', () => {
  for (const [label, re] of [
    ['handleVerifyCollection', /handleVerifyCollection/], ['handleDepositCollection', /handleDepositCollection/],
    ['depositReference', /depositReference/], ['Alert.prompt', /Alert\.prompt/], ['a PUT request', /method:\s*['"]PUT['"]/],
    ['a PATCH/DELETE request', /method:\s*['"](PATCH|DELETE)['"]/], ['status: VERIFIED', /status:\s*['"]VERIFIED['"]/], ['status: DEPOSITED', /status:\s*['"]DEPOSITED['"]/],
    ['a request on /collections/<id>', /request\(\s*`\/collections\/\$\{/], ['a Verify button label', />\s*Verify\s*</], ['a Deposit button label', />\s*Deposit(ed)?\s*</],
    ['a lifecycle action style', /actionBtn|styles\.actions/]
  ]) assert.doesNotMatch(code, re, `CollectionsScreen must not contain ${label}`);
});

test('A2 the only API call left on the screen is the read-only list (GET /collections), and the back-office note is shown', () => {
  const requests = [...code.matchAll(/apiClient\.request\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(requests, ['endpoint'], 'one request, built from the list endpoint');
  assert.match(code, /let endpoint = '\/collections';/);
  assert.match(code, /fieldDataSource\.getCollections\(\)/);
  assert.match(code, /Verification and deposit are handled by the back office\./);
  assert.match(code, /testID="collection-backoffice-note"/);
  assert.match(screen, /M4\.4\.2 \(D1\)/, 'the reason is documented next to the removal');
});

test('A3 supported read-only information is still rendered (amount, method, date, reference, notes, status badge, filters, add button)', () => {
  for (const re of [/collection\.amount\.toFixed\(2\)/, /collection\.method/, /collection\.collectionDate/, /Ref: \{collection\.referenceNumber\}/, /collection\.notes/, /collection\.status/, /navigation\.navigate\('NewCollection'\)/, /selectedMethod/, /onRefresh/]) assert.match(code, re);
  assert.match(code, /referenceNumber:\s*item\.referenceNumber \|\| item\.refNo \|\| item\.ref_no/, 'cheque/reference mapping unchanged');
});

test('A4 no file in mobile-app/src sends depositReference or writes to /collections/<id> (any method other than GET), and no helper exists for it', () => {
  const offenders = [];
  for (const f of sources) {
    const text = stripComments(fs.readFileSync(f, 'utf8')); const rel = path.relative(SRC, f);
    if (/depositReference/.test(text)) offenders.push(`${rel}: depositReference`);
    for (const m of text.matchAll(/\/collections\/(\$\{|:id|['"`])/g)) {
      const around = text.slice(m.index, m.index + 260);
      if (/method:\s*['"](PUT|PATCH|DELETE|POST)['"]/.test(around)) offenders.push(`${rel}: write to /collections/<id>`);
    }
    if (/(verifyCollection|depositCollection)/i.test(text)) offenders.push(`${rel}: verify/deposit helper`);
  }
  assert.deepEqual(offenders, []);
  const api = stripComments(read('services', 'api.ts'));
  assert.match(api, /async createCollection\(/, 'creating a collection is still available');
  assert.equal([...api.matchAll(/\/collections/g)].length >= 1, true);
});

test('A5 collection sync is unchanged: the sync engine still maps collections to the create-only "collections" entity and the creation screen still posts through the queue', () => {
  const engine = read('services', 'syncEngine.ts');
  assert.match(engine, /collections:\s*'collections'/);
  assert.match(engine, /if \(item\.tableName === 'collections'\)/);
  const create = stripComments(read('screens', 'collections', 'NewCollectionScreen.tsx'));
  assert.doesNotMatch(create, /depositReference|status:\s*['"](VERIFIED|DEPOSITED)['"]/);
  assert.match(create, /invoiceId/, 'the single-invoice creation flow is intact');
});

test('A6 no mobile code registers PDC or any deposit workflow in this milestone', () => {
  const screensDir = walk(path.join(SRC, 'screens')).map((f) => path.basename(f));
  assert.equal(screensDir.some((n) => /pdc|deposit/i.test(n)), false, 'no PDC/deposit screen was added');
  assert.doesNotMatch(code, /pdc|\/pdcs/i);
});

/* ---------------- Part B: real API behaviour ---------------- */
const kit = createKit('m442');
let sales; let territory;
test.before(async () => {
  await kit.start({ acct: 'ACCOUNTANT', sales: 'SALESMAN' });
  territory = await db.prisma.territory.create({ data: { name: kit.uniq('TERR') } });
  await db.prisma.user.update({ where: { id: kit.creds.sales.id }, data: { territoryId: territory.id } });
  sales = kit.tokens.sales;
});
test.after(() => kit.stop());

const snap = async (id) => { const r = await db.prisma.collection.findUnique({ where: { id } }); return JSON.stringify({ ...r, amount: num(r.amount), updatedAt: undefined }); };
const salesInvoice = async (c, total) => { // a salesman may only collect against invoices of his own orders
  const order = await db.prisma.order.create({ data: { customerId: c.id, orderNumber: kit.uniq('O'), totalAmount: total, salesmanId: kit.creds.sales.id } });
  return db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: kit.uniq('I'), subtotal: total, grandTotal: total } });
};
const push = (op) => kit.call('POST', '/api/sync/push', sales, { operations: [op] });

test('B1 the exact requests the removed buttons used to send are refused by the server and change nothing (no status, no overwritten reference, no PDC, no balance change)', async () => {
  const c = await kit.customer({ territoryId: territory.id }); const inv = await kit.invoice(c, 300);
  const made = await kit.call('POST', '/api/collections', kit.tokens.acct, { customer_id: c.id, invoice_id: inv.id, method: 'CHEQUE', amount: 120, ref_no: 'CHQ-987654' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const before = await snap(made.body.id); const netBefore = (await balance(kit, kit.tokens.acct, c.id)).netBalance;
  const old = [{ status: 'VERIFIED' }, { status: 'DEPOSITED', depositReference: 'DEP-REF-1' }];
  for (const body of old) {
    const r = await kit.call('PUT', `/api/collections/${made.body.id}`, kit.tokens.acct, body);
    assert.equal(r.status, 409, JSON.stringify(body)); assert.equal(r.body.code, 'COLLECTION_STATE_NOT_SUPPORTED');
  }
  assert.equal(await snap(made.body.id), before, 'the cheque reference CHQ-987654 and every other field are intact');
  assert.equal((await db.prisma.collection.findUnique({ where: { id: made.body.id } })).refNo, 'CHQ-987654');
  assert.equal(await db.prisma.pDC.count({ where: { customerId: c.id } }), 0, 'no PDC was created');
  assert.equal(await db.prisma.collection.count({ where: { customerId: c.id } }), 1);
  assert.equal((await balance(kit, kit.tokens.acct, c.id)).netBalance, netBefore);
});

test('B2 supported mobile flow still works: a collection pushed through /api/sync/push is created once, a replay returns the same receipt, and the amount, method and cheque reference are preserved', async () => {
  const c = await kit.customer({ territoryId: territory.id }); const inv = await salesInvoice(c, 250); const id = kit.uniq('REQ');
  const op = { entity: 'collections', action: 'create', clientRequestId: id, payload: { customerId: c.id, invoiceId: inv.id, method: 'CHEQUE', amount: 100, refNo: 'CHQ-555' } };
  const a = await push(op); assert.equal(a.status, 200, JSON.stringify(a.body)); assert.equal(a.body.results[0].status, 'synced', JSON.stringify(a.body.results[0])); assert.equal(a.body.results[0].replayed, false);
  const b = await push(op); assert.equal(b.body.results[0].status, 'synced'); assert.equal(b.body.results[0].replayed, true);
  assert.equal(b.body.results[0].resource.receiptNo, a.body.results[0].resource.receiptNo);
  const rows = await db.prisma.collection.findMany({ where: { customerId: c.id } });
  assert.equal(rows.length, 1); assert.deepEqual([num(rows[0].amount), rows[0].method, rows[0].refNo], [100, 'CHEQUE', 'CHQ-555']);
  assert.equal(await db.prisma.pDC.count({ where: { customerId: c.id } }), 0, 'sync created no PDC');
  assert.equal((await balance(kit, kit.tokens.acct, c.id)).netBalance, 150);
});

test('B3 the salesman role (mobile user) cannot use PUT /api/collections at all (403), and the read-only list still works', async () => {
  const c = await kit.customer({ territoryId: territory.id }); const inv = await salesInvoice(c, 80);
  const made = await kit.call('POST', '/api/collections', sales, { customer_id: c.id, invoice_id: inv.id, method: 'CASH', amount: 30 });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await kit.call('PUT', `/api/collections/${made.body.id}`, sales, { status: 'VERIFIED' })).status, 403);
  assert.equal((await kit.call('PUT', `/api/collections/${made.body.id}`, sales, { refNo: 'X' })).status, 403);
  const list = await kit.call('GET', '/api/collections', sales); assert.equal(list.status, 200);
  const rows = Array.isArray(list.body) ? list.body : list.body.data; assert.ok(rows.some((r) => r.id === made.body.id));
});
