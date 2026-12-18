/**
 * M4.4.1 (1): sales return -> pending credit note -> credit-note approval -> application -> customer balance, and the
 * separate stock side (inspection / restock). D5 policy: a credit note in "Pending Approval" must not affect the customer
 * balance until it is Approved. Real API process, isolated per-file scratch database, HTTP only for the behaviour under test.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKit, num, balance, whStock, ledgerRows, db } = require('./m441-helpers');

const kit = createKit('m441r');
let seqR = 0;
let wh; let prod;

test.before(async () => {
  await kit.start({ admin: 'ADMIN', acct: 'ACCOUNTANT', sales: 'SALESMAN', wh: 'WAREHOUSE' });
  wh = await kit.warehouse(); prod = await kit.product();
});
test.after(() => kit.stop());

const T = () => kit.tokens;
/** A customer with one invoice of AED 105.00 and a PENDING return of 3 x 10.00 (credit = 30.00 + 5% VAT = 31.50). */
async function scenario({ withInvoice = true, invoiceTotal = 105, qty = 3 } = {}) {
  const customer = await kit.customer();
  const invoice = withInvoice ? await kit.invoice(customer, invoiceTotal) : await kit.invoice(customer, invoiceTotal); // an invoice always exists to owe money on
  const ret = await db.prisma.salesReturn.create({
    data: {
      returnNumber: kit.uniq('RET'), customerId: customer.id, invoiceId: withInvoice ? invoice.id : null, status: 'PENDING', totalAmount: qty * 10,
      items: { create: [{ productId: prod.id, quantity: qty, unitPrice: 10, totalPrice: qty * 10, condition: 'GOOD' }] }
    },
    include: { items: true }
  });
  seqR += 1;
  return { customer, invoice, ret };
}
const approveReturn = (id, token = T().acct) => kit.call('POST', `/api/inventory/returns/${id}/approve`, token, {});
const noteStatus = (id, status, token = T().acct) => kit.call('PUT', `/api/credit-notes/${id}/status`, token, { status });
const applyNote = (id, allocations, token = T().acct) => kit.call('POST', `/api/receivables/credit-notes/${id}/apply`, token, { allocations });
const creditNoteOf = (returnId) => db.prisma.creditNote.findUnique({ where: { salesReturnId: returnId }, include: { allocations: true } });
const invoiceOutstanding = async (invoiceId) => {
  const b = await db.prisma.invoice.findUnique({ where: { id: invoiceId } });
  const paid = (await db.prisma.creditNoteAllocation.findMany({ where: { invoiceId, reversedAt: null } })).reduce((s, a) => s + num(a.amount), 0);
  return Math.round((num(b.grandTotal) - paid) * 100) / 100;
};
const money = (v) => Math.round(num(v) * 100) / 100;

test('return approval is financial only: a "Pending Approval" credit note is created, NO stock moves and the customer balance does not change (D5)', async () => {
  const { customer, ret } = await scenario();
  const before = await balance(kit, T().acct, customer.id);
  assert.equal(money(before.netBalance), 105);

  const r = await approveReturn(ret.id);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.status, 'APPROVED');
  assert.equal(r.body.creditNote.status, 'Pending Approval');

  const cn = await creditNoteOf(ret.id);
  assert.ok(cn, 'exactly one credit note exists for the return');
  assert.equal(cn.status, 'Pending Approval');
  assert.equal(money(cn.totalIncVat), 31.5, '3 x 10.00 + 5% VAT');
  assert.equal(cn.allocations.length, 0);

  const after = await balance(kit, T().acct, customer.id);
  assert.deepEqual(
    [after.netBalance, after.invoiceOutstanding, after.approvedCreditNotes, after.unappliedCreditNotes],
    [before.netBalance, before.invoiceOutstanding, 0, 0],
    'D5: Pending Approval has no balance effect'
  );
  assert.equal(await whStock(wh.id, prod.id), 0, 'no stock at approval');
  assert.equal((await ledgerRows({ referenceType: 'SALES_RETURN', referenceId: ret.id })).length, 0, 'no ledger entry at approval');
});

