// Deterministic scenario data for the browser specs. Runs in its own process against the SCRATCH database only
// (DATABASE_URL is set by global-setup to the throw-away e2e database). Writes ids and generated passwords to the state file in the OS temp dir.
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { STATE_FILE } = require('./env');

(async () => {
  if (!/vansales_e2e_/.test(process.env.DATABASE_URL || '')) throw new Error('seed refused: DATABASE_URL is not an e2e scratch database');
  const db = require('../../server/database');
  const inv = require('../../server/services/inventoryService');
  await db.initializeData();
  const p = db.prisma;
  const run = Date.now().toString(36);

  const users = {};
  for (const [key, role] of [['admin', 'ADMIN'], ['accountant', 'ACCOUNTANT'], ['supervisor', 'SUPERVISOR'], ['warehouse', 'WAREHOUSE'], ['auditor', 'AUDITOR']]) {
    const password = `Pw-${crypto.randomBytes(9).toString('hex')}-Aa1!`;
    const email = `e2e-${key}-${run}@example.com`;
    const u = await p.user.create({ data: { email, password: await bcrypt.hash(password, 10), name: `E2E ${key}`, role } });
    users[key] = { id: u.id, email, password, role };
  }
  const adminCtx = { userId: users.admin.id, role: 'ADMIN' };
  const product = await p.product.create({ data: { itemCode: `E2E-P-${run}`, name: 'E2E Water 1.5L', price: 10, stockQuantity: 0 } });
  const warehouse = await p.warehouse.create({ data: { name: 'E2E Depot' } });

  let n = 0;
  const customer = (label) => p.customer.create({ data: { customerCode: `E2E-${label}-${run}`, name: `E2E ${label} Trading` } });
  // invoice of 5 x 21.00 = 105.00 with one line (the Create Return screen reads the lines)
  const invoice = async (c, tag) => {
    const order = await p.order.create({ data: { customerId: c.id, orderNumber: `E2E-O-${tag}-${run}`, totalAmount: 105 } });
    const inv0 = await p.invoice.create({ data: { orderId: order.id, invoiceNo: `E2E-INV-${tag}-${run}`, subtotal: 105, grandTotal: 105 } });
    await p.invoiceItem.create({ data: { invoiceId: inv0.id, productId: product.id, qty: 5, price: 21, total: 105 } });
    return inv0;
  };
  const pendingReturn = async (c, i, tag, qty = 3) => p.salesReturn.create({
    data: { returnNumber: `E2E-RET-${tag}-${run}`, customerId: c.id, invoiceId: i.id, status: 'PENDING', totalAmount: qty * 10, reason: 'E2E',
      items: { create: [{ productId: product.id, quantity: qty, unitPrice: 10, totalPrice: qty * 10, condition: 'GOOD' }] } },
    include: { items: true }
  });
  const approvedWithNote = async (c, i, tag) => { // the real server path: return approval creates the Pending Approval credit note
    const r = await pendingReturn(c, i, tag);
    await inv.approveSalesReturn(r.id, 'APPROVED', adminCtx);
    const note = await p.creditNote.findUnique({ where: { salesReturnId: r.id } });
    return { ret: r, note };
  };

  const S = {};
  const alpha = await customer('Alpha'); const bravo = await customer('Bravo');
  S.alpha = { customer: alpha, invoice: await invoice(alpha, 'A1') };
  S.bravo = { customer: bravo, invoice: await invoice(bravo, 'B1') };
  const mk = async (key, kind) => {
    const c = await customer(key); const i = await invoice(c, key);
    const base = { customer: c, invoice: i };
    if (kind === 'pending') base.ret = await pendingReturn(c, i, key);
    if (kind === 'approved') Object.assign(base, await approvedWithNote(c, i, key));
    S[key] = base;
  };
  await mk('approve', 'pending');      // test 2: approve a return, see the pending credit note
  await mk('noteApprove', 'approved'); // test 3: approve the credit note
  await mk('noteReject', 'approved');  // test 4: reject the credit note, warning on the return
  await mk('inspect', 'approved');     // test 5: inspection independent of the credit note
  await mk('rolesPending', 'pending'); // test 6: supervisor sees no actions on a pending return ...
  await mk('rolesNote', 'approved');   //         ... or on a pending credit note
  await mk('stale', 'pending');        // test 7: refused repeat shows the server message
  await mk('dbl', 'approved');         // test 7: double click sends one request

  // ---- M4.4.4: warehouse transfer scenarios, built through the real services (create -> approve -> dispatch [-> receive]) ----
  const juice = await p.product.create({ data: { itemCode: `E2E-J-${run}`, name: 'E2E Juice 1L', price: 8, stockQuantity: 0 } });
  const accountantCtx = { userId: users.accountant.id, role: 'ACCOUNTANT' };
  const T = {};
  const mkTransfer = async (key, { receive = null, batches = false } = {}) => {
    const src = await p.warehouse.create({ data: { name: `E2E Src ${key}` } }); const dst = await p.warehouse.create({ data: { name: `E2E Dst ${key}` } });
    let lines;
    if (batches) {
      const exp = (d) => new Date(Date.now() + d * 86400000).toISOString();
      await inv.postGrn({ warehouseId: src.id, items: [{ productId: product.id, quantity: 6, batchNumber: 'B-EARLY', expiryDate: exp(30) }, { productId: product.id, quantity: 20, batchNumber: 'B-LATE', expiryDate: exp(90) }] }, adminCtx);
      lines = [[product, 10]];
    } else {
      for (const pr of [product, juice]) await inv.postGrn({ warehouseId: src.id, items: [{ productId: pr.id, quantity: 100 }] }, adminCtx);
      lines = [[product, 10], [juice, 6]];
    }
    const t = await inv.createWarehouseTransfer({ sourceWarehouseId: src.id, targetWarehouseId: dst.id, items: lines.map(([pr, q]) => ({ productId: pr.id, quantity: q })) }, accountantCtx);
    await inv.approveWarehouseTransfer(t.id, adminCtx);
    const d = await inv.dispatchWarehouseTransfer(t.id, adminCtx);
    if (receive) await inv.receiveWarehouseTransfer(t.id, { items: d.items.map((i) => ({ itemId: i.id, receivedQty: receive[i.productId === product.id ? 'water' : 'juice'] })) }, adminCtx);
    const fresh = await p.stockTransfer.findUnique({ where: { id: t.id }, include: { items: true } });
    T[key] = {
      id: t.id, number: t.transferNumber, status: fresh.status, src: { id: src.id, name: src.name }, dst: { id: dst.id, name: dst.name },
      items: fresh.items.map((i) => ({ id: i.id, kind: i.productId === product.id ? 'water' : 'juice', productId: i.productId, batchNumber: i.batchNumber, dispatched: i.dispatchedQty, received: i.receivedQty }))
    };
  };
  await mkTransfer('partial');                                              // B1 IN_TRANSIT: water 10, juice 6
  await mkTransfer('cumul');                                                // B2 IN_TRANSIT
  await mkTransfer('over');                                                 // B3 IN_TRANSIT
  await mkTransfer('all');                                                  // B4 IN_TRANSIT
  await mkTransfer('ret', { receive: { water: 4, juice: 6 } });             // B5 PARTIALLY_RECEIVED (water short by 6)
  await mkTransfer('wo', { receive: { water: 7, juice: 6 } });              // B6 PARTIALLY_RECEIVED (water short by 3)
  await mkTransfer('roles', { receive: { water: 4, juice: 6 } });           // B7 PARTIALLY_RECEIVED
  await mkTransfer('dbl');                                                  // B8 IN_TRANSIT
  await mkTransfer('zero');                                                 // B9 IN_TRANSIT
  await mkTransfer('split', { batches: true });                             // batch-split rows (B-EARLY 6, B-LATE 4)

  const plain = (o) => JSON.parse(JSON.stringify(o));
  const out = { run, users, warehouse: plain(warehouse), product: plain(product), juice: plain(juice), transfers: T, scenarios: {} };
  for (const [k, v] of Object.entries(S)) out.scenarios[k] = {
    customer: { id: v.customer.id, name: v.customer.name }, invoice: { id: v.invoice.id, invoiceNo: v.invoice.invoiceNo },
    ret: v.ret ? { id: v.ret.id, returnNumber: v.ret.returnNumber, itemId: v.ret.items?.[0]?.id } : null,
    note: v.note ? { id: v.note.id, number: v.note.number } : null
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify(out), { mode: 0o600 });
  await p.$disconnect();
  console.log('e2e seed ok:', Object.keys(S).length, 'scenarios');
})().catch((e) => { console.error(e); process.exit(1); });
