/**
 * M4.4.1 (2): warehouse transfers with partial, cumulative receipts and shortage resolution (real API, scratch database).
 * Contract: receivedQty is CUMULATIVE per line (it may only grow), over-receipt is 409 OVER_RECEIPT, an empty body receives
 * everything dispatched, repeating a request moves nothing, and every unit is accounted for:
 *   source + target + (shortage in transit | returned | written off) == the quantity the transfer started with.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const inv = require('./services/inventoryService');
const { createKit, whStock, ledgerRows, db } = require('./m441-helpers');

const kit = createKit('m441w');
let adminCtx; let src; let dst; let p1; let p2;
const T = () => kit.tokens;

test.before(async () => {
  await kit.start({ admin: 'ADMIN', acct: 'ACCOUNTANT', wh: 'WAREHOUSE', sales: 'SALESMAN' });
  adminCtx = { userId: kit.creds.admin.id, role: 'ADMIN' };
  src = await kit.warehouse(); dst = await kit.warehouse(); p1 = await kit.product(); p2 = await kit.product();
  for (const p of [p1, p2]) await inv.postGrn({ warehouseId: src.id, items: [{ productId: p.id, quantity: 1000 }] }, adminCtx);
});
test.after(() => kit.stop());

const sum = async (productId) => (await whStock(src.id, productId)) + (await whStock(dst.id, productId));
const post = (path, token, body = {}) => kit.call('POST', `/api/inventory/warehouse-transfers/${path}`, token, body);
const receive = (id, items, token = T().acct) => post(`${id}/receive`, token, items === undefined ? {} : { items });
const wtLedger = (id, movementType) => ledgerRows({ referenceType: 'STOCK_TRANSFER', referenceId: id, ...(movementType ? { movementType } : {}) });

/** create (accountant) -> approve (admin, a different user) -> dispatch; returns the dispatched transfer (10 x p1, 6 x p2). */
async function dispatched(q1 = 10, q2 = 6) {
  const c = await post('', T().acct, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: p1.id, quantity: q1 }, { productId: p2.id, quantity: q2 }] });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal((await post(`${c.body.id}/approve`, T().admin)).status, 201);
  const d = await post(`${c.body.id}/dispatch`, T().acct); assert.equal(d.status, 201, JSON.stringify(d.body));
  const items = Object.fromEntries(d.body.items.map((i) => [i.productId, i]));
  return { id: c.body.id, number: c.body.transferNumber, i1: items[p1.id], i2: items[p2.id], q1, q2 };
}
const reload = (id) => db.prisma.stockTransfer.findUnique({ where: { id }, include: { items: true } });

test('dispatch moves stock out of the source into transit; nothing reaches the target until it is received', async () => {
  const s1 = await sum(p1.id); const src1 = await whStock(src.id, p1.id);
  const t = await dispatched();
  assert.equal(t.i1.dispatchedQty, 10); assert.equal(t.i2.dispatchedQty, 6);
  assert.equal(await whStock(src.id, p1.id), src1 - 10); assert.equal(await whStock(dst.id, p1.id), 0);
  assert.equal(await sum(p1.id), s1 - 10, 'the 10 units are in transit, not lost');
  assert.equal((await reload(t.id)).status, 'IN_TRANSIT');
});

test('partial receipt: only the received units reach the target; status PARTIALLY_RECEIVED; the shortage is reported per line', async () => {
  const t = await dispatched();
  const r = await receive(t.id, [{ itemId: t.i1.id, receivedQty: 4 }, { itemId: t.i2.id, receivedQty: 6 }]);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.status, 'PARTIALLY_RECEIVED');
  assert.deepEqual(r.body.discrepancies.map((d) => [d.productId, d.dispatched, d.received, d.shortage]), [[p1.id, 10, 4, 6]]);
  assert.equal(await whStock(dst.id, p2.id), 6); // p2 line complete; p1 line short
  const saved = await reload(t.id);
  assert.deepEqual(saved.items.map((i) => [i.productId, i.receivedQty]).sort(), [[p1.id, 4], [p2.id, 6]].sort());
  const rows = await wtLedger(t.id, 'WH_TRANSFER_RECEIPT');
  assert.deepEqual(rows.map((x) => x.quantity).sort(), [4, 6]);
});

