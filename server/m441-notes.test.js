/**
 * M4.4.1 (5): credit-note and debit-note status and application contracts over HTTP (real API, scratch database).
 * D5 also holds for debit notes: nothing counts toward the customer balance before "Approved". Credit-note state/application
 * rules and the return-driven chain are covered in m441-returns-credit.test.js; this file covers creation inputs, debit notes
 * and the HTTP shape of both families.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKit, num, balance, db } = require('./m441-helpers');

const kit = createKit('m441n');
const T = () => kit.tokens;
let prod;
const money = (v) => Math.round(num(v) * 100) / 100;
const net = async (c) => money((await balance(kit, T().acct, c.id)).netBalance);

test.before(async () => {
  await kit.start({ admin: 'ADMIN', acct: 'ACCOUNTANT', wh: 'WAREHOUSE', sales: 'SALESMAN' });
  prod = await kit.product();
});
test.after(() => kit.stop());

const line = (qty, unitPrice, extra = {}) => ({ productId: prod.id, description: 'Test line', qty, unitPrice, ...extra });
const createNote = (family, c, inv, lines, extra = {}, token = T().acct) =>
  kit.call('POST', `/api/${family}`, token, { customerId: c.id, originalInvoiceId: inv.id, reason: 'Contract test', lines, ...extra });
const setStatus = (family, id, status, token = T().acct) => kit.call('PUT', `/api/${family}/${id}/status`, token, { status });
const fixture = async (invoiceTotal = 200) => { const c = await kit.customer(); const inv = await kit.invoice(c, invoiceTotal); return { c, inv }; };

test('creating a credit note: 201 with id and CN number, status "Pending Approval", no balance effect (D5); numbers are unique', async () => {
  const { c, inv } = await fixture(200);
  const a = await createNote('credit-notes', c, inv, [line(2, 10)]); const b = await createNote('credit-notes', c, inv, [line(1, 10)]);
  assert.equal(a.status, 201, JSON.stringify(a.body)); assert.match(a.body.number, /^CN-/); assert.notEqual(a.body.number, b.body.number);
  const saved = await db.prisma.creditNote.findUnique({ where: { id: a.body.id }, include: { lines: true } });
  assert.equal(saved.status, 'Pending Approval'); assert.equal(money(saved.totalIncVat), 21, '2 x 10.00 + 5% VAT'); assert.equal(saved.lines.length, 1);
  assert.equal(await net(c), 200, 'Pending Approval: no effect on the balance');
});

test('creating a debit note: 201, DN number, "Pending Approval", no balance effect until Approved; approval adds exactly its total; terminal states stay terminal', async () => {
  const { c, inv } = await fixture(200);
  const r = await createNote('debit-notes', c, inv, [line(1, 50)]);
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.match(r.body.number, /^DN-/);
  assert.equal(await net(c), 200, 'pending debit note: no effect');
  const ok = await setStatus('debit-notes', r.body.id, 'Approved'); assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const b = await balance(kit, T().acct, c.id);
  assert.equal(money(b.netBalance), 252.5, '200 + 52.50'); assert.equal(money(b.debitNotesOutstanding), 52.5); assert.equal(money(b.invoiceOutstanding), 200, 'a debit note does not touch invoices');
  const again = await setStatus('debit-notes', r.body.id, 'Approved'); assert.equal(again.status, 409);
  assert.equal(await net(c), 252.5, 'replay did not double count');
  const rej = await createNote('debit-notes', c, inv, [line(1, 10)]);
  assert.equal((await setStatus('debit-notes', rej.body.id, 'Rejected')).status, 200); assert.equal(await net(c), 252.5);
  for (const s of ['Approved', 'Cancelled']) assert.equal((await setStatus('debit-notes', rej.body.id, s)).status, 409);
});

test('debit note cancellation: allowed when approved and unpaid (balance restored); refused once a receipt was applied (NOTE_IN_USE) until the application is reversed', async () => {
  const { c, inv } = await fixture(100);
  const d1 = await createNote('debit-notes', c, inv, [line(1, 40)]); await setStatus('debit-notes', d1.body.id, 'Approved');
  assert.equal(await net(c), 142);
  assert.equal((await setStatus('debit-notes', d1.body.id, 'Cancelled')).status, 200); assert.equal(await net(c), 100, 'cancelled before any payment');
  assert.equal((await setStatus('debit-notes', d1.body.id, 'Cancelled')).status, 409);

  const d2 = await createNote('debit-notes', c, inv, [line(1, 20)]); await setStatus('debit-notes', d2.body.id, 'Approved'); // 21.00
  const rc = await kit.call('POST', '/api/collections', T().acct, { customer_id: c.id, method: 'CASH', amount: 21, allow_on_account: true });
  assert.equal(rc.status, 201, JSON.stringify(rc.body));
  const apply = await kit.call('POST', `/api/receivables/collections/${rc.body.id}/apply`, T().acct, { allocations: [{ debit_note_id: d2.body.id, amount: 21 }] });
  assert.equal(apply.status, 200, JSON.stringify(apply.body));
  const refused = await setStatus('debit-notes', d2.body.id, 'Cancelled');
  assert.equal(refused.status, 409); assert.match(refused.body.error, /applied to invoices; reverse the allocations first/);
  assert.equal((await db.prisma.debitNote.findUnique({ where: { id: d2.body.id } })).status, 'Approved');
});

test('applying an on-account receipt to a debit note: only Approved notes, never more than the note balance or the receipt balance; the net balance is unchanged by an application', async () => {
  const { c, inv } = await fixture(0.01 + 99.99);
  const dn = await createNote('debit-notes', c, inv, [line(1, 40)]); // 42.00
  const rc = await kit.call('POST', '/api/collections', T().acct, { customer_id: c.id, method: 'BANK_TRANSFER', amount: 60, allow_on_account: true });
  const apply = (allocations) => kit.call('POST', `/api/receivables/collections/${rc.body.id}/apply`, T().acct, { allocations });
  const pend = await apply([{ debit_note_id: dn.body.id, amount: 10 }]); assert.equal(pend.status, 409); assert.equal(pend.body.code, 'INVALID_STATE');
  await setStatus('debit-notes', dn.body.id, 'Approved');
  assert.equal(await net(c), 82, '100 + 42 - 60');

  const over = await apply([{ debit_note_id: dn.body.id, amount: 42.01 }]); assert.equal(over.status, 409); assert.equal(over.body.code, 'EXCEEDS_DEBIT_NOTE_BALANCE');
  const overReceipt = await apply([{ debit_note_id: dn.body.id, amount: 42 }, { invoice_id: inv.id, amount: 18.01 }]); assert.equal(overReceipt.status, 409); assert.equal(overReceipt.body.code, 'EXCEEDS_UNAPPLIED');
  assert.equal((await db.prisma.collectionAllocation.count({ where: { collectionId: rc.body.id } })), 0, 'refused applications left no partial allocation');
  assert.equal((await apply([{ debit_note_id: dn.body.id, amount: 30 }])).status, 200); assert.equal(await net(c), 82);
  assert.equal((await apply([{ debit_note_id: dn.body.id, amount: 12 }])).status, 200); assert.equal(await net(c), 82);
  const extra = await apply([{ debit_note_id: dn.body.id, amount: 0.01 }]); assert.equal(extra.status, 409); assert.equal(extra.body.code, 'EXCEEDS_DEBIT_NOTE_BALANCE');
  const b = await balance(kit, T().acct, c.id);
  assert.equal(money(b.debitNotesOutstanding), 0); assert.equal(money(b.unappliedOnAccount), 18);
  const foreign = await kit.customer(); const fdn = await db.prisma.debitNote.create({ data: { number: kit.uniq('DN'), customerId: foreign.id, reason: 'x', totalExVat: 5, totalVat: 0, totalIncVat: 5, status: 'Approved' } });
  assert.equal((await apply([{ debit_note_id: fdn.id, amount: 1 }])).body.code, 'DEBIT_NOTE_NOT_FOUND', 'another customer\'s note cannot be paid with this receipt');
});

test('note status endpoints: invalid values, wrong roles, unknown ids and unauthenticated calls are refused without side effects', async () => {
  const { c, inv } = await fixture();
  for (const family of ['credit-notes', 'debit-notes']) {
    const n = await createNote(family, c, inv, [line(1, 10)]);
    for (const bad of ['Applied', 'Issued', 'Draft', '', undefined, 'approved']) assert.equal((await setStatus(family, n.body.id, bad)).status, 400, `${family} ${bad}`);
    for (const t of [T().sales, T().wh]) assert.equal((await setStatus(family, n.body.id, 'Approved', t)).status, 403);
    assert.equal((await kit.call('PUT', `/api/${family}/${n.body.id}/status`, null, { status: 'Approved' })).status, 403);
    assert.equal((await setStatus(family, '00000000-0000-0000-0000-000000000000', 'Approved')).status, 404);
    const model = family === 'credit-notes' ? 'creditNote' : 'debitNote';
    assert.equal((await db.prisma[model].findUnique({ where: { id: n.body.id } })).status, 'Pending Approval');
    assert.equal((await setStatus(family, n.body.id, 'Approved', T().admin)).status, 200, 'admin may approve');
  }
  assert.equal(await net(c), 200 - 10.5 + 10.5, 'credit auto-applied to the invoice (-10.50) and debit note added (+10.50)');
});

test('creation validation: required fields, unknown invoice, foreign customer', async () => {
  const { c, inv } = await fixture(); const other = await kit.customer();
  for (const family of ['credit-notes', 'debit-notes']) {
    assert.equal((await kit.call('POST', `/api/${family}`, T().acct, { customerId: c.id, reason: 'r', lines: [line(1, 10)] })).status, 400, 'originalInvoiceId required');
    assert.equal((await kit.call('POST', `/api/${family}`, T().acct, { customerId: c.id, originalInvoiceId: inv.id, lines: [line(1, 10)] })).status, 400, 'reason required');
    assert.equal((await kit.call('POST', `/api/${family}`, T().acct, { customerId: c.id, originalInvoiceId: 'nope', reason: 'r', lines: [line(1, 10)] })).status, 404);
    assert.equal((await createNote(family, other, inv, [line(1, 10)])).status, 400, 'invoice belongs to another customer');
  }
  const n = await db.prisma.creditNote.count({ where: { customerId: c.id } }) + await db.prisma.debitNote.count({ where: { customerId: c.id } });
  assert.equal(n, 0, 'refused creations stored nothing');
});

test('DEFECT GUARD: a note must have lines and a positive total (no empty, zero-value or negative notes: a negative credit note would INCREASE what the customer owes)', async () => {
  const { c, inv } = await fixture(100);
  const cases = [
    ['no lines', []], ['negative unit price', [line(1, -50)]], ['negative quantity', [line(-2, 10)]], ['zero price', [line(1, 0)]], ['non-numeric price', [line(1, 'abc')]],
    ['one good and one negative line netting to zero', [line(1, 10), line(1, -10)]]
  ];
  const accepted = [];
  for (const family of ['credit-notes', 'debit-notes']) {
    for (const [label, lines] of cases) {
      const r = await createNote(family, c, inv, lines);
      if (r.status !== 400) accepted.push(`${family}: ${label} -> ${r.status}`);
    }
  }
  assert.deepEqual(accepted, [], 'every one of these must be refused with 400');
  const stored = await db.prisma.creditNote.count({ where: { customerId: c.id } }) + await db.prisma.debitNote.count({ where: { customerId: c.id } });
  assert.equal(stored, 0, 'nothing was created by the refused requests');
  assert.equal(await net(c), 100);
});

test('read contract: list and detail expose the server status vocabulary; unknown id is 404; print returns HTML', async () => {
  const { c, inv } = await fixture();
  const cn = await createNote('credit-notes', c, inv, [line(1, 10)]); const dn = await createNote('debit-notes', c, inv, [line(1, 10)]);
  for (const [family, id] of [['credit-notes', cn.body.id], ['debit-notes', dn.body.id]]) {
    const list = await kit.call('GET', `/api/${family}`, T().acct); assert.equal(list.status, 200);
    const mine = list.body.find((x) => x.id === id); assert.ok(mine, 'listed'); assert.equal(mine.status, 'Pending Approval'); assert.equal(mine.customer_id, c.id);
    const one = await kit.call('GET', `/api/${family}/${id}`, T().acct); assert.equal(one.status, 200); assert.equal(one.body.status, 'Pending Approval');
    assert.equal((await kit.call('GET', `/api/${family}/00000000-0000-0000-0000-000000000000`, T().acct)).status, 404);
    const pr = await fetch(`${kit.srv.base}/api/${family}/${id}/print`, { headers: { Authorization: `Bearer ${T().acct}` } });
    assert.equal(pr.status, 200); assert.match(pr.headers.get('content-type'), /text\/html/);
  }
});
