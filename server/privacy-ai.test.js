/**
 * UAE data rules and AI controls (2026-12-24): notices and acceptance, consent records, data requests (export, removal that keeps
 * tax records), retention, GPS only during the working day, breach register, compliance overview, e-invoice archive, signature
 * fingerprint, and the AI gateway (no mock, licence/provider/PDPL gate, redaction, logging, user confirmation) against a local
 * fake provider in both Anthropic and OpenAI-compatible formats.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

// fake AI provider (started before the API so its URL can be stored in settings)
const seen = [];
let mode = 'anthropic';
let productCode = 'X';
function answerFor(system) {
  if (/cheques/.test(system)) return { bankName: 'Emirates NBD', chequeNumber: '000123', chequeDate: '2099-01-15', amountFigures: 1250.5, amountWords: 'One thousand two hundred fifty and 50/100', payee: 'Test Trading', drawer: 'Al Noor' };
  if (/shelves/.test(system)) return { products: [{ itemCode: productCode, name: 'Water', facings: 12 }, { name: 'Something unknown', facings: 3 }], competitorFacings: 8, emptySlots: 2 };
  return { lines: [{ itemCode: productCode, name: 'water', quantity: 5, unit: 'carton' }, { name: 'Mystery biscuits', quantity: 2 }], customerName: 'Al Noor', reference: 'LPO-77' };
}
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const j = JSON.parse(body || '{}');
    seen.push({ path: req.url, headers: req.headers, body: j });
    const system = j.system || (j.messages || []).find((m) => m.role === 'system')?.content || '';
    const text = `Here you go: ${JSON.stringify(answerFor(system))}`;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/messages') return res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
    if (req.url === '/chat/completions') return res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
    res.statusCode = 404; res.end('{}');
  });
});

process.env.AI_API_KEY = 'test-ai-key-123';
const db = require('./database');
const privacy = require('./services/privacyService');
const ai = require('./services/aiService');
const { signedDocumentHash } = require('./services/fieldEvidenceService');
const { startApi, caller, login } = require('./test-api');

const run = `pa${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; let fakeUrl; const tok = {}; const u = {}; let territory;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const PDF = Buffer.from('%PDF-1.4\n%fake\n');
async function upload(pathname, token, field, buf, type, name = 'f') {
  const fd = new FormData();
  fd.append(field, new Blob([buf], { type }), name);
  const r = await fetch(srv.base + pathname, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Mobile-Client': 'vansales-native' }, body: fd });
  let body = null; try { body = await r.json(); } catch { /* none */ }
  return { status: r.status, body };
}

test.before(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
  await db.initializeData();
  territory = await db.prisma.territory.create({ data: { name: uniq('T') } });
  for (const role of ['ADMIN', 'SUPERVISOR', 'SALESMAN', 'ACCOUNTANT']) {
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const row = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `PA ${role}`, role, ...(role === 'SALESMAN' ? { territoryId: territory.id } : {}) } });
    u[role] = { id: row.id, email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of Object.keys(u)) tok[role] = await login(call, u[role].email, u[role].password);
});
test.after(async () => { if (srv) await srv.stop(); fake.close(); await db.prisma.$disconnect(); });

/* ------------------------------------------------------------- privacy */