test('cumulative receipts: receivedQty is the running total; each call posts only the difference; the last one completes the transfer', async () => {
  const t = await dispatched();
  const dst1 = await whStock(dst.id, p1.id);
  assert.equal((await receive(t.id, [{ itemId: t.i1.id, receivedQty: 4 }])).body.status, 'PARTIALLY_RECEIVED');
  assert.equal(await whStock(dst.id, p1.id), dst1 + 4);
  assert.equal((await receive(t.id, [{ itemId: t.i1.id, receivedQty: 7 }])).body.status, 'PARTIALLY_RECEIVED');
  assert.equal(await whStock(dst.id, p1.id), dst1 + 7, 'delta 3 was posted, not another 7');
  assert.equal((await receive(t.id, [{ itemId: t.i1.id, receivedQty: 10 }])).body.status, 'PARTIALLY_RECEIVED', 'p2 line is still outstanding');
  const done = await receive(t.id, [{ itemId: t.i2.id, receivedQty: 6 }]);
  assert.equal(done.body.status, 'RECEIVED'); assert.deepEqual(done.body.discrepancies, []);
  const p1Rows = (await wtLedger(t.id, 'WH_TRANSFER_RECEIPT')).filter((x) => x.productId === p1.id);
  assert.deepEqual(p1Rows.map((x) => x.quantity), [4, 3, 3]);
  assert.equal(await whStock(dst.id, p1.id), dst1 + 10);
  assert.equal(await whStock(dst.id, p2.id) >= 6, true);
  // a completed transfer accepts no further receipt
  const late = await receive(t.id, [{ itemId: t.i1.id, receivedQty: 10 }]);
  assert.equal(late.status, 409); assert.equal(late.body.code, 'INVALID_STATE');
});

test('replayed and duplicated requests move nothing: the same cumulative request 5 times posts the delta once', async () => {
  const t = await dispatched();
  const first = await whStock(dst.id, p1.id);
  const results = [];
  for (let i = 0; i < 5; i++) results.push(await receive(t.id, [{ itemId: t.i1.id, receivedQty: 3 }]));
  assert.ok(results.every((r) => r.status === 201 && r.body.status === 'PARTIALLY_RECEIVED'), JSON.stringify(results.map((r) => r.status)));
  assert.equal(await whStock(dst.id, p1.id), first + 3);
  assert.equal((await wtLedger(t.id, 'WH_TRANSFER_RECEIPT')).length, 1);
  // empty body = receive everything that was dispatched, but only what is still missing
  const all = await receive(t.id);
  assert.equal(all.status, 201); assert.equal(all.body.status, 'RECEIVED');
  assert.equal(await whStock(dst.id, p1.id), first + 10);
  assert.deepEqual((await wtLedger(t.id, 'WH_TRANSFER_RECEIPT')).filter((x) => x.productId === p1.id).map((x) => x.quantity), [3, 7]);
  assert.equal((await receive(t.id)).status, 409);
});

test('concurrent identical receipts (8 at once) post the stock exactly once', async () => {
  const t = await dispatched();
  const first = await whStock(dst.id, p1.id);
  const rs = await Promise.all(Array.from({ length: 8 }, () => receive(t.id, [{ itemId: t.i1.id, receivedQty: 5 }])));
  assert.ok(rs.every((r) => r.status === 201), JSON.stringify(rs.map((r) => [r.status, r.body.code])));
  assert.equal(await whStock(dst.id, p1.id), first + 5);
  assert.equal((await wtLedger(t.id, 'WH_TRANSFER_RECEIPT')).length, 1);
  assert.equal((await reload(t.id)).items.find((i) => i.productId === p1.id).receivedQty, 5);
});

