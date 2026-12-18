/**
 * M4.4.4 server contract for the web warehouse-transfer screens (real API, scratch database).
 *   T1  GET /api/inventory/warehouse-transfers and GET .../:id carry items.product {id,name,itemCode} and source/target warehouse {id,name}
 *   T2  every item carries a server-computed outstandingQty (dispatched - received while IN_TRANSIT / PARTIALLY_RECEIVED, otherwise 0)
 * plus characterisation of the unchanged behaviour the UI relies on: cumulative receipt, zero receipt then resolution, batch-split
 * lines, the legacy PUT /api/warehouse/transfer/:id/status endpoint, permissions and audit records.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const inv = require('./services/inventoryService');
const { createKit, whStock, ledgerRows, db } = require('./m441-helpers');

const kit = createKit('m444');
const T = () => kit.tokens;
let adminCtx; let p1; let p2;

test.before(async () => {
  await kit.start({ admin: 'ADMIN', acct: 'ACCOUNTANT', sup: 'SUPERVISOR', aud: 'AUDITOR', whs: 'WAREHOUSE', sales: 'SALESMAN' });
  adminCtx = { userId: kit.creds.admin.id, role: 'ADMIN' };
  p1 = await kit.product({ name: 'M444 Water' }); p2 = await kit.product({ name: 'M444 Juice' });
});
test.after(() => kit.stop());

const call = (method, path, tok, body) => kit.call(method, `/api/inventory/warehouse-transfers${path}`, tok, body);
const detail = async (id, tok = T().acct) => (await call('GET', `/${id}`, tok)).body;
const fromList = async (id, tok = T().acct) => (await call('GET', '', tok)).body.find((t) => t.id === id);
const receive = (id, items, tok = T().acct) => call('POST', `/${id}/receive`, tok, items === undefined ? {} : { items });
const outstanding = (t) => Object.fromEntries(t.items.map((i) => [i.id, i.outstandingQty]));

async function dispatched(lines = [[p1, 10], [p2, 6]]) {
  const src = await kit.warehouse(); const dst = await kit.warehouse();
  for (const [p] of lines) await inv.postGrn({ warehouseId: src.id, items: [{ productId: p.id, quantity: 500 }] }, adminCtx);
  const c = await call('POST', '', T().acct, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: lines.map(([p, q]) => ({ productId: p.id, quantity: q })) });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal((await call('POST', `/${c.body.id}/approve`, T().admin)).status, 201);
  const d = await call('POST', `/${c.body.id}/dispatch`, T().acct); assert.equal(d.status, 201, JSON.stringify(d.body));
  return { id: c.body.id, src, dst, items: d.body.items };
}
const auditActions = async (id) => (await db.prisma.auditLog.findMany({ where: { entity: 'StockTransfer', entityId: id }, orderBy: { id: 'asc' } })).map((a) => a.action);

test('T1: list and detail carry product details and source/target warehouse names on every item row', async () => {
  const t = await dispatched();
  for (const v of [await detail(t.id), await fromList(t.id)]) {
    assert.ok(v, 'found');
    assert.deepEqual([v.sourceWarehouse.id, v.sourceWarehouse.name, v.targetWarehouse.id, v.targetWarehouse.name], [t.src.id, t.src.name, t.dst.id, t.dst.name]);
    assert.equal(v.items.length, 2);
    for (const i of v.items) {
      assert.deepEqual(Object.keys(i.product).sort(), ['id', 'itemCode', 'name']); assert.equal(i.product.id, i.productId);
      assert.ok(['M444 Water', 'M444 Juice'].includes(i.product.name));
    }
  }
  assert.equal(await call('GET', '/00000000-0000-0000-0000-000000000000', T().acct).then((r) => r.status), 404);
  const nf = await call('GET', '/00000000-0000-0000-0000-000000000000', T().acct); assert.equal(nf.body.code, 'NOT_FOUND');
});

test('T1: read access follows the existing list guard (office roles and auditor read; salesman and unauthenticated do not); no other route changed', async () => {
  const t = await dispatched([[p1, 3]]);
  for (const tok of [T().admin, T().acct, T().sup, T().whs, T().aud]) { assert.equal((await call('GET', `/${t.id}`, tok)).status, 200); assert.equal((await call('GET', '', tok)).status, 200); }
  assert.equal((await call('GET', `/${t.id}`, T().sales)).status, 403); assert.equal((await call('GET', '', T().sales)).status, 403);
  assert.ok([401, 403].includes((await call('GET', `/${t.id}`, null)).status));
});

test('T2: outstandingQty is server-computed per item through the whole lifecycle (0 before dispatch and once closed)', async () => {
  const src = await kit.warehouse(); const dst = await kit.warehouse();
  await inv.postGrn({ warehouseId: src.id, items: [{ productId: p1.id, quantity: 100 }] }, adminCtx);
  const c = await call('POST', '', T().acct, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: p1.id, quantity: 10 }] });
  assert.deepEqual((await detail(c.body.id)).items.map((i) => i.outstandingQty), [0], 'PENDING: nothing dispatched');
  await call('POST', `/${c.body.id}/approve`, T().admin);
  assert.deepEqual((await detail(c.body.id)).items.map((i) => i.outstandingQty), [0], 'APPROVED');
  const d = await call('POST', `/${c.body.id}/dispatch`, T().acct); const item = d.body.items[0];
  assert.deepEqual((await detail(c.body.id)).items.map((i) => i.outstandingQty), [10], 'IN_TRANSIT: everything outstanding');
  const r = await receive(c.body.id, [{ itemId: item.id, receivedQty: 4 }]);
  let v = await detail(c.body.id); assert.equal(v.status, 'PARTIALLY_RECEIVED'); assert.deepEqual(v.items.map((i) => i.outstandingQty), [6]);
  assert.equal(r.body.discrepancies[0].shortage, v.items[0].outstandingQty, 'matches the shortage the receive response reports');
  assert.deepEqual((await fromList(c.body.id)).items.map((i) => i.outstandingQty), [6], 'list and detail agree');
  await receive(c.body.id, [{ itemId: item.id, receivedQty: 10 }]);
  v = await detail(c.body.id); assert.equal(v.status, 'RECEIVED'); assert.deepEqual(v.items.map((i) => i.outstandingQty), [0]);
  // closed with variance: nothing is outstanding any more
  const t2 = await dispatched([[p1, 5]]); await receive(t2.id, [{ itemId: t2.items[0].id, receivedQty: 2 }]);
  assert.deepEqual((await detail(t2.id)).items.map((i) => i.outstandingQty), [3]);
  assert.equal((await call('POST', `/${t2.id}/resolve`, T().acct, { action: 'WRITE_OFF', reason: 'lost in transit' })).status, 201);
  v = await detail(t2.id); assert.equal(v.status, 'CLOSED_WITH_VARIANCE'); assert.deepEqual(v.items.map((i) => i.outstandingQty), [0]);
  const rej = await call('POST', '', T().acct, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: p1.id, quantity: 1 }] });
  await call('POST', `/${rej.body.id}/cancel`, T().acct, { reason: 'not needed any more' });
  assert.deepEqual((await detail(rej.body.id)).items.map((i) => i.outstandingQty), [0], 'CANCELLED');
});

test('batch-split lines stay separate rows, each with its own batch and outstanding quantity', async () => {
  const src = await kit.warehouse(); const dst = await kit.warehouse(); const exp = (d) => new Date(Date.now() + d * 86400000).toISOString();
  await inv.postGrn({ warehouseId: src.id, items: [{ productId: p1.id, quantity: 6, batchNumber: 'B-EARLY', expiryDate: exp(30) }, { productId: p1.id, quantity: 20, batchNumber: 'B-LATE', expiryDate: exp(90) }] }, adminCtx);
  const c = await call('POST', '', T().acct, { sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: [{ productId: p1.id, quantity: 10 }] });
  assert.equal((await detail(c.body.id)).items.length, 1, 'one line when created');
  await call('POST', `/${c.body.id}/approve`, T().admin); await call('POST', `/${c.body.id}/dispatch`, T().acct);
  const v = await detail(c.body.id);
  assert.equal(v.items.length, 2, 'dispatch split the line by batch (earliest expiry first)');
  assert.deepEqual(v.items.map((i) => [i.batchNumber, i.dispatchedQty, i.outstandingQty]).sort(), [['B-EARLY', 6, 6], ['B-LATE', 4, 4]]);
  assert.ok(v.items.every((i) => i.product.id === p1.id));
  const early = v.items.find((i) => i.batchNumber === 'B-EARLY'); const late = v.items.find((i) => i.batchNumber === 'B-LATE');
  await receive(c.body.id, [{ itemId: early.id, receivedQty: 6 }, { itemId: late.id, receivedQty: 1 }]);
  const w = await detail(c.body.id); assert.equal(w.status, 'PARTIALLY_RECEIVED');
  assert.deepEqual(w.items.map((i) => [i.batchNumber, i.receivedQty, i.outstandingQty]).sort(), [['B-EARLY', 6, 0], ['B-LATE', 1, 3]]);
});

test('zero receipt: receiving 0 on every line reaches PARTIALLY_RECEIVED with no stock or receipt ledger rows; resolution then returns everything to the source; audit records every step', async () => {
  const t = await dispatched(); const srcBefore = [await whStock(t.src.id, p1.id), await whStock(t.src.id, p2.id)];
  const r = await receive(t.id, t.items.map((i) => ({ itemId: i.id, receivedQty: 0 })));
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.status, 'PARTIALLY_RECEIVED');
  assert.deepEqual(r.body.discrepancies.map((d) => d.shortage).sort((a, b) => b - a), [10, 6]);
  assert.equal(await whStock(t.dst.id, p1.id), 0); assert.equal((await ledgerRows({ referenceId: t.id, movementType: 'WH_TRANSFER_RECEIPT' })).length, 0);
  assert.deepEqual((await detail(t.id)).items.map((i) => i.outstandingQty).sort((a, b) => b - a), [10, 6]);
  const res = await call('POST', `/${t.id}/resolve`, T().acct, { action: 'RETURN_TO_SOURCE', reason: 'nothing arrived, goods located at the depot' });
  assert.equal(res.status, 201, JSON.stringify(res.body)); assert.equal(res.body.status, 'CLOSED_WITH_VARIANCE');
  assert.deepEqual([await whStock(t.src.id, p1.id), await whStock(t.src.id, p2.id)], [srcBefore[0] + 10, srcBefore[1] + 6], 'everything is back at the source');
  assert.equal(await whStock(t.dst.id, p1.id), 0);
  assert.equal((await ledgerRows({ referenceId: t.id, movementType: 'WH_TRANSFER_SHORTAGE_RETURN' })).length, 2);
  assert.deepEqual(await auditActions(t.id), ['WH_TRANSFER_CREATED', 'WH_TRANSFER_APPROVED', 'WH_TRANSFER_DISPATCHED', 'WH_TRANSFER_PARTIALLY_RECEIVED', 'WH_TRANSFER_RESOLVED']);
});

test('audit records: each receive call writes one row (also a no-op replay) with the shortages; the final receipt writes WH_TRANSFER_RECEIVED; resolution details are recorded', async () => {
  const t = await dispatched([[p1, 8]]); const id = t.items[0].id;
  await receive(t.id, [{ itemId: id, receivedQty: 3 }]); await receive(t.id, [{ itemId: id, receivedQty: 3 }]); await receive(t.id, [{ itemId: id, receivedQty: 8 }]);
  assert.deepEqual((await auditActions(t.id)).slice(3), ['WH_TRANSFER_PARTIALLY_RECEIVED', 'WH_TRANSFER_PARTIALLY_RECEIVED', 'WH_TRANSFER_RECEIVED']);
  const rows = await db.prisma.auditLog.findMany({ where: { entity: 'StockTransfer', entityId: t.id, action: 'WH_TRANSFER_PARTIALLY_RECEIVED' }, orderBy: { id: 'asc' } });
  assert.equal(rows[0].diffJson.shortages[0].shortage, 5); assert.equal(rows[0].userId, kit.creds.acct.id);
  const t2 = await dispatched([[p1, 4]]); await receive(t2.id, [{ itemId: t2.items[0].id, receivedQty: 1 }]);
  await call('POST', `/${t2.id}/resolve`, T().admin, { action: 'WRITE_OFF', reason: 'damaged beyond use' });
  const a = await db.prisma.auditLog.findFirst({ where: { entity: 'StockTransfer', entityId: t2.id, action: 'WH_TRANSFER_RESOLVED' } });
  assert.deepEqual([a.diffJson.action, a.diffJson.reason, a.userId], ['WRITE_OFF', 'damaged beyond use', kit.creds.admin.id]);
  const saved = await db.prisma.stockTransfer.findUnique({ where: { id: t2.id } });
  assert.equal(saved.resolution, 'WRITE_OFF: damaged beyond use'); assert.equal(saved.resolvedById, kit.creds.admin.id);
});

test('legacy endpoint PUT /api/warehouse/transfer/:id/status keeps working: RECEIVED with items is a (cumulative) receipt; permissions unchanged', async () => {
  const t = await dispatched([[p1, 10]]); const id = t.items[0].id;
  const put = (status, body, tok = T().acct) => kit.call('PUT', `/api/warehouse/transfer/${t.id}/status`, tok, { status, ...body });
  const a = await put('RECEIVED', { items: [{ itemId: id, receivedQty: 4 }] }); assert.equal(a.status, 200, JSON.stringify(a.body)); assert.equal(a.body.status, 'PARTIALLY_RECEIVED');
  const b = await put('RECEIVED', { items: [{ itemId: id, receivedQty: 10 }] }); assert.equal(b.body.status, 'RECEIVED');
  assert.equal(await whStock(t.dst.id, p1.id), 10); assert.deepEqual((await ledgerRows({ referenceId: t.id, movementType: 'WH_TRANSFER_RECEIPT' })).map((r) => r.quantity), [4, 6]);
  const over = await put('RECEIVED', { items: [{ itemId: id, receivedQty: 11 }] }); assert.equal(over.status, 409);
  assert.equal((await put('RECEIVED', {}, T().sales)).status, 403); assert.equal((await put('NONSENSE', {})).body.code, 'INVALID_STATUS');
});

test('permissions are unchanged: receive for ADMIN/ACCOUNTANT/WAREHOUSE (any transfer), resolve ADMIN/ACCOUNTANT only, SUPERVISOR/AUDITOR/SALESMAN refused', async () => {
  const t = await dispatched([[p1, 6]]); const id = t.items[0].id;
  for (const tok of [T().sup, T().aud, T().sales]) assert.equal((await receive(t.id, [{ itemId: id, receivedQty: 1 }], tok)).status, 403);
  assert.equal((await receive(t.id, [{ itemId: id, receivedQty: 1 }], T().whs)).status, 201, 'warehouse staff may receive');
  for (const tok of [T().whs, T().sup, T().aud, T().sales]) assert.equal((await call('POST', `/${t.id}/resolve`, tok, { action: 'WRITE_OFF', reason: 'no permission' })).status, 403);
  assert.equal((await call('POST', `/${t.id}/resolve`, T().acct, { action: 'WRITE_OFF', reason: 'permitted' })).status, 201);
});

test('receive semantics are unchanged: over-receipt 409, decrease 409, unknown line 400, replays and 6 concurrent identical receipts post once', async () => {
  const t = await dispatched([[p1, 10]]); const id = t.items[0].id;
  assert.equal((await receive(t.id, [{ itemId: id, receivedQty: 11 }])).body.code, 'OVER_RECEIPT');
  assert.equal((await receive(t.id, [{ itemId: 'nope', receivedQty: 1 }])).body.code, 'UNKNOWN_ITEM');
  const rs = await Promise.all(Array.from({ length: 6 }, () => receive(t.id, [{ itemId: id, receivedQty: 5 }])));
  assert.ok(rs.every((r) => r.status === 201)); assert.equal(await whStock(t.dst.id, p1.id), 5);
  assert.equal((await ledgerRows({ referenceId: t.id, movementType: 'WH_TRANSFER_RECEIPT' })).length, 1);
  assert.equal((await receive(t.id, [{ itemId: id, receivedQty: 2 }])).body.code, 'INVALID_QUANTITY');
});