test('privacy notice: per-role audience, version check, re-acceptance after a change; Arabic text present', async () => {
  const n1 = await call('GET', '/api/privacy/notice', tok.SALESMAN);
  assert.equal(n1.status, 200, JSON.stringify(n1.body));
  assert.equal(n1.body.notice.audience, 'SALESMAN'); assert.equal(n1.body.accepted, false);
  assert.match(n1.body.notice.en, /only between Day Start and Day End/); assert.match(n1.body.notice.ar, /بدء اليوم/);
  assert.equal((await call('POST', '/api/privacy/accept', tok.SALESMAN, { version: 99 })).body.code, 'NOTICE_VERSION_CHANGED');
  assert.equal((await call('POST', '/api/privacy/accept', tok.SALESMAN, { version: n1.body.notice.version, language: 'ar', channel: 'MOBILE' })).status, 200);
  assert.equal((await call('GET', '/api/privacy/notice', tok.SALESMAN)).body.accepted, true);
  assert.equal((await call('GET', '/api/privacy/notice', tok.SUPERVISOR)).body.notice.audience, 'STAFF');
  assert.equal((await call('PUT', '/api/privacy/notices', tok.SUPERVISOR, { contactEmail: 'dpo@example.com' })).status, 403);
  assert.equal((await call('PUT', '/api/privacy/notices', tok.ADMIN, { texts: { SALESMAN: { en: 'too short' } } })).status, 400);
  const upd = await call('PUT', '/api/privacy/notices', tok.ADMIN, { contactEmail: 'dpo@example.com' });
  assert.equal(upd.status, 200, JSON.stringify(upd.body)); assert.equal(upd.body.version, n1.body.notice.version + 1);
  const n2 = await call('GET', '/api/privacy/notice', tok.SALESMAN);
  assert.equal(n2.body.accepted, false, 'a changed notice must be accepted again'); assert.match(n2.body.notice.en, /dpo@example\.com/);
});

test('consent history is recorded when notification opt-in changes', async () => {
  const c = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('Cust'), territoryId: territory.id } });
  await call('PUT', `/api/customers/${c.id}/notify-opt-in`, tok.SUPERVISOR, { optIn: true, method: 'PHONE', note: 'Owner agreed by phone' });
  await call('PUT', `/api/customers/${c.id}/notify-opt-in`, tok.SUPERVISOR, { optIn: false });
  const h = await call('GET', `/api/privacy/consents?subjectType=CUSTOMER&subjectId=${c.id}`, tok.SUPERVISOR);
  assert.deepEqual(h.body.map((r) => `${r.purpose}:${r.granted}:${r.method}`), ['DELIVERY_NOTICES:true:PHONE', 'DELIVERY_NOTICES:false:WEB_FORM']);
});

