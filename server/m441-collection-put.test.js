/**
 * M4.4.1 (6): PUT /api/collections/:id contract (real API, scratch database).
 * A collection is a financial fact with NO verify/deposit lifecycle. The endpoint may change only the payment reference
 * (refNo) and the collection date; amount/method are immutable (409 COLLECTION_IMMUTABLE); the receipt number, customer,
 * invoice and PDC link can never be changed through it; and a request that claims a state change (status / depositReference,
 * as the old mobile Verify / Deposit buttons sent) must be refused instead of succeeding silently or overwriting the reference.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKit, num, balance, db } = require('./m441-helpers');

const kit = createKit('m441c');
const T = () => kit.tokens;
const money = (v) => Math.round(num(v) * 100) / 100;

test.before(() => kit.start({ admin: 'ADMIN', acct: 'ACCOUNTANT', wh: 'WAREHOUSE', sales: 'SALESMAN' }));
test.after(() => kit.stop());

const put = (id, body, token = T().acct) => kit.call('PUT', `/api/collections/${id}`, token, body);
const row = (id) => db.prisma.collection.findUnique({ where: { id } });
const snapshot = async (id) => { const r = await row(id); return { receiptNo: r.receiptNo, refNo: r.refNo, amount: money(r.amount), method: r.method, customerId: r.customerId, invoiceId: r.invoiceId, pdcId: r.pdcId, deletedAt: r.deletedAt, collectedAt: r.collectedAt.toISOString() }; };
const audits = (id) => db.prisma.auditLog.findMany({ where: { entity: 'Collection', entityId: id, action: 'COLLECTION_UPDATED' }, orderBy: { id: 'asc' } });
async function collection(extra = {}) {
  const c = await kit.customer(); const inv = await kit.invoice(c, 500);
  const r = await kit.call('POST', '/api/collections', T().acct, { customer_id: c.id, invoice_id: inv.id, method: 'CHEQUE', amount: 200, ref_no: `CHQ-${kit.uniq('N')}`, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { c, inv, id: r.body.id, receiptNo: r.body.receiptNo };
}

test('accepted fields: refNo (also as ref_no) and collectedAt change; the change is audited with before and after; the customer balance is unaffected', async () => {
  const { c, id, receiptNo } = await collection();
  const before = await snapshot(id); const netBefore = (await balance(kit, T().acct, c.id)).netBalance;
  const r1 = await put(id, { refNo: 'CHQ-CORRECTED' }); assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.refNo, 'CHQ-CORRECTED'); assert.equal(r1.body.receiptNo, receiptNo);
  const r2 = await put(id, { ref_no: 'CHQ-SNAKE' }); assert.equal(r2.status, 200); assert.equal((await row(id)).refNo, 'CHQ-SNAKE');
  const when = '2026-01-15T08:30:00.000Z';
  const r3 = await put(id, { collectedAt: when }); assert.equal(r3.status, 200); assert.equal((await row(id)).collectedAt.toISOString(), when);
  const after = await snapshot(id);
  assert.deepEqual({ ...after, refNo: before.refNo, collectedAt: before.collectedAt }, before, 'nothing but refNo and collectedAt changed');
  const log = await audits(id); assert.equal(log.length, 3);
  assert.deepEqual([log[0].diffJson.before.refNo, log[0].diffJson.after.refNo], [before.refNo, 'CHQ-CORRECTED']);
  assert.equal((await balance(kit, T().acct, c.id)).netBalance, netBefore);
});

test('amount and method are immutable: 409 COLLECTION_IMMUTABLE even when other valid fields are sent, and nothing is applied', async () => {
  const { id } = await collection(); const before = await snapshot(id);
  for (const body of [{ amount: 1 }, { amount: 200 }, { method: 'CASH' }, { amount: 5, method: 'CASH', refNo: 'SNEAKY' }, { refNo: 'SNEAKY', amount: 0 }]) {
    const r = await put(id, body); assert.equal(r.status, 409, JSON.stringify(body)); assert.equal(r.body.code, 'COLLECTION_IMMUTABLE');
  }
  assert.deepEqual(await snapshot(id), before);
  assert.equal((await audits(id)).length, 0);
});

test('identity fields cannot be overwritten: receiptNo, customer, invoice, PDC link, deletion and id in the body are ignored', async () => {
  const { id, receiptNo } = await collection(); const other = await kit.customer(); const otherInv = await kit.invoice(other, 10);
  const before = await snapshot(id);
  const r = await put(id, { refNo: 'ONLY-THIS', receiptNo: 'RC-HACKED', receipt_no: 'RC-HACKED', customerId: other.id, customer_id: other.id, invoiceId: otherInv.id, invoice_id: otherInv.id, pdcId: 'x', deletedAt: new Date().toISOString(), id: 'another-id', createdAt: '2000-01-01T00:00:00Z' });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.receiptNo, receiptNo);
  assert.deepEqual({ ...(await snapshot(id)), refNo: before.refNo }, before, 'only refNo changed');
  assert.equal((await row(id)).refNo, 'ONLY-THIS');
  assert.equal((await db.prisma.collection.count({ where: { receiptNo: 'RC-HACKED' } })), 0);
});

test('an empty or missing refNo never erases the stored reference', async () => {
  const { id } = await collection(); const before = (await row(id)).refNo; assert.ok(before);
  for (const body of [{}, { refNo: '' }, { ref_no: '' }, { refNo: null }, { notes: 'x' }]) { const r = await put(id, body); assert.equal(r.status, 200, JSON.stringify(body)); }
  assert.equal((await row(id)).refNo, before);
});

test('DEFECT GUARD (mobile Verify / Deposit): a status change or deposit reference is refused with 409 and must not overwrite the receipt reference or report success', async () => {
  const { id } = await collection(); const before = await snapshot(id);
  const attempts = [
    { status: 'VERIFIED' }, { status: 'DEPOSITED', depositReference: 'DEP-001' }, { status: 'Verified' }, { depositReference: 'DEP-002' }, { status: 'DEPOSITED', refNo: 'X' }
  ];
  const wrong = [];
  for (const body of attempts) {
    const r = await put(id, body);
    if (r.status !== 409 || r.body.code !== 'COLLECTION_STATE_NOT_SUPPORTED') wrong.push(`${JSON.stringify(body)} -> ${r.status} ${r.body?.code ?? ''}`);
  }
  const after = await snapshot(id);
  if (after.refNo !== before.refNo) wrong.push(`the receipt reference was overwritten: "${before.refNo}" -> "${after.refNo}"`);
  assert.deepEqual(wrong, [], 'every state-change attempt must answer 409 COLLECTION_STATE_NOT_SUPPORTED and leave the reference intact');
  assert.deepEqual(after, before, 'the cheque reference and all other fields are intact');
  assert.equal((await audits(id)).length, 0, 'refused requests leave no "update" audit entry');
});

test('invalid dates are a client error (400), not a server error, and change nothing', async () => {
  const { id } = await collection(); const before = await snapshot(id);
  for (const collectedAt of ['not-a-date', '2026-13-45', 'yesterday-ish']) {
    const r = await put(id, { collectedAt, refNo: 'SHOULD-NOT-APPLY' });
    assert.equal(r.status, 400, `${collectedAt}: got ${r.status} ${JSON.stringify(r.body)}`); assert.equal(r.body.code, 'INVALID_DATE');
  }
  assert.deepEqual(await snapshot(id), before);
});

test('access: unknown, reversed (deleted) collections are 404; salesmen and warehouse staff are 403; unauthenticated is 403', async () => {
  const { id } = await collection();
  assert.equal((await put('00000000-0000-0000-0000-000000000000', { refNo: 'x' })).status, 404);
  assert.equal((await put(id, { refNo: 'x' }, T().sales)).status, 403);
  assert.equal((await put(id, { refNo: 'x' }, T().wh)).status, 403);
  assert.equal((await kit.call('PUT', `/api/collections/${id}`, null, { refNo: 'x' })).status, 403);
  assert.equal((await put(id, { refNo: 'by-admin' }, T().admin)).status, 200);
  const rev = await kit.call('POST', `/api/receivables/collections/${id}/reverse`, T().acct, { reason: 'wrong customer' }); assert.equal(rev.status, 200, JSON.stringify(rev.body));
  assert.equal((await put(id, { refNo: 'after-reversal' })).status, 404, 'a reversed receipt cannot be edited');
});
