/**
 * M4.4.5B (test-first): safe single-invoice collection entry and sync safety, mobile side.
 * The mobile app has no UI test runner. These tests therefore (1) EXECUTE the pure TypeScript logic (collectionEntry.ts and the
 * classifier / message methods extracted from syncEngine.ts) and (2) statically guard the source of the creation screen and the
 * sync engine. They prove what the code contains and computes, not what an emulator shows (see the manual checklist).
 * No database is used by this file.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8').replace(/\r/g, '');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const between = (text, from, to) => { const a = text.indexOf(from); assert.ok(a >= 0, `"${from}" not found`); const b = text.indexOf(to, a + from.length); assert.ok(b > a, `"${to}" not found after "${from}"`); return text.slice(a, b); };
const transpile = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
const load = (...p) => { const ctx = { exports: {}, module: { exports: {} } }; vm.runInNewContext(transpile(read(...p)), ctx); return ctx.exports; };
const engine = read('services', 'syncEngine.ts');
const engineCode = stripComments(engine);
const screen = stripComments(read('screens', 'collections', 'NewCollectionScreen.tsx'));

/* ======================= B1: amount validation ======================= */
const entry = () => load('services', 'collectionEntry.ts');
const plain = (x) => JSON.parse(JSON.stringify(x)); // values built inside the vm have another realm's Array prototype; compare plain copies

test('B1 amount: a valid amount up to the outstanding balance is accepted exactly as typed (no rounding, no clipping)', () => {
  const { validateCollectionAmount: v } = entry();
  for (const [raw, outstanding, amount] of [['10', 100, 10], ['10.5', 100, 10.5], ['10.05', 100, 10.05], ['0.01', 100, 0.01], ['100', 100, 100], ['100.00', 100, 100], [' 60.25 ', 60.25, 60.25], ['0.1', 0.3, 0.1], ['0.3', 0.3, 0.3]]) {
    const r = v(raw, outstanding); assert.equal(r.ok, true, `${raw} vs ${outstanding}: ${JSON.stringify(r)}`); assert.equal(r.amount, amount, raw);
  }
});

test('B1 amount: required, numeric, positive', () => {
  const { validateCollectionAmount: v } = entry();
  for (const [raw, code] of [['', 'REQUIRED'], ['   ', 'REQUIRED'], ['abc', 'FORMAT'], ['1e2', 'FORMAT'], ['-5', 'FORMAT'], ['+5', 'FORMAT'], ['1,5', 'FORMAT'], ['1.2.3', 'FORMAT'], ['.5', 'FORMAT'], ['5.', 'FORMAT'], ['12 3', 'FORMAT'], ['0', 'NOT_POSITIVE'], ['0.00', 'NOT_POSITIVE'], ['000', 'NOT_POSITIVE']]) {
    const r = v(raw, 100); assert.equal(r.ok, false, `"${raw}" must be refused`); assert.equal(r.code, code, `"${raw}": ${JSON.stringify(r)}`); assert.ok(r.error && r.error.length > 10, 'a readable message');
  }
});

test('B1 amount: at most two decimal places; excess precision is REJECTED, never rounded (the server would silently turn 10.005 into 10.01)', () => {
  const { validateCollectionAmount: v } = entry();
  for (const raw of ['10.005', '10.001', '0.001', '99.999', '1.234', '10.0000']) { const r = v(raw, 100); assert.equal(r.ok, false, raw); assert.equal(r.code, 'PRECISION', raw); assert.equal(r.amount, undefined, 'no amount is produced for a rejected entry'); assert.match(r.error, /2 decimal/i); }
});

