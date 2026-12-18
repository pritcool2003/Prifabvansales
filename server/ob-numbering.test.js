/**
 * M4.3F phase 3: opening balances (document type OB), end to end.
 * Concurrent first use, unique numbers, rollback, document and line persistence, no duplicate ledger entries, maker-checker.
 * Real API process for HTTP; in-process calls where a failure has to be injected. Isolated per-file scratch database only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const openings = require('./services/openingBalanceService');
const auditService = require('./services/auditService');
const { startApi, caller, login } = require('./test-api');

const run = `ob${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const range = (n, from = 1) => Array.from({ length: n }, (_, i) => from + i);
const fmt = (n) => `OB-${String(n).padStart(5, '0')}`;
const creds = {};
let srv; let call; let tokens = {}; let p1; let p2; let adminCtx; let makerCtx;

const mkUser = async (key, role) => {
  const email = `${uniq(key)}@example.com`; const password = `Pw-${run}-Aa1!`;
  const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 10), name: key, role } });
  creds[key] = { email, password, id: u.id }; return u;
};
const mkWarehouse = () => db.prisma.warehouse.create({ data: { name: uniq('WH') } });
const lines = () => [{ productId: p1.id, quantity: 10, unitCost: 2.5 }, { productId: p2.id, quantity: 4, unitCost: 1 }]; // total value 29.00
const obBody = (warehouseId, extra = {}) => ({ kind: 'WAREHOUSE', warehouseId, reference: uniq('STOCKTAKE'), lines: lines(), ...extra });
const obSeries = () => db.prisma.documentSeries.findMany({ where: { type: 'OB' } });
const resetOB = async () => { await db.prisma.openingBalanceLine.deleteMany({}); await db.prisma.openingBalance.deleteMany({}); await db.prisma.documentSeries.deleteMany({ where: { type: 'OB' } }); };
const stockAt = async (warehouseId, productId) => (await db.prisma.warehouseStock.findMany({ where: { warehouseId, productId } })).reduce((a, r) => a + r.quantity, 0);
const ledgerFor = (docId) => db.prisma.stockLedger.findMany({ where: { referenceType: 'OPENING_BALANCE', referenceId: docId } });

test.before(async () => {
  await db.initializeData();
  const admin = await mkUser('admin', 'ADMIN'); adminCtx = { userId: admin.id, role: 'ADMIN' };
  const maker = await mkUser('maker', 'ACCOUNTANT'); makerCtx = { userId: maker.id, role: 'ACCOUNTANT' }; await mkUser('checker', 'ACCOUNTANT');
  p1 = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'OB 1', price: 10, stockQuantity: 0 } });
  p2 = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'OB 2', price: 10, stockQuantity: 0 } });
  await db.prisma.documentSeries.deleteMany({ where: { type: 'OB' } });
  srv = await startApi(); call = caller(srv);
  for (const k of ['admin', 'maker', 'checker']) tokens[k] = await login(call, creds[k].email, creds[k].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('HTTP: 20 simultaneous first-use creations: all 201, OB-00001..00020 unique, one series row, every document keeps its 2 lines and value, nothing posted', { timeout: 120000 }, async () => {
  assert.equal((await obSeries()).length, 0, 'precondition: no OB series yet');
  const whs = await Promise.all(range(20).map(mkWarehouse));
  const res = await Promise.all(whs.map((w) => call('POST', '/api/inventory/opening-balances', tokens.maker, obBody(w.id))));
  assert.deepEqual(res.map((r) => r.status), Array(20).fill(201), JSON.stringify(res.filter((r) => r.status !== 201).slice(0, 2)) + '\n' + srv.output().split(/\r?\n/).filter((l) => /P20\d\d|Unable to start|Error|ECONN|timed out|Timeout/.test(l)).slice(0, 6).join('\n').slice(0, 1500));
  assert.deepEqual(res.map((r) => r.body.number).sort(), range(20).map(fmt).sort(), 'unique and consecutive');
  for (const r of res) { assert.equal(r.body.status, 'DRAFT'); assert.equal(r.body.lines.length, 2); assert.equal(Number(r.body.totalValue), 29); assert.equal(r.body.createdById, creds.maker.id); }
  const s = await obSeries(); assert.equal(s.length, 1); assert.deepEqual([s[0].prefix, s[0].padding, s[0].nextNo, s[0].active, s[0].branch], ['OB-', 5, 21, true, 'MAIN']);
  assert.equal(await db.prisma.openingBalance.count(), 20); assert.equal(await db.prisma.openingBalanceLine.count(), 40, 'each document has exactly its own 2 lines: no partial documents');
  const persisted = await db.prisma.openingBalance.findMany({ include: { lines: true } });
  for (const d of persisted) assert.deepEqual(d.lines.map((l) => [l.quantity, Number(l.unitCost)]).sort(), [[10, 2.5], [4, 1]]);
  assert.equal(await db.prisma.stockLedger.count({ where: { referenceType: 'OPENING_BALANCE' } }), 0, 'creating a document posts nothing to the ledger');
  assert.equal(await db.prisma.auditLog.count({ where: { entity: 'OpeningBalance', action: 'OPENING_BALANCE_CREATED' } }), 20);
  assert.doesNotMatch(srv.output(), /P2002|Unique constraint failed/, 'no unique-constraint error in the server log');
});

test('HTTP: rejected requests leave no document, no number consumed and no series change', async () => {
  const w = await mkWarehouse(); const counter = (await obSeries())[0].nextNo; const docs = await db.prisma.openingBalance.count();
  const post = (b) => call('POST', '/api/inventory/opening-balances', tokens.maker, b);
  const noRef = await post({ ...obBody(w.id), reference: '' });
  const kind = await post({ ...obBody(w.id), kind: 'GARAGE' });
  const unknownProduct = await post({ ...obBody(w.id), lines: [{ productId: '00000000-0000-0000-0000-00000000dead', quantity: 1 }] });
  const dup = await post({ ...obBody(w.id), lines: [{ productId: p1.id, quantity: 1 }, { productId: p1.id, quantity: 2 }] });
  const noWh = await post({ ...obBody('00000000-0000-0000-0000-00000000dead') });
  const negative = await post({ ...obBody(w.id), lines: [{ productId: p1.id, quantity: -1 }] });
  assert.deepEqual([noRef.status, noRef.body.code], [400, 'REFERENCE_REQUIRED']); assert.deepEqual([kind.status, kind.body.code], [400, 'INVALID_KIND']);
  assert.deepEqual([unknownProduct.status, unknownProduct.body.code], [400, 'IMPORT_INVALID']); assert.deepEqual([dup.status, dup.body.code], [400, 'DUPLICATE_LINE']);
  assert.deepEqual([noWh.status, noWh.body.code], [404, 'WAREHOUSE_NOT_FOUND']); assert.deepEqual([negative.status, negative.body.code], [400, 'IMPORT_INVALID']);
  assert.equal((await obSeries())[0].nextNo, counter, 'counter unchanged'); assert.equal(await db.prisma.openingBalance.count(), docs, 'no document created');
});

test('rollback: 20 simultaneous first-use creations where every second one fails after the document exists: no partial documents or orphan lines, committed numbers exactly 1..10', { timeout: 120000 }, async () => {
  await resetOB();
  const whs = await Promise.all(range(20).map(mkWarehouse));
  const original = auditService.record; let n = 0;
  auditService.record = async (...args) => { n += 1; if (n % 2 === 0) throw new Error('injected failure after the document was created'); return original.apply(auditService, args); };
  let results;
  try { results = await Promise.allSettled(whs.map((w) => openings.create(obBody(w.id), makerCtx))); } finally { auditService.record = original; }
  const ok = results.filter((r) => r.status === 'fulfilled'); const bad = results.filter((r) => r.status === 'rejected');
  const unexpected = bad.filter((r) => !/injected failure/.test(r.reason.message)); assert.equal(unexpected.length, 0, 'unexpected failures besides the injected ones: ' + unexpected.slice(0, 3).map((r) => `${r.reason.code || ''} ${String(r.reason.message).split('\n').pop()}`).join(' | '));
  assert.equal(ok.length, 10); assert.equal(bad.length, 10); assert.ok(bad.every((r) => /injected failure/.test(r.reason.message)));
  assert.deepEqual(ok.map((r) => r.value.number).sort(), range(10).map(fmt).sort(), 'committed numbers unique, consecutive, none reissued');
  assert.equal(await db.prisma.openingBalance.count(), 10); assert.equal(await db.prisma.openingBalanceLine.count(), 20, 'no orphan lines from the failed documents');
  const s = await obSeries(); assert.equal(s.length, 1); assert.equal(s[0].nextNo, 11);
  assert.equal(await db.prisma.stockLedger.count({ where: { referenceType: 'OPENING_BALANCE' } }), 0);
});

test('rollback: a failed FIRST use leaves no series behind and the next first use starts at OB-00001', async () => {
  await resetOB(); const w = await mkWarehouse();
  const original = auditService.record; auditService.record = async () => { throw new Error('injected failure'); };
  try { await assert.rejects(openings.create(obBody(w.id), makerCtx), /injected failure/); } finally { auditService.record = original; }
  assert.equal((await obSeries()).length, 0); assert.equal(await db.prisma.openingBalance.count(), 0); assert.equal(await db.prisma.openingBalanceLine.count(), 0);
  const r = await call('POST', '/api/inventory/opening-balances', tokens.maker, obBody(w.id)); assert.equal(r.status, 201); assert.equal(r.body.number, fmt(1));
});

test('maker-checker and posting: self-approval refused, posted once, exactly one ledger entry per line, replays refused', { timeout: 120000 }, async () => {
  const w = await mkWarehouse();
  const created = await call('POST', '/api/inventory/opening-balances', tokens.maker, obBody(w.id)); const id = created.body.id; assert.equal(created.status, 201);
  const early = await call('POST', `/api/inventory/opening-balances/${id}/approve`, tokens.checker); assert.deepEqual([early.status, early.body.code], [409, 'INVALID_STATE'], 'cannot approve a draft');
  const sub = await call('POST', `/api/inventory/opening-balances/${id}/submit`, tokens.maker); assert.equal(sub.status, 201); assert.equal(sub.body.status, 'SUBMITTED');
  const self = await call('POST', `/api/inventory/opening-balances/${id}/approve`, tokens.maker); assert.deepEqual([self.status, self.body.code], [403, 'SELF_APPROVAL']);
  assert.equal((await ledgerFor(id)).length, 0); assert.equal(await stockAt(w.id, p1.id), 0, 'nothing posted by the refused approval');
  const ok = await call('POST', `/api/inventory/opening-balances/${id}/approve`, tokens.checker); assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.status, 'APPROVED'); assert.equal(ok.body.approvedById, creds.checker.id);
  const entries = await ledgerFor(id); assert.equal(entries.length, 2, 'one ledger entry per line');
  assert.equal(new Set(entries.map((e) => e.idempotencyKey)).size, 2); assert.ok(entries.every((e) => /^OPENING:/.test(e.idempotencyKey)));
  assert.deepEqual([await stockAt(w.id, p1.id), await stockAt(w.id, p2.id)], [10, 4]);
  const again = await call('POST', `/api/inventory/opening-balances/${id}/approve`, tokens.checker); assert.deepEqual([again.status, again.body.code], [409, 'ALREADY_POSTED']);
  assert.equal((await ledgerFor(id)).length, 2, 'replay posted nothing'); assert.deepEqual([await stockAt(w.id, p1.id), await stockAt(w.id, p2.id)], [10, 4]);
});

test('concurrent approvals of ONE document post it exactly once (5 simultaneous)', { timeout: 120000 }, async () => {
  const w = await mkWarehouse();
  const id = (await call('POST', '/api/inventory/opening-balances', tokens.maker, obBody(w.id))).body.id;
  await call('POST', `/api/inventory/opening-balances/${id}/submit`, tokens.maker);
  const r = await Promise.all(range(5).map(() => call('POST', `/api/inventory/opening-balances/${id}/approve`, tokens.checker)));
  assert.equal(r.filter((x) => x.status === 201).length, 1, JSON.stringify(r.map((x) => x.status)));
  assert.ok(r.filter((x) => x.status !== 201).every((x) => x.status === 409 && ['ALREADY_POSTED', 'INVALID_STATE'].includes(x.body.code)));
  assert.equal((await ledgerFor(id)).length, 2, 'exactly two ledger entries (one per line)'); assert.deepEqual([await stockAt(w.id, p1.id), await stockAt(w.id, p2.id)], [10, 4], 'stock posted exactly once');
});

test('a failing approval leaves nothing behind (all lines are rolled back, not just the failing one)', { timeout: 120000 }, async () => {
  const w = await mkWarehouse();
  const first = await call('POST', '/api/inventory/opening-balances', tokens.maker, { ...obBody(w.id), lines: [{ productId: p1.id, quantity: 5 }] });
  await call('POST', `/api/inventory/opening-balances/${first.body.id}/submit`, tokens.maker);
  assert.equal((await call('POST', `/api/inventory/opening-balances/${first.body.id}/approve`, tokens.checker)).status, 201);
  // second NEW_ONLY document: its FIRST line is fine, its SECOND line hits stock that already exists
  const second = await call('POST', '/api/inventory/opening-balances', tokens.maker, { ...obBody(w.id), lines: [{ productId: p2.id, quantity: 3 }, { productId: p1.id, quantity: 7 }] });
  await call('POST', `/api/inventory/opening-balances/${second.body.id}/submit`, tokens.maker);
  const bad = await call('POST', `/api/inventory/opening-balances/${second.body.id}/approve`, tokens.checker);
  assert.deepEqual([bad.status, bad.body.code], [409, 'OPENING_EXISTS']);
  assert.equal((await ledgerFor(second.body.id)).length, 0, 'no ledger entry from the failed approval, not even for its valid first line');
  assert.equal(await stockAt(w.id, p2.id), 0, 'the valid first line was rolled back'); assert.equal(await stockAt(w.id, p1.id), 5, 'existing stock untouched');
  assert.equal((await db.prisma.openingBalance.findUnique({ where: { id: second.body.id } })).status, 'SUBMITTED', 'document stays submitted');
});

test('two DIFFERENT opening balances for the same warehouse and product approved at the same moment: only one may post (NEW_ONLY is a starting point)', { timeout: 120000 }, async () => {
  for (let round = 1; round <= 10; round++) {
    const w = await mkWarehouse(); const docs = [];
    for (const qty of [5, 9]) {
      const d = await call('POST', '/api/inventory/opening-balances', tokens.maker, { ...obBody(w.id), lines: [{ productId: p1.id, quantity: qty }] });
      await call('POST', `/api/inventory/opening-balances/${d.body.id}/submit`, tokens.maker); docs.push(d.body.id);
    }
    const r = await Promise.all(docs.map((id) => call('POST', `/api/inventory/opening-balances/${id}/approve`, tokens.checker)));
    const posted = r.filter((x) => x.status === 201).length;
    const entries = (await Promise.all(docs.map(ledgerFor))).flat();
    const qty = await stockAt(w.id, p1.id);
    assert.equal(posted, 1, `round ${round}: exactly one document may post (statuses ${JSON.stringify(r.map((x) => [x.status, x.body.code]))}); stock ended at ${qty} with ${entries.length} ledger entries`);
    assert.equal(entries.length, 1, `round ${round}: one ledger entry`); assert.ok([5, 9].includes(qty), `round ${round}: stock is one document's quantity, not the sum (got ${qty})`);
  }
});
