/**
 * M4.4.1 (4): post-dated cheque (PDC) lifecycle over HTTP (real API, scratch database).
 * Capture is allowed to the salesman (D3: mobile may capture); deposit / realize / bounce / cancel are back-office only.
 * Contract: PENDING -> DEPOSITED -> REALIZED; bounce from PENDING | DEPOSITED | REALIZED; cancel only from PENDING.
 * A cheque in hand has NO balance effect; the receipt is posted exactly once, at realization.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKit, num, balance, db } = require('./m441-helpers');

const kit = createKit('m441p');
const T = () => kit.tokens;
let territory; let salesUser;
const money = (v) => Math.round(num(v) * 100) / 100;
let chq = 0;

test.before(async () => {
  await kit.start({ admin: 'ADMIN', acct: 'ACCOUNTANT', wh: 'WAREHOUSE', sales: 'SALESMAN', sales2: 'SALESMAN' });
  territory = await db.prisma.territory.create({ data: { name: kit.uniq('TERR') } });
  await db.prisma.user.update({ where: { id: kit.creds.sales.id }, data: { territoryId: territory.id } });
  salesUser = kit.creds.sales;
});
test.after(() => kit.stop());

const customer = (extra = {}) => kit.customer({ territoryId: territory.id, ...extra });
const body = (c, amount, extra = {}) => ({ customer_id: c.id, cheque_no: `CHQ${Date.now()}${++chq}`, bank_name: 'Test Bank', amount, due_date: new Date().toISOString(), ...extra }); // due today by default so it can be deposited; future-dated cheques are used where the rule is tested
const capture = (b, token = T().acct) => kit.call('POST', '/api/pdcs', token, b);
const act = (id, name, token = T().acct, payload = {}) => kit.call('POST', `/api/pdcs/${id}/${name}`, token, payload);
const pdcRow = (id) => db.prisma.pDC.findUnique({ where: { id } });
const pdcCollections = (id) => db.prisma.collection.findMany({ where: { pdcId: id, deletedAt: null } });
const net = async (c) => money((await balance(kit, T().acct, c.id)).netBalance);

async function inState(state, c, amount = 100, extra = {}) {
  const r = await capture(body(c, amount, extra)); assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.id;
  if (['DEPOSITED', 'REALIZED'].includes(state)) assert.equal((await act(id, 'deposit')).status, 200);
  if (state === 'REALIZED') assert.equal((await act(id, 'realize')).status, 200);
  if (state === 'BOUNCED') assert.equal((await act(id, 'bounce', T().acct, { reason: 'fixture' })).status, 200);
  if (state === 'CANCELLED') assert.equal((await act(id, 'cancel')).status, 200);
  return id;
}

test('capture by the salesman (D3): 201, PENDING, receipt number, plan stored; a cheque in hand does not change the balance and creates no collection', async () => {
  const c = await customer(); const inv = await kit.invoice(c, 300);
  const before = await balance(kit, T().acct, c.id);
  const r = await capture(body(c, 120, { allocations: [{ invoice_id: inv.id, amount: 100 }] }), T().sales);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.status, 'PENDING'); assert.match(r.body.receiptNo, /^RC-/); assert.equal(r.body.receivedById, salesUser.id);
  assert.deepEqual(r.body.allocationPlan, [{ invoiceId: inv.id, amount: 100 }]);
  const after = await balance(kit, T().acct, c.id);
  assert.equal(after.netBalance, before.netBalance); assert.equal(money(after.pdcInHand), 120, 'reported separately, never netted');
  assert.equal((await pdcCollections(r.body.id)).length, 0);
  assert.equal((await db.prisma.collection.count({ where: { customerId: c.id } })), 0);
});

test('capture validation: required fields, plan larger than the cheque, foreign invoice, duplicate cheque, other territory, unauthenticated', async () => {
  const c = await customer(); const other = await customer(); const foreign = await kit.invoice(other, 50); const mine = await kit.invoice(c, 50);
  const base = body(c, 100);
  for (const bad of [{ ...base, cheque_no: '' }, { ...base, bank_name: '' }, { ...base, amount: 0 }, { ...base, amount: -5 }, { ...base, due_date: 'not a date' }, { ...base, customer_id: undefined }]) {
    const r = await capture(bad); assert.equal(r.status, 400, JSON.stringify(bad)); assert.equal(r.body.code, 'INVALID_PDC', JSON.stringify(bad));
  }
  assert.equal((await capture({ ...base, allocations: [{ invoice_id: mine.id, amount: 100.01 }] })).body.code, 'ALLOCATION_EXCEEDS_RECEIPT');
  assert.equal((await capture({ ...base, allocations: [{ invoice_id: mine.id, amount: 0 }] })).body.code, 'INVALID_ALLOCATION');
  const f = await capture({ ...base, allocations: [{ invoice_id: foreign.id, amount: 10 }] }); assert.equal(f.status, 404); assert.equal(f.body.code, 'INVOICE_NOT_FOUND');
  assert.equal((await capture({ ...base, customer_id: '00000000-0000-0000-0000-000000000000' })).status, 404);
  assert.equal((await db.prisma.pDC.count({ where: { customerId: c.id } })), 0, 'refused captures stored nothing');

  const ok = await capture(base); assert.equal(ok.status, 201);
  const dup = await capture({ ...base, amount: 100 }); assert.equal(dup.status, 409); assert.equal(dup.body.code, 'DUPLICATE_CHEQUE');
  assert.equal((await capture({ ...body(other, 10) }, T().sales2)).status, 404, 'a salesman without the customer\'s territory cannot capture');
  assert.equal((await kit.call('POST', '/api/pdcs', null, base)).status, 403);
});

test('capture is idempotent per clientRequestId: the same offline request twice returns one PDC and uses one receipt number', async () => {
  const c = await customer(); const b = { ...body(c, 80), clientRequestId: kit.uniq('REQ') };
  const first = await capture(b, T().sales); const second = await capture(b, T().sales);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(second.body.id, first.body.id); assert.equal(second.body.receiptNo, first.body.receiptNo);
  assert.equal(await db.prisma.pDC.count({ where: { customerId: c.id } }), 1);
});

test('deposit before the due date is refused (409 PDC_NOT_DUE) and changes nothing; once due it succeeds', async () => {
  const c = await customer();
  const future = new Date(Date.now() + 10 * 86400000).toISOString();
  const r = await capture(body(c, 60, { due_date: future })); assert.equal(r.status, 201, 'capturing a future-dated cheque is allowed');
  const early = await act(r.body.id, 'deposit'); assert.equal(early.status, 409); assert.equal(early.body.code, 'PDC_NOT_DUE');
  assert.equal((await pdcRow(r.body.id)).status, 'PENDING');
  await db.prisma.pDC.update({ where: { id: r.body.id }, data: { dueDate: new Date() } }); // the due date arrives
  assert.equal((await act(r.body.id, 'deposit')).status, 200);
});

test('back-office actions are refused for salesmen and warehouse staff', async () => {
  const c = await customer(); const id = await inState('PENDING', c);
  for (const token of [T().sales, T().wh]) for (const a of ['deposit', 'realize', 'bounce', 'cancel']) assert.equal((await act(id, a, token, { reason: 'x' })).status, 403, `${a}`);
  assert.equal((await act(id, 'deposit', null)).status, 403);
  assert.equal((await pdcRow(id)).status, 'PENDING');
  assert.equal((await act('00000000-0000-0000-0000-000000000000', 'deposit')).status, 404);
});

test('transition matrix: every action from every state succeeds only where the lifecycle allows it (PENDING->deposit/bounce/cancel, DEPOSITED->realize/bounce, REALIZED->bounce)', async () => {
  const allowed = {
    PENDING: ['deposit', 'bounce', 'cancel'], DEPOSITED: ['realize', 'bounce'], REALIZED: ['bounce'], BOUNCED: [], CANCELLED: []
  };
  const expectedTo = { deposit: 'DEPOSITED', realize: 'REALIZED', bounce: 'BOUNCED', cancel: 'CANCELLED' };
  for (const [state, ok] of Object.entries(allowed)) {
    for (const action of ['deposit', 'realize', 'bounce', 'cancel']) {
      const c = await customer(); const id = await inState(state, c);
      const r = await act(id, action, T().acct, { reason: 'matrix' });
      if (ok.includes(action)) { assert.equal(r.status, 200, `${state} -> ${action}: ${JSON.stringify(r.body)}`); assert.equal((await pdcRow(id)).status, expectedTo[action]); }
      else { assert.equal(r.status, 409, `${state} -> ${action} must be refused: got ${r.status}`); assert.equal(r.body.code, 'INVALID_PDC_TRANSITION'); assert.equal((await pdcRow(id)).status, state, 'state unchanged'); }
    }
  }
});

test('deposit then realize: the receipt is posted exactly once, applies the plan, and the balance falls by the cheque amount; replays and concurrent realizations post nothing more', async () => {
  const c = await customer(); const inv = await kit.invoice(c, 300); const inv2 = await kit.invoice(c, 50);
  const r = await capture(body(c, 120, { allocations: [{ invoice_id: inv.id, amount: 100 }] })); const id = r.body.id;
  assert.equal(await net(c), 350);
  const dep = await act(id, 'deposit', T().acct, { deposit_ref: 'SLIP-1' }); assert.equal(dep.status, 200);
  assert.equal(dep.body.status, 'DEPOSITED'); assert.equal(dep.body.depositRef, 'SLIP-1');
  assert.equal(await net(c), 350, 'deposited but not cleared: no balance effect'); assert.equal((await pdcCollections(id)).length, 0);
  assert.equal((await act(id, 'deposit')).status, 409, 'duplicate deposit');

  const rs = await Promise.all(Array.from({ length: 6 }, () => act(id, 'realize')));
  assert.equal(rs.filter((x) => x.status === 200).length, 1, JSON.stringify(rs.map((x) => [x.status, x.body.code])));
  assert.ok(rs.filter((x) => x.status !== 200).every((x) => x.status === 409 && x.body.code === 'INVALID_PDC_TRANSITION'));
  const win = rs.find((x) => x.status === 200).body;
  assert.equal(win.pdc.status, 'REALIZED'); assert.deepEqual([win.receipt.allocations.length, money(win.receipt.onAccount)], [1, 20]);
  const cols = await pdcCollections(id);
  assert.equal(cols.length, 2, 'one allocated line and one on-account line'); assert.ok(cols.every((x) => x.method === 'CHEQUE' && x.pdcId === id));
  assert.equal(money(cols.reduce((s, x) => s + num(x.amount), 0)), 120);
  const b = await balance(kit, T().acct, c.id);
  assert.equal(money(b.netBalance), 230, '350 - 120'); assert.equal(money(b.pdcInHand), 0); assert.equal(money(b.unappliedOnAccount), 20);
  assert.equal((await act(id, 'realize')).status, 409);
  assert.equal((await pdcCollections(id)).length, 2); assert.equal(await net(c), 230);
  // the 20.00 left on account can then be applied to the other invoice once (and not more than that)
  const onAcct = cols.find((x) => x.invoiceId === null);
  const applied = await kit.call('POST', `/api/receivables/collections/${onAcct.id}/apply`, T().acct, { allocations: [{ invoice_id: inv2.id, amount: 20 }] });
  assert.equal(applied.status, 200, JSON.stringify(applied.body)); assert.equal(await net(c), 230, 'moving on-account credit to an invoice does not change the net');
  assert.equal((await kit.call('POST', `/api/receivables/collections/${onAcct.id}/apply`, T().acct, { allocations: [{ invoice_id: inv2.id, amount: 0.01 }] })).body.code, 'EXCEEDS_UNAPPLIED');
});

test('realization clips the plan to what is still outstanding and puts the rest on account (no over-allocation)', async () => {
  const c = await customer(); const inv = await kit.invoice(c, 100);
  const r = await capture(body(c, 100, { allocations: [{ invoice_id: inv.id, amount: 80 }] })); const id = r.body.id;
  const pay = await kit.call('POST', '/api/collections', T().acct, { customer_id: c.id, invoice_id: inv.id, method: 'CASH', amount: 50 }); assert.equal(pay.status, 201, JSON.stringify(pay.body));
  await act(id, 'deposit'); const real = await act(id, 'realize'); assert.equal(real.status, 200, JSON.stringify(real.body));
  assert.deepEqual(real.body.receipt.allocations.map((a) => money(a.amount)), [50], 'only the 50.00 still outstanding was allocated');
  assert.equal(money(real.body.receipt.onAccount), 50);
  const b = await balance(kit, T().acct, c.id);
  assert.equal(money(b.invoiceOutstanding), 0); assert.equal(money(b.unappliedOnAccount), 50); assert.equal(money(b.netBalance), -50, 'the customer is in credit by the surplus');
});

test('bounce before realization: BOUNCED, no receipt, no balance effect; charges create ONE approved debit note owed by the customer; reason is required', async () => {
  const c = await customer(); const inv = await kit.invoice(c, 200);
  const id = await inState('DEPOSITED', c, 100);
  assert.equal((await act(id, 'bounce', T().acct, {})).body.code, 'REASON_REQUIRED');
  assert.equal((await act(id, 'bounce', T().acct, { reason: '  ' })).status, 400);
  assert.equal((await act(id, 'bounce', T().acct, { reason: 'NSF', charges: -1 })).status, 400);
  assert.equal((await pdcRow(id)).status, 'DEPOSITED', 'refused bounces changed nothing');

  const rs = await Promise.all([1, 2, 3, 4].map(() => act(id, 'bounce', T().acct, { reason: 'insufficient funds', charges: 25 })));
  assert.equal(rs.filter((x) => x.status === 200).length, 1, JSON.stringify(rs.map((x) => [x.status, x.body.code])));
  const saved = await pdcRow(id); assert.equal(saved.status, 'BOUNCED'); assert.equal(money(saved.bounceCharges), 25); assert.ok(saved.bounceDebitNoteId);
  const notes = await db.prisma.debitNote.findMany({ where: { customerId: c.id } });
  assert.equal(notes.length, 1, 'exactly one bounce-charge debit note'); assert.equal(notes[0].status, 'Approved'); assert.equal(money(notes[0].totalIncVat), 25);
  assert.equal((await pdcCollections(id)).length, 0);
  const b = await balance(kit, T().acct, c.id);
  assert.equal(money(b.netBalance), 225, '200 invoice + 25 charges'); assert.equal(money(b.debitNotesOutstanding), 25); assert.equal(money(b.pdcInHand), 0);
  void inv;
});

test('bounce after realization reverses the receipt (balance restored) and then adds the bank charges; the reversal happens once', async () => {
  const c = await customer(); const inv = await kit.invoice(c, 200);
  const id = (await capture(body(c, 150, { allocations: [{ invoice_id: inv.id, amount: 150 }] }))).body.id;
  await act(id, 'deposit'); await act(id, 'realize');
  assert.equal(await net(c), 50);
  const b = await act(id, 'bounce', T().acct, { reason: 'returned unpaid', charges: 30 });
  assert.equal(b.status, 200, JSON.stringify(b.body)); assert.ok(b.body.reversedLines >= 1);
  assert.equal((await pdcCollections(id)).length, 0, 'the receipt lines are reversed');
  const after = await balance(kit, T().acct, c.id);
  assert.equal(money(after.invoiceOutstanding), 200, 'the invoice is open again'); assert.equal(money(after.netBalance), 230, '200 + 30 charges');
  assert.equal((await act(id, 'bounce', T().acct, { reason: 'again', charges: 30 })).status, 409);
  assert.equal(await net(c), 230); assert.equal(await db.prisma.debitNote.count({ where: { customerId: c.id } }), 1);
  assert.equal((await act(id, 'realize')).status, 409, 'a bounced cheque cannot be realized');
});

test('bounce without charges creates no debit note', async () => {
  const c = await customer(); const id = await inState('PENDING', c);
  const r = await act(id, 'bounce', T().acct, { reason: 'stop payment' }); assert.equal(r.status, 200);
  assert.equal(await db.prisma.debitNote.count({ where: { customerId: c.id } }), 0); assert.equal((await pdcRow(id)).bounceDebitNoteId, null);
  assert.equal(await net(c), 0);
});

test('cancellation: only from PENDING; a cancelled or bounced cheque number can be registered again, an active one cannot', async () => {
  const c = await customer(); const b = body(c, 90);
  const first = await capture(b); assert.equal(first.status, 201);
  assert.equal((await capture(b)).body.code, 'DUPLICATE_CHEQUE');
  const cancel = await act(first.body.id, 'cancel', T().acct, { reason: 'customer changed cheque' }); assert.equal(cancel.status, 200);
  const saved = await pdcRow(first.body.id); assert.equal(saved.status, 'CANCELLED'); assert.ok(saved.cancelledAt);
  assert.equal((await act(first.body.id, 'cancel')).status, 409);
  const again = await capture(b); assert.equal(again.status, 201, 'the same cheque may be re-registered once cancelled');
  await act(again.body.id, 'deposit'); assert.equal((await act(again.body.id, 'cancel')).status, 409, 'a deposited cheque cannot be cancelled');
  await act(again.body.id, 'bounce', T().acct, { reason: 'NSF' });
  assert.equal((await capture(b)).status, 201, 'and again after a bounce');
  assert.equal(await net(c), 0);
});

test('list and get: filters work and salesmen only see the cheques they captured', async () => {
  const c = await customer();
  const mine = (await capture(body(c, 10), T().sales)).body.id; const theirs = (await capture(body(c, 20), T().acct)).body.id;
  const all = await kit.call('GET', `/api/pdcs?customer_id=${c.id}`, T().acct); assert.equal(all.status, 200);
  assert.deepEqual(all.body.map((p) => p.id).sort(), [mine, theirs].sort());
  assert.deepEqual((await kit.call('GET', `/api/pdcs?customer_id=${c.id}`, T().sales)).body.map((p) => p.id), [mine]);
  assert.equal((await kit.call('GET', `/api/pdcs/${theirs}`, T().sales)).status, 404);
  assert.equal((await kit.call('GET', `/api/pdcs/${mine}`, T().sales)).status, 200);
  await act(mine, 'deposit');
  assert.deepEqual((await kit.call('GET', `/api/pdcs?customer_id=${c.id}&status=deposited`, T().acct)).body.map((p) => p.id), [mine]);
});

test('a post-dated cheque cannot be recorded as an ordinary collection (400 PDC_REQUIRED): this is what routes clients to /api/pdcs', async () => {
  const c = await customer(); const inv = await kit.invoice(c, 100);
  const future = new Date(Date.now() + 5 * 86400000).toISOString();
  const r = await kit.call('POST', '/api/collections', T().acct, { customer_id: c.id, invoice_id: inv.id, method: 'CHEQUE', amount: 100, collected_at: future });
  assert.equal(r.status, 400, JSON.stringify(r.body)); assert.equal(r.body.code, 'PDC_REQUIRED');
  assert.equal(await db.prisma.collection.count({ where: { customerId: c.id } }), 0);
  const legacy = await kit.call('PATCH', `/api/collections/pdc/${inv.id}/clear`, T().acct, {}); assert.equal(legacy.status, 410); assert.equal(legacy.body.code, 'ENDPOINT_REPLACED');
});