test('over-receipt is refused with 409 OVER_RECEIPT and is atomic (a valid line in the same request is not posted either); decreases and bad quantities are refused', async () => {
  const t = await dispatched();
  const before = await whStock(dst.id, p2.id);
  const over = await receive(t.id, [{ itemId: t.i2.id, receivedQty: 6 }, { itemId: t.i1.id, receivedQty: 11 }]);
  assert.equal(over.status, 409, JSON.stringify(over.body)); assert.equal(over.body.code, 'OVER_RECEIPT'); assert.equal(over.body.details.itemId, t.i1.id);
  assert.equal(await whStock(dst.id, p2.id), before, 'nothing was posted for the valid line');
  assert.equal((await wtLedger(t.id, 'WH_TRANSFER_RECEIPT')).length, 0);
  assert.equal((await reload(t.id)).status, 'IN_TRANSIT', 'status untouched by a refused request');

  await receive(t.id, [{ itemId: t.i1.id, receivedQty: 8 }]);
  const down = await receive(t.id, [{ itemId: t.i1.id, receivedQty: 5 }]);
  assert.equal(down.status, 409); assert.equal(down.body.code, 'INVALID_QUANTITY');
  for (const bad of [-1, 2.5, 'x']) {
    const r = await receive(t.id, [{ itemId: t.i1.id, receivedQty: bad }]);
    assert.equal(r.status, 400, `receivedQty ${bad}`); assert.equal(r.body.code, 'INVALID_QUANTITY');
  }
  assert.equal((await reload(t.id)).items.find((i) => i.productId === p1.id).receivedQty, 8);
});

test('receipt is refused before dispatch, after cancellation and for roles without stock:adjust', async () => {
  const c = await post('', T().acct, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: p1.id, quantity: 2 }] });
  assert.equal((await receive(c.body.id)).body.code, 'INVALID_STATE', 'PENDING');
  await post(`${c.body.id}/approve`, T().admin);
  assert.equal((await receive(c.body.id)).body.code, 'INVALID_STATE', 'APPROVED, not dispatched');
  assert.equal((await post(`${c.body.id}/cancel`, T().acct, { reason: 'changed my mind' })).status, 201);
  assert.equal((await receive(c.body.id)).body.code, 'INVALID_STATE', 'CANCELLED');
  const t = await dispatched();
  assert.equal((await receive(t.id, [{ itemId: t.i1.id, receivedQty: 1 }], T().sales)).status, 403);
  assert.equal((await kit.call('POST', `/api/inventory/warehouse-transfers/${t.id}/receive`, null, {})).status, 403, 'unauthenticated POST is refused by the CSRF guard');
  assert.equal((await reload(t.id)).status, 'IN_TRANSIT');
});