test('data requests: access export; deletion keeps business and tax records; user removal; last admin protected', async () => {
  const c = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Al Noor Grocery LLC', trn: '100200300400003', firstName: 'Hassan', lastName: 'Ali', phone: '0501234567', email: 'hassan@example.com', territoryId: territory.id } });
  await db.prisma.customerContact.create({ data: { customerId: c.id, name: 'Hassan Ali', phone: '0501234567' } });
  const p = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('Prod'), price: 10 } });
  await db.prisma.vanStock.create({ data: { salesmanId: u.SALESMAN.id, productId: p.id, batchKey: 'NO_BATCH', quantity: 100 } });
  const order = await require('./services/orderService').createOrder({ customer_id: c.id, status: 'CONFIRMED', order_items: [{ product_id: p.id, quantity: 1, unit_price: 10 }] }, { userId: u.SALESMAN.id, role: 'SALESMAN' }, { isOfflineSync: true });
  const inv = await require('./services/invoiceService').createInvoiceForOrder(order.id);

  const access = await call('POST', '/api/privacy/requests', tok.ADMIN, { kind: 'ACCESS', subjectType: 'CUSTOMER', subjectId: c.id, requesterName: 'Hassan Ali' });
  assert.equal(access.status, 201, JSON.stringify(access.body));
  assert.ok(new Date(access.body.dueAt) - new Date(access.body.receivedAt) >= 29 * 86400000, '30-day target');
  const done = await call('POST', `/api/privacy/requests/${access.body.id}/complete`, tok.ADMIN, {});
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.export.data.customer.firstName, 'Hassan'); assert.equal(done.body.export.data.contacts.length, 1); assert.equal(done.body.export.data.invoices.length, 1);
  assert.equal((await call('POST', `/api/privacy/requests/${access.body.id}/complete`, tok.ADMIN, {})).body.code, 'NOT_OPEN');

  const del = await call('POST', '/api/privacy/requests', tok.ADMIN, { kind: 'DELETION', subjectType: 'CUSTOMER', subjectId: c.id });
  const delDone = await call('POST', `/api/privacy/requests/${del.body.id}/complete`, tok.ADMIN, {});
  assert.equal(delDone.status, 200, JSON.stringify(delDone.body));
  const after = await db.prisma.customer.findUnique({ where: { id: c.id } });
  assert.deepEqual([after.firstName, after.lastName, after.phone, after.email], [null, null, null, null]);
  assert.deepEqual([after.name, after.trn], ['Al Noor Grocery LLC', '100200300400003'], 'business name and TRN stay for tax invoices');
  assert.equal(await db.prisma.customerContact.count({ where: { customerId: c.id } }), 0);
  assert.ok(await db.prisma.invoice.findUnique({ where: { id: inv.id } }), 'the tax invoice is kept');

  const temp = await db.prisma.user.create({ data: { email: `${uniq('gone')}@example.com`, password: 'x', name: 'Leaving Rep', role: 'SALESMAN' } });
  await db.prisma.locationLog.create({ data: { userId: temp.id, latitude: 25.2, longitude: 55.3 } });
  const ur = await call('POST', '/api/privacy/requests', tok.ADMIN, { kind: 'DELETION', subjectType: 'USER', subjectId: temp.id });
  await call('POST', `/api/privacy/requests/${ur.body.id}/complete`, tok.ADMIN, {});
  const gone = await db.prisma.user.findUnique({ where: { id: temp.id } });
  assert.match(gone.name, /^Former user /); assert.ok(gone.deletedAt); assert.match(gone.email, /@invalid\.local$/);
  assert.equal(await db.prisma.locationLog.count({ where: { userId: temp.id } }), 0);
  await assert.rejects(privacy.anonymiseSubject('USER', u.ADMIN.id, { userId: u.ADMIN.id }), /own account/);
  assert.equal((await call('POST', '/api/privacy/requests', tok.SUPERVISOR, { kind: 'ACCESS', subjectType: 'CUSTOMER', subjectId: c.id })).status, 403);
  assert.equal((await call('POST', '/api/privacy/requests', tok.ADMIN, { kind: 'ACCESS', subjectType: 'CUSTOMER', subjectId: '00000000-0000-0000-0000-000000000000' })).status, 404);
});

test('GPS only during the working day; retention deletes old personal data but never tax records', async () => {
  const pos = (ts) => call('POST', '/api/tracking/location', tok.SALESMAN, { latitude: 25.2, longitude: 55.3, timestamp: ts });
  const outside = await pos(new Date().toISOString());
  assert.equal(outside.body.stored, false); assert.equal(outside.body.reason, 'OUTSIDE_WORKING_DAY');
  await db.prisma.shift.create({ data: { salesmanId: u.SALESMAN.id, status: 'ACTIVE', startTime: new Date(Date.now() - 3600000) } });
  const inside = await pos(new Date().toISOString());
  assert.equal(inside.body.success, true); assert.notEqual(inside.body.stored, false);

  const old = new Date(Date.now() - 200 * 86400000);
  await db.prisma.locationLog.create({ data: { userId: u.SALESMAN.id, latitude: 25.1, longitude: 55.1, timestamp: old } });
  const invoicesBefore = await db.prisma.invoice.count();
  const dry = await call('POST', '/api/privacy/retention/run', tok.ADMIN, { dryRun: true });
  assert.equal(dry.status, 200, JSON.stringify(dry.body));
  assert.equal(dry.body.locationLogDays.deleted, 1); assert.equal(dry.body.locationLogDays.dryRun, true);
  assert.equal(await db.prisma.locationLog.count({ where: { userId: u.SALESMAN.id, timestamp: { lt: new Date(Date.now() - 100 * 86400000) } } }), 1, 'dry run deletes nothing');
  const real = await privacy.runRetention({ dryRun: false });
  assert.equal(real.locationLogDays.deleted, 1);
  assert.equal(await db.prisma.locationLog.count({ where: { userId: u.SALESMAN.id } }), 1, 'recent working-day point kept');
  assert.equal(await db.prisma.invoice.count(), invoicesBefore, 'invoices untouched');
  assert.equal((await call('PUT', '/api/privacy/retention', tok.ADMIN, { locationLogDays: 5 })).status, 400, 'minimum 30 days');
  assert.equal((await call('PUT', '/api/privacy/retention', tok.ADMIN, { invoiceDays: 30 })).status, 400, 'tax records are not configurable');
});

