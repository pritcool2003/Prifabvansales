/**
 * M4.4.3 server read-model contract for the web return / credit-note workflow (real API, scratch database).
 *   S1  GET /api/returns and /:id expose the linked credit note {id, number, status, totalIncVat}
 *   S2  credit-note list/detail expose sales_return_id, sales_return_number, applied_amount, unapplied_amount (+ integer fils twins)
 *   S3  GET /api/invoices honours customerId (isolation) and returns invoiceItems with product, keeping pagination
 * plus the unchanged business rules the web relies on (D5, independence of inspection, role refusals).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKit, num, balance, whStock, db } = require('./m441-helpers');

const kit = createKit('m443');
const T = () => kit.tokens;
const money = (v) => Math.round(num(v) * 100) / 100;
let wh; let prod; let salesTerritory;

test.before(async () => {
  await kit.start({ admin: 'ADMIN', acct: 'ACCOUNTANT', sup: 'SUPERVISOR', aud: 'AUDITOR', sales: 'SALESMAN', whs: 'WAREHOUSE' });
  wh = await kit.warehouse(); prod = await kit.product();
});
test.after(() => kit.stop());

const mkReturn = async (customer, invoice, qty = 3) => db.prisma.salesReturn.create({
  data: { returnNumber: kit.uniq('RET'), customerId: customer.id, invoiceId: invoice.id, status: 'PENDING', totalAmount: qty * 10,
    items: { create: [{ productId: prod.id, quantity: qty, unitPrice: 10, totalPrice: qty * 10, condition: 'GOOD' }] } },
  include: { items: true }
});
const approveReturn = (id, tok = T().acct) => kit.call('PATCH', `/api/returns/${id}/status`, tok, { status: 'APPROVED' });
const noteStatus = (id, status, tok = T().acct) => kit.call('PUT', `/api/credit-notes/${id}/status`, tok, { status });
const getReturn = (id, tok = T().acct) => kit.call('GET', `/api/returns/${id}`, tok);
const noteDetail = (id, tok = T().acct) => kit.call('GET', `/api/credit-notes/${id}`, tok);
const noteFromList = async (id, tok = T().acct) => (await kit.call('GET', '/api/credit-notes', tok)).body.find((n) => n.id === id);
const cnOf = (returnId) => db.prisma.creditNote.findUnique({ where: { salesReturnId: returnId } });

/* ---------------- S1 ---------------- */
test('S1: return detail and list carry the linked credit note (null until approval; then number, status, amount); rejected returns have none', async () => {
  const c = await kit.customer(); const inv = await kit.invoice(c, 105); const ret = await mkReturn(c, inv);
  const before = await getReturn(ret.id); assert.equal(before.status, 200);
  assert.equal(before.body.creditNote, null, 'no credit note before approval');
  assert.equal((await approveReturn(ret.id)).status, 200);
  const cn = await cnOf(ret.id);
  const detail = await getReturn(ret.id);
  assert.deepEqual(Object.keys(detail.body.creditNote).sort(), ['id', 'number', 'status', 'totalIncVat']);
  assert.equal(detail.body.creditNote.id, cn.id); assert.equal(detail.body.creditNote.number, cn.number);
  assert.equal(detail.body.creditNote.status, 'Pending Approval'); assert.equal(money(detail.body.creditNote.totalIncVat), 31.5);
  const list = await kit.call('GET', `/api/returns?customerId=${c.id}`, T().acct);
  assert.equal(list.body.find((r) => r.id === ret.id).creditNote.number, cn.number);
  await noteStatus(cn.id, 'Approved');
  assert.equal((await getReturn(ret.id)).body.creditNote.status, 'Approved', 'status follows the note');
  const c2 = await kit.customer(); const inv2 = await kit.invoice(c2, 50); const r2 = await mkReturn(c2, inv2);
  assert.equal((await kit.call('PATCH', `/api/returns/${r2.id}/status`, T().acct, { status: 'REJECTED' })).status, 200);
  assert.equal((await getReturn(r2.id)).body.creditNote, null);
});