test('approving a credit note settles the original invoice once: balance 105.00 -> 73.50 (not 42.00); replays are refused and change nothing', async () => {
  const { customer, invoice, ret } = await scenario();
  await approveReturn(ret.id);
  const cn = await creditNoteOf(ret.id);

  const a = await noteStatus(cn.id, 'Approved');
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.status, 'Approved');
  const b = await balance(kit, T().acct, customer.id);
  assert.equal(money(b.netBalance), 73.5, 'approved credit reflected exactly once');
  assert.equal(money(b.invoiceOutstanding), 73.5);
  assert.equal(money(b.approvedCreditNotes), 31.5);
  assert.equal(money(b.unappliedCreditNotes), 0, 'fully consumed by the automatic application to the original invoice');
  const allocs = await db.prisma.creditNoteAllocation.findMany({ where: { creditNoteId: cn.id } });
  assert.equal(allocs.length, 1); assert.equal(money(allocs[0].amount), 31.5); assert.equal(allocs[0].invoiceId, invoice.id);

  for (let i = 0; i < 3; i++) {
    const again = await noteStatus(cn.id, 'Approved');
    assert.equal(again.status, 409); assert.equal(again.body.error.includes('Cannot change a note from Approved to Approved'), true);
  }
  const b2 = await balance(kit, T().acct, customer.id);
  assert.equal(money(b2.netBalance), 73.5, 'replays did not double count');
  assert.equal((await db.prisma.creditNoteAllocation.count({ where: { creditNoteId: cn.id } })), 1);
});

test('concurrent approvals of the same return and of the same credit note: exactly one wins, one note, one allocation', async () => {
  const { customer, ret } = await scenario();
  const rs = await Promise.all(Array.from({ length: 6 }, () => approveReturn(ret.id)));
  assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => r.status)));
  assert.ok(rs.filter((r) => r.status !== 201).every((r) => r.status === 409 && r.body.code === 'INVALID_STATE'));
  assert.equal(await db.prisma.creditNote.count({ where: { salesReturnId: ret.id } }), 1);

  const cn = await creditNoteOf(ret.id);
  const ns = await Promise.all(Array.from({ length: 6 }, () => noteStatus(cn.id, 'Approved')));
  assert.equal(ns.filter((r) => r.status === 200).length, 1, JSON.stringify(ns.map((r) => r.status)));
  assert.ok(ns.filter((r) => r.status !== 200).every((r) => r.status === 409));
  assert.equal(await db.prisma.creditNoteAllocation.count({ where: { creditNoteId: cn.id } }), 1);
  assert.equal(money((await balance(kit, T().acct, customer.id)).netBalance), 73.5);
});

test('a credit note with a surplus over the invoice keeps the remainder as unapplied credit; applying it to another invoice moves the balance exactly once', async () => {
  const customer = await kit.customer();
  const small = await kit.invoice(customer, 20); const big = await kit.invoice(customer, 100);
  const ret = await db.prisma.salesReturn.create({
    data: { returnNumber: kit.uniq('RET'), customerId: customer.id, invoiceId: small.id, status: 'PENDING', totalAmount: 30,
      items: { create: [{ productId: prod.id, quantity: 3, unitPrice: 10, totalPrice: 30 }] } }
  });
  await approveReturn(ret.id);
  const cn = await creditNoteOf(ret.id);
  assert.equal((await balance(kit, T().acct, customer.id)).netBalance, 120, 'pending: no effect');

  await noteStatus(cn.id, 'Approved');
  const approved = await balance(kit, T().acct, customer.id);
  // credit 31.50: 20.00 settles the small invoice, 11.50 floats as unapplied credit
  assert.equal(money(approved.unappliedCreditNotes), 11.5);
  assert.equal(money(approved.invoiceOutstanding), 100);
  assert.equal(money(approved.netBalance), 88.5, '120.00 - 31.50');

  const applied = await applyNote(cn.id, [{ invoiceId: big.id, amount: 11.5 }]);
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  assert.deepEqual([applied.body.applied, applied.body.unappliedAfter], [11.5, 0]);
  const after = await balance(kit, T().acct, customer.id);
  assert.equal(money(after.invoiceOutstanding), 88.5, 'the invoice is reduced by the application');
  assert.equal(money(after.unappliedCreditNotes), 0);
  assert.equal(money(after.netBalance), 88.5, 'applying moves value between buckets and never changes the net balance (no double counting)');
});