test('breach register and compliance overview warnings', async () => {
  assert.equal((await call('POST', '/api/privacy/breaches', tok.ADMIN, { title: 'x' })).status, 400);
  const b = await call('POST', '/api/privacy/breaches', tok.ADMIN, { title: 'Lost phone', description: 'Salesman phone lost in Deira', detectedAt: new Date().toISOString(), dataCategories: ['customer contacts'], affectedCount: 40, riskLevel: 'MEDIUM' });
  assert.equal(b.status, 201, JSON.stringify(b.body));
  const closed = await call('PUT', `/api/privacy/breaches/${b.body.id}`, tok.ADMIN, { status: 'CLOSED', officeNotifiedAt: new Date().toISOString() });
  assert.equal(closed.body.status, 'CLOSED'); assert.ok(closed.body.closedAt);
  const inv = await call('GET', '/api/privacy/inventory', tok.ADMIN);
  assert.ok(inv.body.customers >= 1);
  let ov = (await call('GET', '/api/privacy/overview', tok.ADMIN)).body;
  assert.ok(ov.warnings.some((w) => /Hosting location is not recorded/.test(w)));
  assert.equal((await call('PUT', '/api/privacy/data-location', tok.ADMIN, { hostingCountry: 'UAE' })).status, 400, '2-letter code');
  await call('PUT', '/api/privacy/data-location', tok.ADMIN, { hostingCountry: 'AE', backupCountry: 'DE', hostingProvider: 'Local DC' });
  ov = (await call('GET', '/api/privacy/overview', tok.ADMIN)).body;
  assert.ok(!ov.warnings.some((w) => /Hosting location/.test(w))); assert.ok(ov.warnings.some((w) => /Backups are stored outside the UAE/.test(w)));
});

test('e-invoice archive export is a ZIP with an index; signature fingerprint changes when the invoice changes', async () => {
  await db.prisma.eInvoiceLog.create({ data: { uuid: crypto.randomUUID(), hash: 'h1', prevHash: '0', status: 'SUBMITTED', xmlContent: '<Invoice>1</Invoice>', documentType: 'INVOICE' } });
  const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10);
  const r = await fetch(`${srv.base}/api/einvoicing/archive?from=${today}&to=${today}`, { headers: { Authorization: `Bearer ${tok.ACCOUNTANT}` } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/zip');
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.readUInt32LE(0), 0x04034b50); assert.ok(buf.includes(Buffer.from('index.csv')));
  assert.equal((await call('GET', '/api/einvoicing/archive?from=2026-12-31&to=2026-01-01', tok.ACCOUNTANT)).status, 400);
  const inv = { invoiceNo: 'INV-1', createdAt: '2026-12-24T08:00:00Z', subtotal: 100, taxTotal: 5, grandTotal: 105, invoiceItems: [{ productId: 'p', qty: 2, price: 50, total: 100 }] };
  const h1 = signedDocumentHash(inv);
  assert.match(h1, /^[0-9a-f]{64}$/); assert.equal(signedDocumentHash({ ...inv }), h1);
  assert.notEqual(signedDocumentHash({ ...inv, grandTotal: 106 }), h1);
});

/* ------------------------------------------------------------------ AI */