/* ---------------- S2 ---------------- */
test('S2: credit-note list and detail expose the return link and server-computed applied/unapplied amounts (AED and integer fils) that match the receivables balance', async () => {
  const c = await kit.customer(); const small = await kit.invoice(c, 20); const big = await kit.invoice(c, 100);
  const ret = await mkReturn(c, small); await approveReturn(ret.id); const cn = await cnOf(ret.id);
  const view = async () => { const d = await noteDetail(cn.id); const l = await noteFromList(cn.id); assert.deepEqual([l.sales_return_id, l.sales_return_number, l.applied_amount, l.unapplied_amount, l.applied_amount_fils, l.unapplied_amount_fils], [d.body.sales_return_id, d.body.sales_return_number, d.body.applied_amount, d.body.unapplied_amount, d.body.applied_amount_fils, d.body.unapplied_amount_fils], 'list and detail agree'); return d.body; };

  let n = await view();
  assert.equal(n.sales_return_id, ret.id); assert.equal(n.sales_return_number, ret.returnNumber);
  assert.deepEqual([n.status, n.applied_amount, n.unapplied_amount, n.applied_amount_fils, n.unapplied_amount_fils], ['Pending Approval', 0, 0, 0, 0], 'Pending Approval: nothing applied, nothing counted as customer credit (D5)');
  assert.equal((await balance(kit, T().acct, c.id)).unappliedCreditNotes, 0);

  await noteStatus(cn.id, 'Approved'); n = await view();
  assert.deepEqual([n.applied_amount, n.unapplied_amount, n.applied_amount_fils, n.unapplied_amount_fils], [20, 11.5, 2000, 1150], 'auto-applied 20.00 to the original invoice; 11.50 surplus');
  assert.ok(Number.isInteger(n.applied_amount_fils) && Number.isInteger(n.unapplied_amount_fils));
  assert.equal(money((await balance(kit, T().acct, c.id)).unappliedCreditNotes), n.unapplied_amount, 'equals the receivables balance figure');

  const ap = await kit.call('POST', `/api/receivables/credit-notes/${cn.id}/apply`, T().acct, { allocations: [{ invoiceId: big.id, amount: 4.25 }] }); assert.equal(ap.status, 200);
  n = await view(); assert.deepEqual([n.applied_amount, n.unapplied_amount, n.unapplied_amount_fils], [24.25, 7.25, 725]);
  assert.equal(money((await balance(kit, T().acct, c.id)).unappliedCreditNotes), 7.25);
  assert.equal(n.applied_amount + n.unapplied_amount, 31.5, 'applied + unapplied = total, no drift');
  assert.equal(money((await balance(kit, T().acct, c.id)).netBalance), 88.5 - 0, '120.00 - 31.50');
});

test('S2: manual notes have no return; cancelled/rejected notes report nothing unapplied; a reversed allocation is not counted as applied; debit notes keep their shape', async () => {
  const c = await kit.customer(); const inv = await kit.invoice(c, 100);
  const manual = await kit.call('POST', '/api/credit-notes', T().acct, { customerId: c.id, originalInvoiceId: inv.id, reason: 'manual', lines: [{ productId: prod.id, qty: 1, unitPrice: 10 }] });
  const m = (await noteDetail(manual.body.id)).body;
  assert.deepEqual([m.sales_return_id, m.sales_return_number], [null, null]);
  await noteStatus(manual.body.id, 'Rejected');
  const rej = (await noteDetail(manual.body.id)).body; assert.deepEqual([rej.status, rej.applied_amount, rej.unapplied_amount], ['Rejected', 0, 0]);
  const manual2 = await kit.call('POST', '/api/credit-notes', T().acct, { customerId: c.id, originalInvoiceId: inv.id, reason: 'manual2', lines: [{ productId: prod.id, qty: 1, unitPrice: 10 }] });
  await noteStatus(manual2.body.id, 'Approved');
  const alloc = await db.prisma.creditNoteAllocation.findFirst({ where: { creditNoteId: manual2.body.id } });
  await db.prisma.creditNoteAllocation.update({ where: { id: alloc.id }, data: { reversedAt: new Date() } });
  const rv = (await noteDetail(manual2.body.id)).body; assert.deepEqual([rv.applied_amount, rv.unapplied_amount], [0, 10.5], 'reversed allocations are ignored, as in the balance');
  const dn = await kit.call('POST', '/api/debit-notes', T().acct, { customerId: c.id, originalInvoiceId: inv.id, reason: 'd', lines: [{ productId: prod.id, qty: 1, unitPrice: 10 }] });
  const dl = (await kit.call('GET', '/api/debit-notes', T().acct)).body.find((x) => x.id === dn.body.id);
  assert.equal(dl.status, 'Pending Approval'); assert.equal('applied_amount' in dl, false, 'debit-note shape unchanged');
});