test('application rules: pending/over-applied/duplicate/foreign-customer/invalid allocations are refused and leave the balance untouched', async () => {
  const customer = await kit.customer(); const other = await kit.customer();
  const own = await kit.invoice(customer, 200); const foreign = await kit.invoice(other, 50);
  const cnDoc = await db.prisma.creditNote.create({ data: { number: kit.uniq('CN'), customerId: customer.id, reason: 'manual', totalExVat: 40, totalVat: 0, totalIncVat: 40, status: 'Pending Approval' } });
  const before = await balance(kit, T().acct, customer.id);

  assert.equal((await applyNote(cnDoc.id, [{ invoiceId: own.id, amount: 10 }])).body.code, 'INVALID_STATE', 'a Pending Approval note cannot be applied');
  assert.equal(money((await balance(kit, T().acct, customer.id)).netBalance), money(before.netBalance));

  assert.equal((await noteStatus(cnDoc.id, 'Approved')).status, 200); // no original invoice -> nothing is applied automatically
  assert.equal(money((await balance(kit, T().acct, customer.id)).netBalance), 160, 'Approved: 200 - 40');

  const cases = [
    [[{ invoiceId: own.id, amount: 40.01 }], 409, 'EXCEEDS_UNAPPLIED'],
    [[{ invoiceId: foreign.id, amount: 10 }], 409, 'CUSTOMER_MISMATCH'],
    [[{ invoiceId: own.id, amount: 10 }, { invoiceId: own.id, amount: 10 }], 400, 'DUPLICATE_ALLOCATION'],
    [[{ invoiceId: own.id, amount: 0 }], 400, 'INVALID_ALLOCATION'],
    [[], 400, 'INVALID_ALLOCATION'],
    [[{ invoiceId: 'does-not-exist', amount: 5 }], 409, 'CUSTOMER_MISMATCH']
  ];
  for (const [alloc, status, code] of cases) {
    const r = await applyNote(cnDoc.id, alloc);
    assert.equal(r.status, status, `${code}: ${JSON.stringify(r.body)}`); assert.equal(r.body.code, code);
  }
  assert.equal(await db.prisma.creditNoteAllocation.count({ where: { creditNoteId: cnDoc.id } }), 0, 'no partial application');
  assert.equal(money((await balance(kit, T().acct, customer.id)).netBalance), 160);

  // two partial applications and a third that exceeds what is left
  assert.equal((await applyNote(cnDoc.id, [{ invoiceId: own.id, amount: 25 }])).status, 200);
  assert.equal((await applyNote(cnDoc.id, [{ invoiceId: own.id, amount: 15 }])).status, 200);
  const third = await applyNote(cnDoc.id, [{ invoiceId: own.id, amount: 0.01 }]);
  assert.equal(third.status, 409); assert.equal(third.body.code, 'EXCEEDS_UNAPPLIED');
  const end = await balance(kit, T().acct, customer.id);
  assert.deepEqual([money(end.invoiceOutstanding), money(end.unappliedCreditNotes), money(end.netBalance)], [160, 0, 160]);
  assert.equal(await db.prisma.creditNoteAllocation.count({ where: { creditNoteId: cnDoc.id } }), 2);
});