test('AI: no mock - not configured means 503; PDPL facts required; key never accepted from the browser', async () => {
  assert.equal(ai.redact('call 050 123 4567 or +971 50 123 4567, hassan@example.com, 784-1987-1234567-1, AE07 0331 2345 6789 0123 456'), 'call [phone] or [phone], [email], [emirates-id], [iban]');
  const st = await call('GET', '/api/ai/status', tok.SALESMAN);
  assert.equal(st.status, 200); assert.equal(st.body.features.ORDER_FROM_TEXT.ready, false);
  const none = await call('POST', '/api/ai/order-from-text', tok.SALESMAN, { text: '5 cartons water' });
  assert.equal(none.status, 503); assert.equal(none.body.code, 'AI_NOT_CONFIGURED');
  const shelf = await upload('/api/ai/analyze-shelf', tok.SALESMAN, 'photo', PNG, 'image/png', 'shelf.png');
  assert.equal(shelf.status, 503, JSON.stringify(shelf.body)); assert.equal(shelf.body.code, 'AI_NOT_CONFIGURED', 'no random results any more');
  assert.equal((await call('PUT', '/api/settings/ai', tok.ADMIN, { apiKey: 'sk-from-browser' })).status, 400);
  assert.equal((await call('PUT', '/api/settings/ai', tok.ADMIN, { provider: 'MOCK' })).status, 400);
  await call('PUT', '/api/settings/ai', tok.ADMIN, { provider: 'ANTHROPIC', model: 'claude-test', modelUrl: fakeUrl });
  const noFacts = await call('POST', '/api/ai/order-from-text', tok.SALESMAN, { text: '5 cartons water' });
  assert.equal(noFacts.status, 409); assert.equal(noFacts.body.code, 'AI_COMPLIANCE_INCOMPLETE');
  const outside = await call('PUT', '/api/settings/ai', tok.ADMIN, { dataLocation: 'OUTSIDE_UAE', noTrainingConfirmed: true, enabledFeatures: ['ORDER_FROM_TEXT'] });
  assert.equal(outside.status, 400); assert.match(outside.body.error, /legal basis/);
  const ok = await call('PUT', '/api/settings/ai', tok.ADMIN, { dataLocation: 'UAE', noTrainingConfirmed: true, enabledFeatures: ['ORDER_FROM_TEXT', 'ORDER_FROM_DOCUMENT', 'CHEQUE_READING'] });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.hasApiKey, true); assert.ok(ok.body.confirmedAt);
  assert.equal(ok.body.features.SHELF_RECOGNITION.ready, false, 'shelf recognition still switched off');
  const blocked = await db.prisma.aiCallLog.count({ where: { status: 'BLOCKED' } });
  assert.ok(blocked >= 2, 'blocked attempts are logged');
});

