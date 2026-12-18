/**
 * UAE e-invoicing (Peppol PINT AE) — takeover 2026-12-18. XML content, scope, validation, hash chain, idempotency, ASP
 * transmission outcomes (accepted / rejected / retryable error then retry) against a local mock ASP, and permissions.
 * Run through scripts/run-tests.js (isolated scratch database).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { spawnSync } = require('child_process');
const bcrypt = require('bcryptjs');
const db = require('./database');
const orderService = require('./services/orderService');
const invoiceService = require('./services/invoiceService');
const svc = require('./services/eInvoicePintService');
const { startApi, caller, login } = require('./test-api');

const run = `einv${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; const ctx = {}; const tok = {};
const SELLER_TRN = '100123456700003'; const BUYER_TRN = '100987654300003';

async function invoiceFor(customer, qty = 10, price = 10) {
  const p = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('Water 1.5L'), price } });
  const order = await orderService.createOrder({ customer_id: customer.id, status: 'PENDING', total_amount: qty * price, order_items: [{ product_id: p.id, quantity: qty, unit_price: price }] }, ctx.ADMIN);
  return { invoice: await invoiceService.createInvoiceForOrder(order.id), product: p };
}
const b2b = () => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('Sharjah Grocery LLC'), trn: BUYER_TRN, address: 'Industrial Area 4', city: 'Sharjah', emirate: 'Sharjah' } });
const xmlOk = (xml) => spawnSync('xmllint', ['--noout', '-'], { input: xml, encoding: 'utf8' }).status === 0;
const withEnv = async (env, fn) => { const old = {}; for (const k of Object.keys(env)) { old[k] = process.env[k]; process.env[k] = env[k]; } try { return await fn(); } finally { for (const k of Object.keys(env)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } } };

test.before(async () => {
  await db.initializeData();
  await db.prisma.settingsCompany.upsert({ where: { id: 1 }, update: { companyName: 'PriFab Distribution LLC', companyTrn: SELLER_TRN, companyAddress: 'Al Quoz 3, Warehouse 12', companyEmirate: 'Dubai', companyCity: 'Dubai' },
    create: { id: 1, companyName: 'PriFab Distribution LLC', companyTrn: SELLER_TRN, companyAddress: 'Al Quoz 3, Warehouse 12', companyEmirate: 'Dubai', companyCity: 'Dubai' } });
  for (const role of ['ADMIN', 'ACCOUNTANT', 'SALESMAN']) {
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `E-inv ${role}`, role } });
    ctx[role] = { userId: u.id, role }; tok[role] = { email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(tok)) tok[role] = await login(call, tok[role].email, tok[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('tax invoice: PINT AE XML with identifiers, parties, emirates, tax breakdown and totals; repeat is a replay', async () => {
  const { invoice } = await invoiceFor(await b2b());
  const r = await call('POST', `/api/einvoicing/invoices/${invoice.id}`, tok.ACCOUNTANT, {});
  const again = await call('POST', `/api/einvoicing/invoices/${invoice.id}`, tok.ACCOUNTANT, {});
  const xml = (await db.prisma.eInvoiceLog.findUnique({ where: { id: r.body.id } })).xmlContent;
  const has = (s) => xml.includes(s);
  assert.deepEqual({
    status: `${r.status}/${r.body.status}`, replay: `${again.body.replayed}/${again.body.id === r.body.id}`, wellFormed: xmlOk(xml),
    ids: has('<cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1</cbc:CustomizationID>') && has('<cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>') && has('<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>'),
    endpoints: has('<cbc:EndpointID schemeID="0235">1001234567</cbc:EndpointID>') && has('<cbc:EndpointID schemeID="0235">1009876543</cbc:EndpointID>'),
    emirates: has('<cbc:CountrySubentity>DXB</cbc:CountrySubentity>') && has('<cbc:CountrySubentity>SHJ</cbc:CountrySubentity>'),
    trns: has(`<cbc:CompanyID>${SELLER_TRN}</cbc:CompanyID>`) && has(`<cbc:CompanyID>${BUYER_TRN}</cbc:CompanyID>`),
    tax: has('<cbc:TaxableAmount currencyID="AED">100.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="AED">5.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>5.00</cbc:Percent>'),
    totals: has('<cbc:TaxInclusiveAmount currencyID="AED">105.00</cbc:TaxInclusiveAmount>') && has('<cbc:PayableAmount currencyID="AED">105.00</cbc:PayableAmount>'),
    number: has(`<cbc:ID>${invoice.invoiceNo}</cbc:ID>`), logs: await db.prisma.eInvoiceLog.count({ where: { invoiceId: invoice.id } }),
    invoiceStatus: (await db.prisma.invoice.findUnique({ where: { id: invoice.id } })).submissionStatus
  }, { status: '200/READY', replay: 'true/true', wellFormed: true, ids: true, endpoints: true, emirates: true, trns: true, tax: true, totals: true, number: true, logs: 1, invoiceStatus: 'READY' });
});

test('scope and validation: B2C invoice NOT_REQUIRED; bad buyer TRN -> 422 INVALID with the field; fixed data -> READY', async () => {
  const b2c = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Walk-in', vatTreatment: 'Unregistered', emirate: 'Dubai' } });
  const { invoice: i1 } = await invoiceFor(b2c);
  const r1 = await call('POST', `/api/einvoicing/invoices/${i1.id}`, tok.ACCOUNTANT, {});
  const bad = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Bad TRN LLC', trn: '12345', address: 'Deira', emirate: 'Dubai' } });
  const { invoice: i2 } = await invoiceFor(bad);
  const r2 = await call('POST', `/api/einvoicing/invoices/${i2.id}`, tok.ACCOUNTANT, {});
  await db.prisma.customer.update({ where: { id: bad.id }, data: { trn: '100555555500003' } });
  const r3 = await call('POST', `/api/einvoicing/invoices/${i2.id}`, tok.ACCOUNTANT, {});
  assert.deepEqual({ b2c: r1.body.status, invalid: `${r2.status}/${r2.body.status}/${(r2.body.validationErrors || []).map((e) => e.field).join()}`, fixed: r3.body.status },
    { b2c: 'NOT_REQUIRED', invalid: '422/INVALID/buyer.trn', fixed: 'READY' });
});

test('credit note: CreditNote root, type 381, billing reference to the invoice; only approved notes; hash chain links logs', async () => {
  const c = await b2b(); const { invoice, product } = await invoiceFor(c);
  const cn = await db.prisma.creditNote.create({ data: { number: uniq('CN'), customerId: c.id, originalInvoiceId: invoice.id, reason: 'Damaged on delivery', status: 'Pending Approval', totalExVat: 20, totalVat: 1, totalIncVat: 21,
    lines: { create: [{ productId: product.id, qty: 2, unitPrice: 10, vatClass: 'STANDARD5', vatAmount: 1, lineTotalExVat: 20, lineTotalIncVat: 21 }] } } });
  const pending = await call('POST', `/api/einvoicing/credit-notes/${cn.id}`, tok.ACCOUNTANT, {});
  await db.prisma.creditNote.update({ where: { id: cn.id }, data: { status: 'Approved' } });
  const before = await db.prisma.eInvoiceLog.findFirst({ where: { xmlContent: { not: null } }, orderBy: { createdAt: 'desc' } });
  const r = await call('POST', `/api/einvoicing/credit-notes/${cn.id}`, tok.ACCOUNTANT, {});
  const log = await db.prisma.eInvoiceLog.findUnique({ where: { id: r.body.id } });
  assert.deepEqual({ pending: `${pending.status}/${pending.body.code}`, status: r.body.status, wellFormed: xmlOk(log.xmlContent), root: log.xmlContent.includes('<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"'),
    type: log.xmlContent.includes('<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>'), ref: log.xmlContent.includes(`<cac:InvoiceDocumentReference><cbc:ID>${invoice.invoiceNo}</cbc:ID>`),
    qty: log.xmlContent.includes('<cbc:CreditedQuantity unitCode="H87">2</cbc:CreditedQuantity>'), chain: before ? log.prevHash === before.hash : true },
  { pending: '409/INVALID_STATE', status: 'READY', wellFormed: true, root: true, type: true, ref: true, qty: true, chain: true });
});

test('ASP transmission: accepted -> TRANSMITTED with id; 400 -> REJECTED; 503 -> ERROR, then a retry succeeds', async () => {
  let mode = 200; const seen = [];
  const mock = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
      seen.push({ auth: req.headers.authorization, type: req.headers['x-document-type'], xml: body.startsWith('<?xml') });
      res.writeHead(mode, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(mode === 200 ? { transmissionId: `ASP-${seen.length}` } : { error: 'nope' }));
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const env = { EINVOICE_ASP_MODE: 'http', EINVOICE_ASP_URL: `http://127.0.0.1:${mock.address().port}/documents`, EINVOICE_ASP_TOKEN: 'test-token' };
  try {
    await withEnv(env, async () => {
      const c = await b2b();
      const a = await invoiceFor(c); const okR = await svc.process('INVOICE', a.invoice.id, ctx.ACCOUNTANT);
      mode = 400; const b = await invoiceFor(c); const rej = await svc.process('INVOICE', b.invoice.id, ctx.ACCOUNTANT);
      mode = 503; const d = await invoiceFor(c); const err = await svc.process('INVOICE', d.invoice.id, ctx.ACCOUNTANT);
      mode = 200; const retry = await svc.transmit(err.log.id, ctx.ACCOUNTANT);
      const inv = await db.prisma.invoice.findUnique({ where: { id: a.invoice.id } });
      assert.deepEqual({ ok: `${okR.log.status}/${okR.log.transmissionId}`, rej: rej.log.status, err: err.log.status, retry: retry.log.status, invoice: `${inv.submissionStatus}/${inv.submissionId}`, headers: seen.every((s) => s.auth === 'Bearer test-token' && s.type === 'INVOICE' && s.xml) },
        { ok: 'TRANSMITTED/ASP-1', rej: 'REJECTED', err: 'ERROR', retry: 'TRANSMITTED', invoice: 'SUBMITTED/ASP-1', headers: true });
    });
  } finally { mock.close(); }
});

test('permissions and readiness: salesman refused; readiness reports the missing ASP; batch processes pending documents', async () => {
  const { invoice } = await invoiceFor(await b2b());
  const sales = await call('POST', `/api/einvoicing/invoices/${invoice.id}`, tok.SALESMAN, {});
  const ready = await call('GET', '/api/einvoicing/readiness', tok.ACCOUNTANT);
  const batch = await call('POST', '/api/einvoicing/process-pending', tok.ACCOUNTANT, {});
  const xml = await call('GET', `/api/einvoicing/logs`, tok.ACCOUNTANT);
  assert.deepEqual({ sales: sales.status, aspMode: ready.body.aspMode, notReady: ready.body.ready === false, batchReady: (batch.body.READY || 0) >= 1, listed: Array.isArray(xml.body) && xml.body.length > 0 },
    { sales: 403, aspMode: 'none', notReady: true, batchReady: true, listed: true });
});