/* ---------------- S3 ---------------- */
const invoiceWithItems = async (customer, total, extra = {}) => {
  const order = await db.prisma.order.create({ data: { customerId: customer.id, orderNumber: kit.uniq('O'), totalAmount: total, ...extra } });
  const inv = await db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: kit.uniq('I'), subtotal: total, grandTotal: total } });
  await db.prisma.invoiceItem.create({ data: { invoiceId: inv.id, productId: prod.id, qty: 4, price: total / 4, total } });
  return inv;
};
test('S3: GET /api/invoices?customerId returns only that customer\'s invoices, with invoice items and product, honouring pagination', async () => {
  const a = await kit.customer(); const b = await kit.customer();
  const a1 = await invoiceWithItems(a, 40); const a2 = await invoiceWithItems(a, 80); const b1 = await invoiceWithItems(b, 60);
  const r = await kit.call('GET', `/api/invoices?customerId=${a.id}`, T().acct);
  assert.equal(r.status, 200); const ids = r.body.map((i) => i.id).sort();
  assert.deepEqual(ids, [a1.id, a2.id].sort(), 'only customer A\'s invoices: B\'s are never returned');
  assert.ok(!ids.includes(b1.id));
  for (const inv of r.body) {
    assert.equal(inv.invoiceItems.length, 1); const it = inv.invoiceItems[0];
    assert.deepEqual(Object.keys(it).sort(), ['id', 'price', 'product', 'productId', 'qty']);
    assert.deepEqual(Object.keys(it.product).sort(), ['id', 'itemCode', 'name']); assert.equal(it.qty, 4);
    assert.equal(inv.order.customerId, a.id); assert.ok(inv.invoiceNo && inv.status);
  }
  const p1 = await kit.call('GET', `/api/invoices?customerId=${a.id}&limit=1&page=1`, T().acct); const p2 = await kit.call('GET', `/api/invoices?customerId=${a.id}&limit=1&page=2`, T().acct);
  assert.equal(p1.body.length, 1); assert.equal(p2.body.length, 1); assert.notEqual(p1.body[0].id, p2.body[0].id, "pagination still walks the customer's invoices");
  assert.deepEqual((await kit.call('GET', `/api/invoices?customerId=00000000-0000-0000-0000-000000000000`, T().acct)).body, []);
});
test('S3: the unfiltered list keeps its contract (all customers, paginated, no extra payload) and the salesman branch stays scoped to own invoices even with a customer filter', async () => {
  const a = await kit.customer(); const b = await kit.customer();
  const own = await invoiceWithItems(a, 10, { salesmanId: kit.creds.sales.id }); const others = await invoiceWithItems(a, 20); const bOwn = await invoiceWithItems(b, 30, { salesmanId: kit.creds.sales.id });
  const all = await kit.call('GET', '/api/invoices?limit=200', T().acct); const ids = all.body.map((i) => i.id);
  for (const i of [own, others, bOwn]) assert.ok(ids.includes(i.id), 'unfiltered list still spans customers');
  assert.equal(all.body.find((i) => i.id === own.id).invoiceItems, undefined, 'no item payload unless a customer filter is requested');
  const s = await kit.call('GET', `/api/invoices?customerId=${a.id}`, T().sales);
  assert.deepEqual(s.body.map((i) => i.id), [own.id], 'salesman: own invoices of that customer only');
  assert.equal((await kit.call('GET', `/api/invoices?customerId=${a.id}`, null)).status, 401);
});