test('B1 amount: an amount above the outstanding balance is rejected, one fil above is rejected, exactly the balance is accepted, and the message names the balance', () => {
  const { validateCollectionAmount: v } = entry();
  const over = v('100.01', 100); assert.deepEqual([over.ok, over.code], [false, 'EXCEEDS_OUTSTANDING']); assert.match(over.error, /100\.00/);
  assert.equal(v('1000', 100).code, 'EXCEEDS_OUTSTANDING'); assert.equal(v('60.26', 60.25).code, 'EXCEEDS_OUTSTANDING');
  assert.equal(v('60.25', 60.25).ok, true);
  assert.equal(v('0.31', 0.3).code, 'EXCEEDS_OUTSTANDING', 'float noise cannot let 0.31 through 0.30');
  assert.equal(v('0.3', 0.1 + 0.2).ok, true, 'float noise in the balance (0.30000000000000004) must not reject exactly 0.30');
  assert.equal(v('50', '50').ok, true, 'a balance delivered as a string is normalised');
  assert.equal(v('50.01', '50').code, 'EXCEEDS_OUTSTANDING');
});

test('B1 amount: with no selected invoice (or a missing balance) nothing can be submitted', () => {
  const { validateCollectionAmount: v } = entry();
  for (const out of [null, undefined, NaN, '', 'x']) { const r = v('10', out); assert.equal(r.ok, false); assert.equal(r.code, 'NO_INVOICE'); }
  assert.equal(v('', null).code, 'REQUIRED', 'syntax errors are reported first');
});

/* ======================= B1: which invoices can be chosen ======================= */
test('B1 invoices: only open invoices with a positive outstanding balance are selectable; PAID, CANCELLED, zero and malformed rows are excluded; balances are normalised to numbers', () => {
  const { selectableInvoices: sel } = entry();
  const statement = { openInvoices: [
    { id: 'a', invoiceNo: 'INV-1', outstanding: 100, status: 'OPEN', grandTotal: 100 },
    { id: 'b', invoiceNo: 'INV-2', outstanding: '60.50', status: 'PARTIALLY_PAID', grandTotal: '100' },
    { id: 'c', invoiceNo: 'INV-3', outstanding: 0, status: 'PAID' },
    { id: 'd', invoiceNo: 'INV-4', outstanding: 25, status: 'PAID' },
    { id: 'e', invoiceNo: 'INV-5', outstanding: 30, status: 'CANCELLED' },
    { id: 'f', invoiceNo: 'INV-6', outstanding: 0, status: 'OPEN' },
    { id: 'g', invoiceNo: 'INV-7', outstanding: -5, status: 'OPEN' },
    { id: 'h', invoiceNo: 'INV-8', outstanding: 'abc', status: 'OPEN' },
    { id: '', invoiceNo: 'INV-9', outstanding: 10, status: 'OPEN' },
    { invoiceNo: 'INV-10', outstanding: 10, status: 'OPEN' },
    { id: 'i', invoiceNo: 'INV-11', outstanding: 0.004, status: 'OPEN' },
    { id: 'j', invoiceNo: 'INV-12', outstanding: 12, status: 'open' }
  ] };
  const got = plain(sel(statement)); assert.deepEqual(got.map((i) => i.id), ['a', 'b', 'j']);
  assert.deepEqual(got.map((i) => i.outstanding), [100, 60.5, 12]); assert.equal(typeof got[1].outstanding, 'number');
  assert.deepEqual(got.map((i) => i.invoiceNo), ['INV-1', 'INV-2', 'INV-12']);
  for (const bad of [null, undefined, {}, { openInvoices: null }, { openInvoices: 'x' }]) assert.deepEqual(plain(sel(bad)), [], JSON.stringify(bad));
});