test('AI order from text: catalogue match, redaction, unmatched line kept for the user, logged, decision recorded', async () => {
  const p = await db.prisma.product.create({ data: { itemCode: uniq('WTR'), name: 'Al Ain Water 1.5L', price: 12 } });
  productCode = p.itemCode;
  const r = await call('POST', '/api/ai/order-from-text', tok.SALESMAN, { text: '5 cartons al ain water, 2 mystery biscuits. call me 0501234567' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.requiresConfirmation, true); assert.equal(r.body.dataLocation, 'UAE');
  assert.deepEqual(r.body.lines.map((l) => [l.productId, l.quantity, l.unit]), [[p.id, 5, 'carton'], [null, 2, null]]);
  assert.equal(r.body.unmatched, 1);
  const sent = seen[seen.length - 1];
  assert.equal(sent.path, '/v1/messages'); assert.equal(sent.headers['x-api-key'], 'test-ai-key-123');
  const sentText = JSON.stringify(sent.body);
  assert.ok(!sentText.includes('0501234567') && sentText.includes('[phone]'), 'phone number removed before sending');
  const log = await db.prisma.aiCallLog.findUnique({ where: { id: r.body.aiCallId } });
  assert.equal(log.status, 'OK'); assert.equal(log.provider, 'ANTHROPIC'); assert.match(log.inputSummary, /^text \d+ chars/);
  assert.equal((await call('POST', `/api/ai/calls/${r.body.aiCallId}/decision`, tok.SALESMAN, { accepted: true })).body.accepted, true);
  assert.equal((await call('GET', '/api/ai/calls', tok.SALESMAN)).status, 403);
  assert.ok((await call('GET', '/api/ai/calls', tok.ADMIN)).body.some((c) => c.id === r.body.aiCallId));
});

test('AI document order (PDF via Anthropic, refused by OpenAI-compatible), cheque reading, shelf recognition with confirmation', async () => {
  const doc = await upload('/api/ai/order-from-document', tok.SUPERVISOR, 'file', PDF, 'application/pdf', 'lpo.pdf');
  assert.equal(doc.status, 200, JSON.stringify(doc.body)); assert.equal(doc.body.reference, 'LPO-77');
  assert.ok(JSON.stringify(seen[seen.length - 1].body).includes('"type":"document"'));
  assert.equal((await upload('/api/ai/order-from-document', tok.SUPERVISOR, 'file', Buffer.from('not a pdf'), 'application/pdf')).body.code, 'FILE_REQUIRED');

  const ch = await upload('/api/ai/read-cheque', tok.SALESMAN, 'file', PNG, 'image/png', 'cheque.png');
  assert.equal(ch.status, 200, JSON.stringify(ch.body));
  assert.deepEqual([ch.body.chequeNumber, ch.body.amount, ch.body.chequeDate], ['000123', 1250.5, '2099-01-15']);
  assert.ok(ch.body.warnings.includes('Post-dated cheque'));

  assert.equal((await upload('/api/ai/analyze-shelf', tok.SALESMAN, 'photo', PNG, 'image/png')).body.code, 'AI_FEATURE_OFF');
  await call('PUT', '/api/settings/ai', tok.ADMIN, { enabledFeatures: ['ORDER_FROM_TEXT', 'ORDER_FROM_DOCUMENT', 'CHEQUE_READING', 'SHELF_RECOGNITION'] });
  const sh = await upload('/api/ai/analyze-shelf', tok.SALESMAN, 'photo', PNG, 'image/png', 'shelf.png');
  assert.equal(sh.status, 200, JSON.stringify(sh.body));
  assert.equal(sh.body.ownFacings, 12); assert.equal(sh.body.competitorFacings, 8); assert.equal(sh.body.shareOfShelfPercent, 60);
  assert.equal((await db.prisma.shelfAnalysis.findUnique({ where: { id: sh.body.analysisId } })).status, 'AI_SUGGESTED');
  const conf = await call('POST', `/api/ai/shelf-analyses/${sh.body.analysisId}/confirm`, tok.SALESMAN, { products: [{ productId: sh.body.products[0].productId, facings: 10 }] });
  assert.equal(conf.body.status, 'CONFIRMED'); assert.equal(conf.body.corrected, true);
  assert.equal((await db.prisma.aiCallLog.findUnique({ where: { id: sh.body.aiCallId } })).accepted, false, 'a correction is recorded as not accepted as-is');

  mode = 'openai';
  await call('PUT', '/api/settings/ai', tok.ADMIN, { provider: 'OPENAI_COMPATIBLE', modelUrl: fakeUrl, model: 'gpt-test' });
  const t = await call('POST', '/api/ai/order-from-text', tok.SALESMAN, { text: '5 cartons water' });
  assert.equal(t.status, 200, JSON.stringify(t.body)); assert.equal(seen[seen.length - 1].path, '/chat/completions');
  assert.equal(seen[seen.length - 1].headers.authorization, 'Bearer test-ai-key-123');
  const pdf = await upload('/api/ai/order-from-document', tok.SUPERVISOR, 'file', PDF, 'application/pdf', 'lpo.pdf');
  assert.equal(pdf.status, 415); assert.equal(pdf.body.code, 'AI_PDF_UNSUPPORTED');
});