/* ---------------- the chain the web drives ---------------- */
test('chain: return -> approve -> pending note -> note approval -> allocation -> balance, then inspection (stock once), with replays and role refusals', async () => {
  const c = await kit.customer(); const inv = await kit.invoice(c, 105); const ret = await mkReturn(c, inv, 3);
  const net = async () => money((await balance(kit, T().acct, c.id)).netBalance);
  for (const [tok, label] of [[T().sup, 'supervisor'], [T().aud, 'auditor'], [T().sales, 'salesman'], [T().whs, 'warehouse']]) {
    const r = await approveReturn(ret.id, tok); assert.ok([403].includes(r.status), `${label} must not approve: ${r.status}`);
  }
  assert.equal((await approveReturn(ret.id)).status, 200); assert.equal((await approveReturn(ret.id)).status, 409);
  const cn = await cnOf(ret.id); assert.equal(await net(), 105, 'pending: no effect');
  for (const tok of [T().sup, T().aud, T().sales, T().whs]) assert.equal((await noteStatus(cn.id, 'Approved', tok)).status, 403);
  assert.equal((await noteStatus(cn.id, 'Approved')).status, 200); assert.equal(await net(), 73.5, 'approved once');
  assert.equal((await noteStatus(cn.id, 'Approved')).status, 409); assert.equal(await net(), 73.5);
  assert.equal(await db.prisma.creditNoteAllocation.count({ where: { creditNoteId: cn.id } }), 1);
  const insp = (tok) => kit.call('POST', `/api/inventory/returns/${ret.id}/inspect`, tok, { warehouseId: wh.id, items: [{ returnItemId: ret.items[0].id, saleableQty: 2, damagedQty: 1 }] });
  for (const tok of [T().sup, T().aud, T().sales]) assert.equal((await insp(tok)).status, 403);
  const before = await whStock(wh.id, prod.id, 'SALEABLE');
  assert.equal((await insp(T().acct)).status, 201); assert.equal((await insp(T().acct)).status, 409);
  assert.equal(await whStock(wh.id, prod.id, 'SALEABLE'), before + 2); assert.equal(await whStock(wh.id, prod.id, 'DAMAGED') >= 1, true);
  assert.equal((await getReturn(ret.id)).body.status, 'COMPLETED'); assert.equal(await net(), 73.5, 'inspection never touches the balance');
});

test('independence (decision B3): rejecting the credit note neither blocks inspection nor reverses the return or stock; the balance gets no credit', async () => {
  const c = await kit.customer(); const inv = await kit.invoice(c, 105); const ret = await mkReturn(c, inv, 3);
  await approveReturn(ret.id); const cn = await cnOf(ret.id);
  assert.equal((await noteStatus(cn.id, 'Rejected')).status, 200);
  const g = (await getReturn(ret.id)).body; assert.equal(g.status, 'APPROVED'); assert.equal(g.creditNote.status, 'Rejected');
  const before = await whStock(wh.id, prod.id, 'SALEABLE');
  const i = await kit.call('POST', `/api/inventory/returns/${ret.id}/inspect`, T().acct, { warehouseId: wh.id, items: [{ returnItemId: ret.items[0].id, saleableQty: 3 }] });
  assert.equal(i.status, 201, JSON.stringify(i.body));
  assert.equal(await whStock(wh.id, prod.id, 'SALEABLE'), before + 3);
  const after = (await getReturn(ret.id)).body; assert.equal(after.status, 'COMPLETED'); assert.equal(after.creditNote.status, 'Rejected');
  assert.equal(money((await balance(kit, T().acct, c.id)).netBalance), 105, 'no credit was ever given');
  assert.equal((await noteStatus(cn.id, 'Approved')).status, 409, 'a rejected note cannot be approved afterwards');
});