/* ======================= B1: fresh / cached / stale ======================= */
test('B1 statement freshness: fresh data says so; an offline copy says it may be out of date and that the server decides; a copy over a day old is flagged stale', () => {
  const { describeStatementFreshness: d } = entry(); const now = Date.parse('2026-11-20T12:00:00Z');
  const fresh = d({ cached: false, asOf: '2026-11-20T11:59:00Z' }, now); assert.equal(fresh.kind, 'fresh'); assert.equal(fresh.advisory, false); assert.match(fresh.text, /2026-11-20 11:59/);
  const cached = d({ cached: true, asOf: '2026-11-20T08:00:00Z' }, now); assert.equal(cached.kind, 'cached'); assert.equal(cached.advisory, true);
  assert.match(cached.text, /offline/i); assert.match(cached.text, /out of date|changed/i); assert.match(cached.text, /server/i); assert.match(cached.text, /2026-11-20 08:00/);
  const stale = d({ cached: true, asOf: '2026-11-18T08:00:00Z' }, now); assert.equal(stale.kind, 'stale'); assert.equal(stale.advisory, true); assert.match(stale.text, /more than a day|over a day/i);
  const unknown = d({ cached: true, asOf: null }, now); assert.equal(unknown.kind, 'unknown'); assert.equal(unknown.advisory, true); assert.match(unknown.text, /time unknown|unknown/i);
  assert.equal(d({ cached: true, asOf: 'not a date' }, now).kind, 'unknown');
});