test('DEFECT GUARD: a receipt that names no line of this transfer must be rejected, not silently turn IN_TRANSIT into PARTIALLY_RECEIVED', async () => {
  const t = await dispatched();
  const r = await receive(t.id, [{ itemId: 'not-a-line-of-this-transfer', receivedQty: 1 }]);
  assert.equal(r.status, 400, `expected 400 UNKNOWN_ITEM, got ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  assert.equal(r.body.code, 'UNKNOWN_ITEM');
  const saved = await reload(t.id);
  assert.equal(saved.status, 'IN_TRANSIT'); assert.equal(saved.receivedById, null);
  assert.equal((await wtLedger(t.id, 'WH_TRANSFER_RECEIPT')).length, 0);
});

test('shortage resolution RETURN_TO_SOURCE: missing units go back to the source, status CLOSED_WITH_VARIANCE, replays refused, every unit accounted for', async () => {
  const startTotal = await sum(p1.id);
  const srcBefore = await whStock(src.id, p1.id); const dstBefore = await whStock(dst.id, p1.id);
  const t = await dispatched();
  await receive(t.id, [{ itemId: t.i1.id, receivedQty: 4 }, { itemId: t.i2.id, receivedQty: 6 }]);
  assert.equal(await sum(p1.id), startTotal - 6, 'the 6 missing units are still in transit');

  const resolve = (body, token = T().acct) => post(`${t.id}/resolve`, token, body);
  assert.equal((await resolve({ action: 'RETURN_TO_SOURCE', reason: 'found at the dock' }, T().wh)).status, 403, 'warehouse role cannot resolve');
  assert.equal((await resolve({ action: 'RETURN_TO_SOURCE', reason: 'x' }, T().sales)).status, 403);
  assert.equal((await resolve({ action: 'SHRINK', reason: 'x' })).body.code, 'INVALID_ACTION');
  assert.equal((await resolve({ action: 'RETURN_TO_SOURCE', reason: '  ' })).body.code, 'REASON_REQUIRED');
  assert.equal((await reload(t.id)).status, 'PARTIALLY_RECEIVED', 'refused calls changed nothing');

  const ok = await resolve({ action: 'RETURN_TO_SOURCE', reason: 'damaged pallet returned to the depot' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.status, 'CLOSED_WITH_VARIANCE');
  assert.equal(await whStock(src.id, p1.id), srcBefore - 4, 'source regained the 6 undelivered units (10 dispatched, 4 delivered)');
  assert.equal(await whStock(dst.id, p1.id), dstBefore + 4);
  assert.equal(await sum(p1.id), startTotal, 'conservation: nothing created or destroyed');
  assert.equal((await wtLedger(t.id, 'WH_TRANSFER_SHORTAGE_RETURN')).length, 1);

  for (let i = 0; i < 3; i++) { const again = await resolve({ action: 'RETURN_TO_SOURCE', reason: 'again' }); assert.equal(again.status, 409); assert.equal(again.body.code, 'INVALID_STATE'); }
  assert.equal(await sum(p1.id), startTotal);
  assert.equal((await receive(t.id)).status, 409, 'a closed transfer cannot be received');
});

test('shortage resolution WRITE_OFF: the units leave the books (ledger entry, no stock anywhere); only one resolution can ever happen (concurrent calls)', async () => {
  const startTotal = await sum(p1.id);
  const t = await dispatched();
  await receive(t.id, [{ itemId: t.i1.id, receivedQty: 7 }, { itemId: t.i2.id, receivedQty: 6 }]);
  const rs = await Promise.all([
    post(`${t.id}/resolve`, T().acct, { action: 'WRITE_OFF', reason: 'lost in transit' }),
    post(`${t.id}/resolve`, T().admin, { action: 'RETURN_TO_SOURCE', reason: 'racing resolution' }),
    post(`${t.id}/resolve`, T().acct, { action: 'WRITE_OFF', reason: 'lost in transit, duplicate' })
  ]);
  assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => [r.status, r.body.code])));
  const saved = await reload(t.id); assert.equal(saved.status, 'CLOSED_WITH_VARIANCE');
  const wroteOff = (await wtLedger(t.id, 'WH_TRANSFER_WRITE_OFF')).length; const returned = (await wtLedger(t.id, 'WH_TRANSFER_SHORTAGE_RETURN')).length;
  assert.equal(wroteOff + returned, 1, 'exactly one resolution movement exists');
  assert.equal(await sum(p1.id), wroteOff ? startTotal - 3 : startTotal, 'write-off removes the 3 missing units from the books; return restores them');
});

test('resolve is only possible while PARTIALLY_RECEIVED (not IN_TRANSIT, RECEIVED)', async () => {
  const t = await dispatched();
  assert.equal((await post(`${t.id}/resolve`, T().acct, { action: 'WRITE_OFF', reason: 'too early' })).body.code, 'INVALID_STATE');
  await receive(t.id);
  assert.equal((await post(`${t.id}/resolve`, T().acct, { action: 'WRITE_OFF', reason: 'nothing missing' })).body.code, 'INVALID_STATE');
});