test('concurrent applications cannot exceed the unapplied credit (10 x 10.00 against a 40.00 note: exactly 4 succeed)', async () => {
  const customer = await kit.customer(); const inv = await kit.invoice(customer, 500);
  const n = await db.prisma.creditNote.create({ data: { number: kit.uniq('CN'), customerId: customer.id, reason: 'manual', totalExVat: 40, totalVat: 0, totalIncVat: 40, status: 'Approved' } });
  const rs = await Promise.all(Array.from({ length: 10 }, () => applyNote(n.id, [{ invoiceId: inv.id, amount: 10 }])));
  assert.equal(rs.filter((r) => r.status === 200).length, 4, JSON.stringify(rs.map((r) => r.status)));
  assert.ok(rs.filter((r) => r.status !== 200).every((r) => r.status === 409 && r.body.code === 'EXCEEDS_UNAPPLIED'));
  assert.equal(money((await db.prisma.creditNoteAllocation.aggregate({ where: { creditNoteId: n.id }, _sum: { amount: true } }))._sum.amount), 40);
  assert.equal(money((await balance(kit, T().acct, customer.id)).netBalance), 460);
});

test('Cancelled and Rejected: Pending -> Cancelled/Rejected has no balance effect; Approved (unapplied) -> Cancelled restores the balance; Approved + applied -> Cancelled is refused; terminal states stay terminal', async () => {
  const customer = await kit.customer(); const inv = await kit.invoice(customer, 100);
  const mk = (total, status = 'Pending Approval') => db.prisma.creditNote.create({ data: { number: kit.uniq('CN'), customerId: customer.id, reason: 'm', totalExVat: total, totalVat: 0, totalIncVat: total, status } });
  const net = async () => money((await balance(kit, T().acct, customer.id)).netBalance);
  assert.equal(await net(), 100);

  const p1 = await mk(10); assert.equal((await noteStatus(p1.id, 'Cancelled')).status, 200); assert.equal(await net(), 100, 'cancelled while pending');
  const p2 = await mk(10); assert.equal((await noteStatus(p2.id, 'Rejected')).status, 200); assert.equal(await net(), 100, 'rejected while pending');
  for (const id of [p1.id, p2.id]) {
    for (const s of ['Approved', 'Cancelled', 'Pending Approval']) {
      const r = await noteStatus(id, s); assert.equal(r.status, 409, `${s}: ${JSON.stringify(r.body)}`); assert.match(r.body.error, /^Cannot change a note from (Cancelled|Rejected) to /, 'the status route reports the transition in the message (it sends no error code)');
    }
  }
  const a = await mk(30); assert.equal((await noteStatus(a.id, 'Approved')).status, 200); assert.equal(await net(), 70, 'approved');
  assert.equal((await noteStatus(a.id, 'Cancelled')).status, 200); assert.equal(await net(), 100, 'cancelling an unapplied approved note removes its credit exactly once');
  assert.equal((await noteStatus(a.id, 'Cancelled')).status, 409);
  assert.equal(await net(), 100);

  const used = await mk(30, 'Approved'); assert.equal(await net(), 70);
  assert.equal((await applyNote(used.id, [{ invoiceId: inv.id, amount: 12 }])).status, 200);
  assert.equal(await net(), 70);
  const refused = await noteStatus(used.id, 'Cancelled');
  assert.equal(refused.status, 409); assert.match(refused.body.error, /applied to invoices; reverse the allocations first/);
  assert.equal(await net(), 70, 'ledger consistent after the refusal');
  assert.equal((await db.prisma.creditNote.findUnique({ where: { id: used.id } })).status, 'Approved');
});