/* ======================= B1: the creation screen ======================= */
test('B1 screen: the invoice and customer can only be CHOSEN (no free-text id fields); open invoices come from the customer statement; the old all-invoices list is gone', () => {
  assert.doesNotMatch(screen, /<TextInput[^>]*value=\{invoiceId\}/); assert.doesNotMatch(screen, /<TextInput[^>]*value=\{customerId\}/);
  assert.doesNotMatch(screen, /onChangeText=\{setInvoiceId\}/); assert.doesNotMatch(screen, /onChangeText=\{setCustomerId\}/);
  assert.doesNotMatch(screen, /fieldDataSource\.getInvoices|\/mobile\/invoices/);
  assert.match(screen, /creditAPI\.getStatement\(/); assert.match(screen, /selectableInvoices\(/);
  assert.match(screen, /getServerRef\(/, 'a customer that has not synchronised cannot be used');
  assert.match(screen, /from '\.\.\/\.\.\/services\/collectionEntry'/);
});

test('B1 screen: the amount is validated by validateCollectionAmount against the selected invoice outstanding; an invalid entry blocks the Save button and cannot be submitted; nothing is rounded', () => {
  assert.match(screen, /validateCollectionAmount\(amount, selectedInvoice\?\.outstanding\)/);
  assert.match(screen, /disabled=\{saving \|\| !canSubmit\}/);
  assert.match(screen, /if \(!check\.ok\)/); assert.match(screen, /testID="amount-error"/);
  assert.match(screen, /amount: check\.amount/, 'the validated amount is what is queued');
  assert.doesNotMatch(screen, /parseFloat|Math\.round|Math\.min\(|Math\.floor|Number\(amount\)/);
});

test('B1 screen: fresh vs cached statement is shown to the user, advisory (cached/stale) is visible, and the server stays authoritative', () => {
  assert.match(screen, /describeStatementFreshness\(/); assert.match(screen, /testID="statement-freshness"/);
  assert.match(screen, /freshness\.advisory/);
  assert.match(screen, /testID="no-invoices"/, 'a clear state when there is nothing to collect');
});

test('B1 screen: the single-invoice workflow and the stable request id are preserved (same create call, same keys, one-tap guard, CHEQUE untouched)', () => {
  const call = between(screen, 'collectionsAPI.create({', '});');
  const keys = [...call.matchAll(/^\s+([A-Za-z_]+)\s*(?::|,\s*$)/gm)].map((m) => m[1]);
  assert.deepEqual(keys, ['invoiceId', 'customerId', 'amount', 'method', 'referenceNumber', 'notes', 'collectedAt']);
  assert.doesNotMatch(screen, /allocations|allow_on_account|auto_allocate|clientRequestId/, 'no multi-invoice/on-account and no second key from the screen');
  assert.match(screen, /submitting\.current/, 'a second tap cannot create a second collection while one is being saved');
  // 2026-12-24 (competitor coverage): VOUCHER was added deliberately (voucher number required; own settlement bucket); the list is
  // still pinned exactly so any other change, including to CHEQUE, fails here.
  assert.match(screen, /const METHODS = \['CASH', 'CHEQUE', 'BANK_TRANSFER', 'CARD', 'VOUCHER'\];/, 'method list (and so the CHEQUE contract) unchanged except the added VOUCHER');
  assert.doesNotMatch(screen, /pdc|deposit|verify/i);
});

test('B2 screen: the UI never claims a server-confirmed save for work that is only queued on the device', () => {
  assert.doesNotMatch(screen, /Collection saved/);
  assert.match(screen, /Saved on this device/); assert.match(screen, /not yet confirmed by the server/i);
  assert.match(screen, /result\?\.offline/, 'the wording depends on whether the request was only queued');
});

/* ======================= B2: classification (real code extracted from syncEngine.ts) ======================= */
function engineMethods(names) {
  const bodies = names.map((n) => { const m = engine.match(new RegExp(`    private ${n}\\([\\s\\S]*?\\n    \\}\\n`)); assert.ok(m, `${n} found in syncEngine.ts`); return m[0]; });
  const consts = [...engine.matchAll(/^const (MAX_RETRIES|BASE_RETRY_DELAY_MS|MAX_RETRY_DELAY_MS) = ([^;]*);/gm)].map((m) => `const ${m[1]} = ${m[2]};`).join('\n');
  const ctx = { exports: {} }; vm.runInNewContext(transpile(`${consts}\nclass Engine {\n${bodies.join('\n')}\n}\nexports.Engine = Engine; exports.consts = { MAX_RETRIES, BASE_RETRY_DELAY_MS, MAX_RETRY_DELAY_MS };`), ctx);
  return { engine: new ctx.exports.Engine(), consts: ctx.exports.consts };
}
const classifier = () => { const { engine: e } = engineMethods(['isNetworkOrTransientError', 'isBusinessConflict']); return { conflict: (x) => e.isBusinessConflict(x), transient: (x) => e.isNetworkOrTransientError(x) }; };

test('B2 classification: ONLY the exact code IDEMPOTENCY_IN_PROGRESS is transient (retryable, not a conflict), wherever the code is carried', () => {
  const c = classifier();
  for (const e of [{ status: 409, code: 'IDEMPOTENCY_IN_PROGRESS' }, { status: 409, details: { code: 'IDEMPOTENCY_IN_PROGRESS' } }, { code: 'IDEMPOTENCY_IN_PROGRESS' }]) {
    assert.equal(c.conflict(e), false, `not a conflict: ${JSON.stringify(e)}`); assert.equal(c.transient(e), true, `transient: ${JSON.stringify(e)}`);
  }
});

test('B2 classification: every other 409 and every genuine business conflict stays terminal, including near-miss codes and message-only matches', () => {
  const c = classifier();
  for (const e of [
    { status: 409, code: 'DUPLICATE_PAYMENT' }, { status: 409, code: 'INVOICE_ALREADY_SETTLED' }, { status: 409, code: 'UNALLOCATED_REMAINDER' }, { status: 409, code: 'IDEMPOTENCY_KEY_REUSED' },
    { status: 409, code: 'INVALID_STATE' }, { status: 409 }, { status: 409, code: 'IDEMPOTENCY_IN_PROGRESS_X' }, { status: 409, code: 'idempotency_in_progress' }, { status: 409, code: 'IDEMPOTENCY' },
    { status: 409, message: 'Request is already being processed' }, { status: 409, code: 'COLLECTION_SETTLED' },
    { status: 400, code: 'ALLOCATION_EXCEEDS_RECEIPT' }, { status: 400, code: 'INVALID_ALLOCATION' }, { status: 400, code: 'PDC_REQUIRED' }, { status: 404, code: 'INVOICE_NOT_FOUND' }, { status: 404, code: 'CUSTOMER_NOT_FOUND' }, { status: 422 }
  ]) { assert.equal(c.conflict(e), true, `terminal: ${JSON.stringify(e)}`); assert.equal(c.transient(e), false, `not transient: ${JSON.stringify(e)}`); }
  for (const e of [{ status: 500 }, { status: 503 }, { message: 'Network request failed' }]) assert.equal(c.conflict(e), false);
});

test('B2 retry policy is bounded: 5 automatic attempts, exponential delay from 30 s capped at 30 min, then the item is left (not retried) until the user presses Retry', () => {
  const { engine: e, consts } = engineMethods(['getRetryDelayMs']);
  assert.equal(consts.MAX_RETRIES, 5); assert.equal(consts.BASE_RETRY_DELAY_MS, 30000); assert.equal(consts.MAX_RETRY_DELAY_MS, 1800000);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => e.getRetryDelayMs(n)), [30000, 60000, 120000, 240000, 480000]); assert.equal(e.getRetryDelayMs(50), 1800000);
  const pick = between(engine, 'private async getProcessableQueueItems()', 'private parsePayload(');
  assert.match(pick, /item\.retryCount < MAX_RETRIES/, 'exhausted items are not auto-retried');
  assert.match(engine, /const exhausted = retryCount >= MAX_RETRIES;/);
  assert.match(engine, /const nextRetryAt = \(exhausted \|\| isConflict\) \? undefined : Date\.now\(\) \+ this\.getRetryDelayMs\(retryCount\);/);
  const manual = between(engine, 'async retryQueueItem(id: string)', 'async discardQueueItem(');
  assert.match(manual, /entry\.status = 'pending'/); assert.doesNotMatch(manual, /payload|clientRequestId/, 'the manual retry never touches the payload or the key');
});

test('B2 a retry never changes the queued payload or the request id: the failure branch writes only status, retry counters and the error text; the request is rebuilt from the stored item', () => {
  const failure = between(engine, 'const isConflict = this.isBusinessConflict(error);', '    /**\n     * Execute HTTP sync operation.');
  assert.doesNotMatch(failure, /\.payload\s*=|clientRequestId\s*=|createClientRequestId/);
  assert.deepEqual([...failure.matchAll(/i\.(\w+) = /g)].map((m) => m[1]).sort(), ['errorMessage', 'nextRetryAt', 'retryCount', 'status']);
  const start = between(engine, 'private async processQueueItem(', 'const result = await this.executeSyncAction(');
  assert.match(start, /const payload = this\.parsePayload\(item\.payload\);/); assert.match(start, /item\.clientRequestId \|\| payload\.clientRequestId \|\| createClientRequestId\(item\.tableName\)/);
  assert.match(engine, /payload: \{ \.\.\.payload, clientRequestId \}/);
});

test('B2 an in-progress failure that has used all automatic retries stays on the device as a FAILED item with a clear, honest message (the server record is not repaired by retrying)', () => {
  assert.match(engine, /exhausted && [^;]*IDEMPOTENCY_IN_PROGRESS[^;]*automatic retries used up/i);
  const { engine: e } = engineMethods(['getConflictDetails']);
  const d = e.getConflictDetails('IDEMPOTENCY_IN_PROGRESS: Request is already being processed [automatic retries used up]', 'collections', {});
  assert.match(d.reason, /still processing|did not finish/i); assert.match(d.suggestedAction, /same request id|cannot create a second/i);
  assert.match(d.suggestedAction, /back office/i); assert.match(d.suggestedAction, /does not repair|not repair/i);
});

/* ======================= B2: messages ======================= */
test('B2 messages: DUPLICATE_PAYMENT explains all three possible causes (settled, duplicate reference, amount above outstanding); the server code is unchanged', () => {
  const { engine: e } = engineMethods(['getConflictDetails']); const d = e.getConflictDetails('DUPLICATE_PAYMENT: Payment exceeds outstanding invoice balance', 'collections', {});
  assert.match(d.reason, /already be settled|already settled/i); assert.match(d.reason, /reference/i); assert.match(d.reason, /outstanding/i);
  assert.match(d.suggestedAction, /statement/i);
  assert.match(read('..', '..', 'server', 'services', 'receivables.js'), /'DUPLICATE_PAYMENT'/, 'server code still DUPLICATE_PAYMENT');
});

test('B2 messages: every allocation and collection error code has its own specific text (not the generic fallback)', () => {
  const { engine: e } = engineMethods(['getConflictDetails']);
  const generic = e.getConflictDetails('SOMETHING_ELSE: x', 'collections', {}).reason;
  const expected = {
    INVOICE_ALREADY_SETTLED: /fully paid|settled/i, UNALLOCATED_REMAINDER: /more than|allocated/i, ALLOCATION_EXCEEDS_RECEIPT: /exceed/i, DUPLICATE_ALLOCATION: /more than once|same invoice/i,
    INVALID_ALLOCATION: /allocation/i, INVALID_COLLECTION: /missing|amount/i, INVALID_METHOD: /payment method/i, PDC_REQUIRED: /post-dated|cheque/i,
    INVOICE_NOT_FOUND: /invoice/i, CUSTOMER_NOT_FOUND: /customer/i, IDEMPOTENCY_KEY_REUSED: /different|already used/i, IDEMPOTENCY_IN_PROGRESS: /processing|did not finish/i
  };
  for (const [code, re] of Object.entries(expected)) {
    const d = e.getConflictDetails(`${code}: server text`, 'collections', {});
    assert.notEqual(d.reason, generic, `${code} has specific text`); assert.match(d.reason, re, code); assert.ok(d.suggestedAction.length > 20, `${code} has an action`);
  }
  assert.match(e.getConflictDetails('PDC_REQUIRED: x', 'collections', {}).suggestedAction, /back office|PDC/i);
  assert.equal(e.getConflictDetails('CREDIT_LIMIT_EXCEEDED: x', 'orders', {}).reason, 'Customer credit limit exceeded.', 'existing order messages unchanged');
  assert.equal(e.getConflictDetails('CUSTOMER_BLOCKED: x', 'orders', {}).reason, 'Customer account is blocked on backoffice.');
});

/* ======================= M4.4.2 / scope protections ======================= */
test('M4.4.2 protections and the B scope limits still hold: no Verify/Deposit, no write to /collections/<id>, no PDC from any screen, no schema change, no local-schema field added', () => {
  const list = stripComments(read('screens', 'collections', 'CollectionsScreen.tsx'));
  for (const re of [/handleVerifyCollection/, /handleDepositCollection/, /depositReference/, /Alert\.prompt/, /method:\s*['"](PUT|PATCH|DELETE)['"]/, />\s*Verify\s*</, />\s*Deposit(ed)?\s*</]) assert.doesNotMatch(list, re);
  assert.match(list, /Verification and deposit are handled by the back office\./);
  assert.doesNotMatch(screen, /\/pdcs|registerPDC|credit\/pdc/);
  const schema = stripComments(read('database', 'schema.ts')); assert.match(schema, /version: 2,/ /* v2 (2026-12-24) adds only promotions.rule_config, see essential-gaps-mobile.test.js */);
  const collections = between(schema, "name: 'collections'", "name: 'customer_visits'");
  assert.deepEqual([...collections.matchAll(/name: '(\w+)'/g)].map((m) => m[1]).slice(1), ['server_id', 'client_request_id', 'customer_id', 'invoice_id', 'method', 'amount', 'ref_no', 'receipt_no', 'status', 'notes', 'collected_at', 'synced_at', 'created_at']);
});
