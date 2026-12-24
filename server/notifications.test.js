/**
 * Competitor coverage (2026-12-24): invoice PDF, invoice email over SMTP, SMS/WhatsApp delivery notices to opted-in customers,
 * notification log. Uses a local fake SMTP server and a mock SMS HTTP endpoint; nothing leaves the machine.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const bcrypt = require('bcryptjs');
const db = require('./database');
const orderService = require('./services/orderService');
const invoiceService = require('./services/invoiceService');
const { startApi, caller, login } = require('./test-api');

const run = `nt${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; const tok = {}; const u = {}; let territory; let product;
const mails = []; const texts = [];
let smtp; let sms;

function fakeSmtp() {
  return net.createServer((sock) => {
    let data = null; let buf = '';
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString('latin1');
      for (;;) {
        if (data !== null) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          mails.push(data + buf.slice(0, end)); buf = buf.slice(end + 5); data = null; sock.write('250 queued as fake-1\r\n'); continue;
        }
        const i = buf.indexOf('\r\n'); if (i < 0) return;
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') sock.write('250-fake\r\n250 OK\r\n');
        else if (cmd === 'DATA') { data = ''; sock.write('354 go\r\n'); }
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); return; }
        else sock.write('250 OK\r\n');
      }
    });
  });
}

async function invoiceFor(customer, role = 'SALESMAN') {
  const order = await orderService.createOrder({ customer_id: customer.id, status: 'CONFIRMED', order_items: [{ product_id: product.id, quantity: 3, unit_price: 20 }] }, { userId: u[role].id, role: 'SALESMAN' }, { isOfflineSync: true });
  return invoiceService.createInvoiceForOrder(order.id);
}

test.before(async () => {
  smtp = fakeSmtp(); await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  sms = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { texts.push({ auth: req.headers.authorization, body: JSON.parse(b) }); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ id: `sms-${texts.length}` })); }); });
  await new Promise((r) => sms.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_FROM: 'invoices@example.com', NOTIFY_SMS_URL: `http://127.0.0.1:${sms.address().port}/send`, NOTIFY_SMS_TOKEN: 'sms-token' });
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('T') } });
  for (const role of ['ADMIN', 'SUPERVISOR', 'SALESMAN', 'SALESMAN2', 'AUDITOR']) {
    const r = role.replace(/\d$/, '');
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const row = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `NT ${role}`, role: r, ...(r === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    u[role] = { id: row.id, email, password };
  }
  product = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'Mango juice 1L', price: 20 } });
  for (const r of ['SALESMAN', 'SALESMAN2']) await db.prisma.vanStock.create({ data: { salesmanId: u[r].id, productId: product.id, batchKey: 'NO_BATCH', quantity: 1000 } });
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(u)) tok[role] = await login(call, u[role].email, u[role].password);
});
test.after(async () => { if (srv) await srv.stop(); smtp?.close(); sms?.close(); await db.prisma.$disconnect(); });

test('invoice PDF: a real PDF for the office and the own salesman; others get 404', async () => {
  const c = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'PDF customer', territoryId: territory.id, trn: '100000000000003' } });
  const inv = await invoiceFor(c);
  const r = await fetch(`${srv.base}/api/invoices/${inv.id}/pdf`, { headers: { Authorization: `Bearer ${tok.SALESMAN}` } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(buf.length > 1500);
  assert.equal((await fetch(`${srv.base}/api/invoices/${inv.id}/pdf`, { headers: { Authorization: `Bearer ${tok.SALESMAN2}` } })).status, 404);
});

test('invoice email: sent over SMTP with the PDF attached, to the customer email or primary contact; logged; validation', async () => {
  const c = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Mail customer', territoryId: territory.id } });
  await db.prisma.customerContact.create({ data: { customerId: c.id, name: 'Buyer', email: 'buyer@shop.example', isPrimary: true } });
  const inv = await invoiceFor(c);
  const r = await call('POST', `/api/invoices/${inv.id}/email`, tok.SALESMAN, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.status, r.body.recipient, r.body.channel], ['SENT', 'buyer@shop.example', 'EMAIL']);
  const mail = mails[mails.length - 1];
  assert.match(mail, /To: buyer@shop\.example/);
  assert.match(mail, new RegExp(`Subject: Tax invoice ${inv.invoiceNo}`));
  assert.match(mail, /Content-Type: application\/pdf; name=.*\.pdf/);
  const other = await call('POST', `/api/invoices/${inv.id}/email`, tok.SUPERVISOR, { to: 'accounts@shop.example' });
  assert.equal(other.body.recipient, 'accounts@shop.example');
  assert.deepEqual((await call('POST', `/api/invoices/${inv.id}/email`, tok.SALESMAN, { to: 'nope' })).body.code, 'INVALID_RECIPIENT');
  assert.equal((await call('POST', `/api/invoices/${inv.id}/email`, tok.SALESMAN2, {})).status, 404);
  const noMail = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'No email', territoryId: territory.id } });
  assert.equal((await call('POST', `/api/invoices/${(await invoiceFor(noMail)).id}/email`, tok.SALESMAN, {})).body.code, 'NO_EMAIL');
  const logs = await call('GET', `/api/notification-log?relatedId=${inv.id}`, tok.AUDITOR);
  assert.equal(logs.body.logs.length, 2);
  assert.deepEqual(logs.body.readiness, { email: true, sms: true, whatsapp: false });
});

test('delivery notice: only to opted-in customers with a phone; opt-in is a manager action, audited', async () => {
  const optedOut = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Quiet', territoryId: territory.id, phone: '+971501112233' } });
  const optedIn = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Loud', territoryId: territory.id, phone: '+971 50 999 8877' } });
  assert.equal((await call('PUT', `/api/customers/${optedIn.id}/notify-opt-in`, tok.SALESMAN, { optIn: true })).status, 403);
  const opt = await call('PUT', `/api/customers/${optedIn.id}/notify-opt-in`, tok.SUPERVISOR, { optIn: true, source: 'signed form' });
  assert.equal(opt.body.notifyOptIn, true);
  const before = texts.length;
  for (const c of [optedOut, optedIn]) {
    const inv = await invoiceFor(c);
    const d = await db.prisma.delivery.create({ data: { invoiceId: inv.id } });
    const r = await call('PUT', `/api/deliveries/${d.id}/complete`, tok.SALESMAN, { signedBy: 'Store keeper' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(texts.length, before + 1, 'only the opted-in customer is messaged');
  const sent = texts[texts.length - 1];
  assert.equal(sent.auth, 'Bearer sms-token');
  assert.equal(sent.body.to, '+971509998877');
  assert.match(sent.body.text, /has been delivered and signed by Store keeper/);
  const log = await db.prisma.notificationLog.findFirst({ where: { channel: 'SMS', recipient: '+971509998877' } });
  assert.deepEqual([log.status, log.providerRef], ['SENT', `sms-${texts.length}`]);
  assert.ok(await db.prisma.auditLog.findFirst({ where: { entity: 'Customer', entityId: optedIn.id, action: 'NOTIFY_OPT_IN' } }));
});

test('without configuration nothing is sent: the attempt is logged as SKIPPED with the reason', async () => {
  const svc = require('./services/notificationService');
  const saved = { h: process.env.SMTP_HOST, s: process.env.NOTIFY_SMS_URL };
  delete process.env.SMTP_HOST; delete process.env.NOTIFY_SMS_URL;
  try {
    const e = await svc.sendEmail({ to: 'x@example.com', subject: 's', text: 't' });
    const t = await svc.sendText('SMS', { to: '+971500000000', text: 't' });
    assert.deepEqual([e.status, t.status], ['SKIPPED', 'SKIPPED']);
    assert.match(e.error, /not configured/);
  } finally { process.env.SMTP_HOST = saved.h; process.env.NOTIFY_SMS_URL = saved.s; }
});