test('invalid status values and wrong roles are refused', async () => {
  const customer = await kit.customer();
  const n = await db.prisma.creditNote.create({ data: { number: kit.uniq('CN'), customerId: customer.id, reason: 'm', totalExVat: 5, totalVat: 0, totalIncVat: 5, status: 'Pending Approval' } });
  assert.equal((await noteStatus(n.id, 'Applied')).status, 400);
  assert.equal((await noteStatus(n.id, 'Issued')).status, 400);
  assert.equal((await noteStatus(n.id, 'approved')).status, 400, 'case sensitive');
  assert.equal((await noteStatus(n.id, 'Approved', T().sales)).status, 403);
  assert.equal((await noteStatus(n.id, 'Approved', T().wh)).status, 403);
  assert.equal((await applyNote(n.id, [], T().sales)).status, 403);
  assert.equal((await noteStatus('00000000-0000-0000-0000-000000000000', 'Approved')).status, 404);
  assert.equal((await db.prisma.creditNote.findUnique({ where: { id: n.id } })).status, 'Pending Approval');
});

test('rejecting a return creates no credit note, no stock and no balance change; it is final', async () => {
  const { customer, ret } = await scenario();
  const r = await kit.call('POST', `/api/inventory/returns/${ret.id}/reject`, T().acct, {});
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.status, 'REJECTED'); assert.equal(r.body.creditNote, null);
  assert.equal(await db.prisma.creditNote.count({ where: { salesReturnId: ret.id } }), 0);
  assert.equal(money((await balance(kit, T().acct, customer.id)).netBalance), 105);
  for (const path of ['approve', 'reject']) assert.equal((await kit.call('POST', `/api/inventory/returns/${ret.id}/${path}`, T().acct, {})).status, 409);
  const insp = await kit.call('POST', `/api/inventory/returns/${ret.id}/inspect`, T().acct, { warehouseId: wh.id, items: [{ returnItemId: ret.items[0].id, saleableQty: 3 }] });
  assert.equal(insp.status, 409); assert.equal(insp.body.code, 'INVALID_STATE');
  assert.equal(await whStock(wh.id, prod.id), 0);
});

test('inspection restocks into the inspector-chosen buckets exactly once; before approval, with wrong totals or on replay it is refused; the customer balance is untouched', async () => {
  const { customer, ret } = await scenario({ qty: 5 });
  const item = ret.items[0];
  const inspect = (body, token = T().acct) => kit.call('POST', `/api/inventory/returns/${ret.id}/inspect`, token, body);
  const stockBefore = await whStock(wh.id, prod.id);

  assert.equal((await inspect({ warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 5 }] })).body.code, 'INVALID_STATE', 'not approved yet');
  await approveReturn(ret.id);
  const netAfterApproval = (await balance(kit, T().acct, customer.id)).netBalance;

  const bad = [
    [{ warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 4 }] }, 400, 'QUANTITY_MISMATCH'],
    [{ warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 6 }] }, 400, 'QUANTITY_MISMATCH'],
    [{ warehouseId: wh.id, items: [] }, 400, 'INSPECTION_INCOMPLETE'],
    [{ warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: -1, damagedQty: 6 }] }, 400, 'INVALID_QUANTITY'],
    [{ warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 2.5, damagedQty: 2.5 }] }, 400, 'INVALID_QUANTITY']
  ];
  for (const [body, status, code] of bad) { const r = await inspect(body); assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.code, code); }
  assert.equal((await inspect({ warehouseId: 'nope', items: [{ returnItemId: item.id, saleableQty: 5 }] })).status, 404);
  assert.equal(await whStock(wh.id, prod.id), stockBefore, 'refused inspections moved nothing');
  assert.equal((await inspect({ warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 5 }] }, T().sales)).status, 403);

  const ok = await inspect({ warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 2, damagedQty: 1, expiredQty: 1, rejectedQty: 1 }] });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const stored = await db.prisma.salesReturn.findUnique({ where: { id: ret.id } });
  assert.deepEqual([stored.status, stored.inspectionStatus, stored.inspectionWarehouseId], ['COMPLETED', 'INSPECTED', wh.id]);
  assert.equal(await whStock(wh.id, prod.id, 'SALEABLE'), stockBefore + 2);
  assert.equal(await whStock(wh.id, prod.id, 'DAMAGED'), 1);
  assert.equal(await whStock(wh.id, prod.id, 'EXPIRED'), 1);
  const rows = await ledgerRows({ referenceType: 'SALES_RETURN', referenceId: ret.id });
  assert.equal(rows.length, 3, 'saleable, damaged, expired; the rejected unit creates no stock');
  assert.deepEqual(rows.map((r) => r.quantity).sort(), [1, 1, 2]);
  assert.equal(new Set(rows.map((r) => r.idempotencyKey)).size, 3);

  for (let i = 0; i < 3; i++) { const again = await inspect({ warehouseId: wh.id, items: [{ returnItemId: item.id, saleableQty: 5 }] }); assert.equal(again.status, 409); }
  assert.equal(await whStock(wh.id, prod.id, 'SALEABLE'), stockBefore + 2, 'replays moved nothing');
  assert.equal((await ledgerRows({ referenceType: 'SALES_RETURN', referenceId: ret.id })).length, 3);
  assert.equal((await balance(kit, T().acct, customer.id)).netBalance, netAfterApproval, 'inspection is stock-only');
});

