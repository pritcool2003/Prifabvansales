/**
 * M4.4.1 (3): opening balance ALIGN mode against NEW_ONLY (real API, scratch database).
 * ALIGN posts the DIFFERENCE between the counted quantity and the current stock; only an ADMIN may post it. NEW_ONLY refuses
 * any line whose location already holds stock. Approvals for one target are serialised by a transaction-level advisory lock, so
 * concurrent documents form a consistent chain (each one starts from the stock the previous one left).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const inv = require('./services/inventoryService');
const { createKit, whStock, ledgerRows, db } = require('./m441-helpers');

const kit = createKit('m441o');
let adminCtx; let p1; let p2; let p3;
const T = () => kit.tokens;

test.before(async () => {
  await kit.start({ admin: 'ADMIN', admin2: 'ADMIN', acct: 'ACCOUNTANT', acct2: 'ACCOUNTANT', wh: 'WAREHOUSE', sales: 'SALESMAN' });
  adminCtx = { userId: kit.creds.admin.id, role: 'ADMIN' };
  p1 = await kit.product(); p2 = await kit.product(); p3 = await kit.product();
});
test.after(() => kit.stop());

const stockOf = (warehouseId, p) => whStock(warehouseId, p.id);
const withStock = async (warehouseId, entries) => { for (const [p, q] of entries) await inv.postGrn({ warehouseId, items: [{ productId: p.id, quantity: q }] }, adminCtx); };
const create = (warehouseId, mode, lines, token = T().wh) => kit.call('POST', '/api/inventory/opening-balances', token, { kind: 'WAREHOUSE', warehouseId, mode, reference: kit.uniq('SHEET'), lines: lines.map(([p, q]) => ({ productId: p.id, quantity: q, unitCost: 1 })) });
const submit = (id, token = T().wh) => kit.call('POST', `/api/inventory/opening-balances/${id}/submit`, token, {});
const approve = (id, token) => kit.call('POST', `/api/inventory/opening-balances/${id}/approve`, token, {});
const doc = (id) => db.prisma.openingBalance.findUnique({ where: { id } });
const obRows = (docId) => ledgerRows({ referenceType: 'OPENING_BALANCE', referenceId: docId });
async function submitted(warehouseId, mode, lines, maker = T().wh) {
  const c = await create(warehouseId, mode, lines, maker); assert.equal(c.status, 201, JSON.stringify(c.body));
  const s = await submit(c.body.id, maker); assert.equal(s.status, 201, JSON.stringify(s.body));
  return c.body;
}

test('ALIGN: any maker may create and submit it, but only an ADMIN can post it (403 ADMIN_REQUIRED for accountants); nothing changes until then', async () => {
  const wh = await kit.warehouse(); await withStock(wh.id, [[p1, 10]]);
  const d = await submitted(wh.id, 'ALIGN', [[p1, 7]]);
  assert.equal(d.mode, 'ALIGN');
  for (const token of [T().acct, T().acct2]) {
    const r = await approve(d.id, token);
    assert.equal(r.status, 403, JSON.stringify(r.body)); assert.equal(r.body.code, 'ADMIN_REQUIRED');
  }
  assert.equal((await approve(d.id, T().wh)).status, 403, 'warehouse role cannot approve at all');
  assert.equal((await approve(d.id, T().sales)).status, 403);
  assert.equal((await doc(d.id)).status, 'SUBMITTED'); assert.equal(await stockOf(wh.id, p1), 10);
  assert.equal((await obRows(d.id)).length, 0);

  const ok = await approve(d.id, T().admin);
  assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.status, 'APPROVED');
  assert.equal(await stockOf(wh.id, p1), 7, 'ALIGN to 7 posts -3, it does not add 7');
});

test('ALIGN posts differences only: increase, decrease, no-change (no entry) and a new product; ledger metadata records previous and counted quantities', async () => {
  const wh = await kit.warehouse(); await withStock(wh.id, [[p1, 10], [p2, 6]]);
  const d = await submitted(wh.id, 'ALIGN', [[p1, 15], [p2, 6], [p3, 4]]);
  assert.equal((await approve(d.id, T().admin)).status, 201);
  assert.deepEqual([await stockOf(wh.id, p1), await stockOf(wh.id, p2), await stockOf(wh.id, p3)], [15, 6, 4]);
  const rows = await obRows(d.id);
  assert.equal(rows.length, 2, 'p2 was already correct: no movement');
  const by = Object.fromEntries(rows.map((r) => [r.productId, r]));
  assert.equal(by[p1.id].quantity, 5); assert.equal(by[p3.id].quantity, 4); assert.equal(by[p2.id], undefined);
  assert.deepEqual([by[p1.id].metadata.mode, by[p1.id].metadata.previousQty, by[p1.id].metadata.countedQty], ['ALIGN', 10, 15]);
  assert.deepEqual([by[p3.id].metadata.previousQty, by[p3.id].metadata.countedQty], [0, 4]);

  const down = await submitted(wh.id, 'ALIGN', [[p1, 2]]);
  assert.equal((await approve(down.id, T().admin)).status, 201);
  assert.equal(await stockOf(wh.id, p1), 2);
  const r = (await obRows(down.id))[0];
  assert.equal(r.quantity, 13, 'decrease 15 -> 2 is recorded as a positive quantity with an ADJUSTMENT destination');
  assert.equal(r.destinationType, 'ADJUSTMENT'); assert.equal(r.metadata.previousQty, 15);
});

test('ALIGN approval is exactly-once: replays answer 409 ALREADY_POSTED; 6 simultaneous approvals post one set of entries', async () => {
  const wh = await kit.warehouse(); await withStock(wh.id, [[p1, 10]]);
  const d = await submitted(wh.id, 'ALIGN', [[p1, 4]]);
  const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => approve(d.id, i % 2 ? T().admin : T().admin2)));
  assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => [r.status, r.body.code])));
  assert.ok(rs.filter((r) => r.status !== 201).every((r) => r.status === 409 && r.body.code === 'ALREADY_POSTED'));
  assert.equal(await stockOf(wh.id, p1), 4); assert.equal((await obRows(d.id)).length, 1);
  const again = await approve(d.id, T().admin); assert.equal(again.status, 409); assert.equal(again.body.code, 'ALREADY_POSTED');
  assert.equal(await stockOf(wh.id, p1), 4);
});

test('advisory lock: concurrent ALIGN documents for one warehouse form a consistent chain (each starts from the stock the previous one left), 5 rounds', async () => {
  for (let round = 0; round < 5; round++) {
    const wh = await kit.warehouse(); await withStock(wh.id, [[p1, 10]]);
    const a = await submitted(wh.id, 'ALIGN', [[p1, 20]]); const b = await submitted(wh.id, 'ALIGN', [[p1, 5]]);
    const rs = await Promise.all([approve(a.id, T().admin), approve(b.id, T().admin2)]);
    assert.deepEqual(rs.map((r) => r.status), [201, 201], `round ${round}: ${JSON.stringify(rs.map((r) => r.body))}`);
    const final = await stockOf(wh.id, p1);
    assert.ok([20, 5].includes(final), `round ${round}: final stock ${final} must equal the LAST document's count (20 or 5); 15 or 25 would mean both read the same starting stock`);
    const rows = [...(await obRows(a.id)), ...(await obRows(b.id))].sort((x, y) => x.createdAt - y.createdAt);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].metadata.previousQty, 10, 'the first approval starts from the original stock');
    assert.equal(rows[1].metadata.previousQty, rows[0].metadata.countedQty, 'the second approval starts from what the first left');
    const signed = rows.map((r) => (r.destinationType === 'ADJUSTMENT' ? -r.quantity : r.quantity));
    assert.equal(10 + signed[0] + signed[1], final, 'ledger deltas reproduce the final stock');
  }
});

test('NEW_ONLY contrast: refused (409 OPENING_EXISTS) where stock exists, nothing posted and the document stays SUBMITTED; on an empty warehouse it posts the full quantity', async () => {
  const wh = await kit.warehouse(); await withStock(wh.id, [[p1, 10]]);
  const d = await submitted(wh.id, 'NEW_ONLY', [[p1, 7]]);
  const r = await approve(d.id, T().acct);
  assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.code, 'OPENING_EXISTS'); assert.equal(r.body.details.productId, p1.id);
  assert.equal(await stockOf(wh.id, p1), 10); assert.equal((await doc(d.id)).status, 'SUBMITTED'); assert.equal((await obRows(d.id)).length, 0);

  const empty = await kit.warehouse();
  const e = await submitted(empty.id, 'NEW_ONLY', [[p1, 7], [p2, 3]]);
  assert.equal((await approve(e.id, T().acct)).status, 201, 'a NEW_ONLY document can be approved by an accountant other than its maker');
  assert.deepEqual([await stockOf(empty.id, p1), await stockOf(empty.id, p2)], [7, 3]);
  const again = await submitted(empty.id, 'NEW_ONLY', [[p1, 9]]);
  assert.equal((await approve(again.id, T().acct)).body.code, 'OPENING_EXISTS', 'a second opening balance for the same stock is refused');
  assert.equal(await stockOf(empty.id, p1), 7);
});

test('ALIGN on a warehouse without stock behaves like a full opening (delta = counted quantity) and a ledger entry per line', async () => {
  const wh = await kit.warehouse();
  const d = await submitted(wh.id, 'ALIGN', [[p1, 8], [p2, 2]]);
  assert.equal((await approve(d.id, T().admin)).status, 201);
  assert.deepEqual([await stockOf(wh.id, p1), await stockOf(wh.id, p2)], [8, 2]);
  assert.deepEqual((await obRows(d.id)).map((r) => r.quantity).sort(), [2, 8]);
});

test('NEW_ONLY concurrency: two documents for the same empty warehouse approved at once -> exactly one posts, the other is refused (not 5 + 9 = 14)', async () => {
  for (let round = 0; round < 3; round++) {
    const wh = await kit.warehouse();
    const a = await submitted(wh.id, 'NEW_ONLY', [[p1, 5]]); const b = await submitted(wh.id, 'NEW_ONLY', [[p1, 9]]);
    const rs = await Promise.all([approve(a.id, T().acct), approve(b.id, T().acct2)]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409], JSON.stringify(rs.map((r) => [r.status, r.body.code])));
    assert.equal(rs.find((r) => r.status === 409).body.code, 'OPENING_EXISTS');
    assert.ok([5, 9].includes(await stockOf(wh.id, p1)));
    assert.equal((await obRows(a.id)).length + (await obRows(b.id)).length, 1);
  }
});

test('maker-checker: a non-admin cannot approve their own NEW_ONLY document (403 SELF_APPROVAL); rejection needs a reason and a rejected document can be resubmitted', async () => {
  const wh = await kit.warehouse();
  const d = await submitted(wh.id, 'NEW_ONLY', [[p1, 3]], T().acct);
  const self = await approve(d.id, T().acct); assert.equal(self.status, 403); assert.equal(self.body.code, 'SELF_APPROVAL');
  assert.equal((await kit.call('POST', `/api/inventory/opening-balances/${d.id}/reject`, T().acct2, { reason: '' })).body.code, 'REASON_REQUIRED');
  assert.equal((await kit.call('POST', `/api/inventory/opening-balances/${d.id}/reject`, T().acct2, { reason: 'count sheet unsigned' })).status, 201);
  assert.equal((await approve(d.id, T().acct2)).body.code, 'INVALID_STATE', 'a rejected document cannot be approved without resubmission');
  assert.equal((await submit(d.id, T().acct)).status, 201);
  assert.equal((await approve(d.id, T().acct2)).status, 201);
  assert.equal(await stockOf(wh.id, p1), 3);
});

test('an unsubmitted (DRAFT) document cannot be posted, and an invalid mode is refused at creation', async () => {
  const wh = await kit.warehouse();
  const c = await create(wh.id, 'ALIGN', [[p1, 1]]);
  const r = await approve(c.body.id, T().admin); assert.equal(r.status, 409); assert.equal(r.body.code, 'INVALID_STATE');
  const bad = await create(wh.id, 'OVERWRITE', [[p1, 1]]); assert.equal(bad.status, 400); assert.equal(bad.body.code, 'INVALID_MODE');
  assert.equal(await stockOf(wh.id, p1), 0);
});