test('concurrent inspections of one return post stock exactly once', async () => {
  const { ret } = await scenario({ qty: 4 });
  await approveReturn(ret.id);
  const before = await whStock(wh.id, prod.id, 'SALEABLE');
  const rs = await Promise.all(Array.from({ length: 6 }, () => kit.call('POST', `/api/inventory/returns/${ret.id}/inspect`, T().acct, { warehouseId: wh.id, items: [{ returnItemId: ret.items[0].id, saleableQty: 4 }] })));
  assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => [r.status, r.body.code])));
  assert.equal(await whStock(wh.id, prod.id, 'SALEABLE'), before + 4);
  assert.equal((await ledgerRows({ referenceType: 'SALES_RETURN', referenceId: ret.id })).length, 1);
});

test('expired goods cannot be restocked as saleable', async () => {
  const { ret } = await scenario({ qty: 2 });
  await approveReturn(ret.id);
  const yesterday = new Date(Date.now() - 2 * 86400000).toISOString();
  const r = await kit.call('POST', `/api/inventory/returns/${ret.id}/inspect`, T().acct, { warehouseId: wh.id, items: [{ returnItemId: ret.items[0].id, saleableQty: 2, batchNumber: 'B-OLD', expiryDate: yesterday }] });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'EXPIRED_BATCH');
  assert.equal((await db.prisma.salesReturn.findUnique({ where: { id: ret.id } })).status, 'APPROVED', 'still awaiting inspection');
});

test('legacy return routes delegate to the same rules: PUT /api/returns/:id approves once; other statuses answer 409 STATUS_CONTROLLED', async () => {
  const { customer, ret } = await scenario();
  const bad = await kit.call('PUT', `/api/returns/${ret.id}`, T().acct, { status: 'COMPLETED' });
  assert.equal(bad.status, 409); assert.equal(bad.body.code, 'STATUS_CONTROLLED');
  assert.equal((await kit.call('PUT', `/api/returns/${ret.id}`, T().sales, { status: 'APPROVED' })).status, 403);
  const ok = await kit.call('PUT', `/api/returns/${ret.id}`, T().acct, { status: 'APPROVED' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.creditNote.status, 'Pending Approval');
  assert.equal((await kit.call('PUT', `/api/returns/${ret.id}`, T().acct, { status: 'APPROVED' })).status, 409);
  assert.equal((await kit.call('PATCH', `/api/returns/${ret.id}/status`, T().acct, { status: 'APPROVED' })).status, 409);
  assert.equal(await db.prisma.creditNote.count({ where: { salesReturnId: ret.id } }), 1);
  assert.equal(money((await balance(kit, T().acct, customer.id)).netBalance), 105);
});
