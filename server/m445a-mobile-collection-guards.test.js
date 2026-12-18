/**
 * M4.4.5A: BASELINE guards for the mobile collection and sync contract. TESTS ONLY, STATIC.
 * They read mobile-app/src (the app has no UI test runner) and prove what the source contains today; they do NOT prove what an
 * emulator shows. Tests named BASELINE describe behaviour that M4.4.5B/C/D change on purpose: when that milestone lands, the
 * matching test must be updated in the same change (that is the point of pinning it now).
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
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const sources = walk(SRC).filter((f) => /\.(ts|tsx|js|jsx)$/.test(f) && !f.includes(`${path.sep}__tests__${path.sep}`));
const keysOf = (objectText) => [...objectText.matchAll(/^\s+([A-Za-z_]+)\s*(?::|,\s*$)/gm)].map((m) => m[1]); // `key: value` and shorthand `key,`
const between = (text, from, to) => { const a = text.indexOf(from); assert.ok(a >= 0, `"${from}" not found`); const b = text.indexOf(to, a + from.length); assert.ok(b > a, `"${to}" not found after "${from}"`); return text.slice(a, b); };

const api = stripComments(read('services', 'api.ts'));
const engine = stripComments(read('services', 'syncEngine.ts'));
const screen = stripComments(read('screens', 'collections', 'NewCollectionScreen.tsx'));

/* ---------------- request shape ---------------- */
test('BASELINE (changes in C) the queued collection payload is the single-invoice contract only: no allocations, no allow_on_account, no auto_allocate', () => {
  const create = between(api, 'async createCollection(', 'async createReturn(');
  const payload = between(create, 'const payload = {', '};');
  assert.deepEqual(keysOf(payload), ['customer_id', 'invoice_id', 'method', 'amount', 'ref_no', 'collected_at', 'notes', 'clientRequestId', 'deviceTimestamp']);
  assert.doesNotMatch(create, /allocations|allow_on_account|allowOnAccount|auto_allocate|autoAllocate/);
});

test('the creation screen still sends ONE invoice, ONE customer and ONE amount through the same create call, and both invoice and customer are required (UPDATED in M4.4.5B: they are now chosen, not typed; multi-invoice stays out until C)', () => {
  const call = between(screen, 'collectionsAPI.create({', '});');
  assert.deepEqual(keysOf(call), ['invoiceId', 'customerId', 'amount', 'method', 'referenceNumber', 'notes', 'collectedAt']);
  // M4.4.5B: was /!invoiceId.trim() || !customerId.trim() || !parsedAmount || parsedAmount <= 0/ (typed ids, Number(amount)); now the invoice must be a selected open invoice, the amount a validated amount
  assert.match(screen, /if \(!customerRef \|\| !selectedInvoice\)/, 'both a customer and an invoice are still required');
  assert.match(screen, /if \(!check\.ok\)/, 'an invalid amount cannot be submitted');
  assert.match(screen, /invoiceId: selectedInvoice\.id,\s*customerId: customerRef,\s*amount: check\.amount,/, 'the single invoice, the customer and the validated amount are what is sent');
  assert.doesNotMatch(screen, /allocations|allow_on_account|allowOnAccount|auto_allocate|autoAllocate/, 'still single-invoice only (multi-invoice and on-account are M4.4.5C)');
});

test('the idempotency key is created ONCE per collection, stored with the queued payload and reused by every retry (no second key can appear)', () => {
  const create = between(api, 'async createCollection(', 'async createReturn(');
  assert.equal((create.match(/createClientRequestId\('collections'\)/g) || []).length, 1);
  assert.match(create, /const clientRequestId = collectionData\.clientRequestId \|\| createClientRequestId\('collections'\);/);
  // UPDATED in M4.4.5B-S1: was queueSync('collections', collection.id, 'create', payload, clientRequestId) after a separate record write; the same key and the same payload object are now queued together with the record in one batch
  assert.match(create, /queueWithRecords\(\{\s*tableName: 'collections',\s*action: 'create',\s*clientRequestId,\s*payload,/);
  assert.match(engine, /const clientRequestId = item\.clientRequestId \|\| payload\.clientRequestId \|\| createClientRequestId\(item\.tableName\);/, 'a retry reuses the stored key');
  assert.match(engine, /payload: \{ \.\.\.payload, clientRequestId \}/);
  assert.match(engine, /retries: 0,/, 'the push call does not retry on its own; the queue owns the backoff');
  const queue = between(engine, 'async queueSync(', 'async amendQueuedPayload(');
  assert.match(queue, /const requestId = clientRequestId \|\| payload\?\.clientRequestId \|\| createClientRequestId\(tableName\);/);
});

/* ---------------- sync processing ---------------- */
test('sync processing facts the reconciliation depends on: only pending and failed items are retried, conflicts are terminal, the HTTP status of the operation is kept on the error', () => {
  const pick = between(engine, 'private async getProcessableQueueItems()', 'private parsePayload(');
  assert.match(pick, /Q\.where\('status', 'pending'\)/); assert.match(pick, /Q\.where\('status', 'failed'\)/); assert.doesNotMatch(pick, /conflict/);
  assert.match(engine, /const nextRetryAt = \(exhausted \|\| isConflict\) \? undefined : Date\.now\(\) \+ this\.getRetryDelayMs\(retryCount\);/);
  assert.match(engine, /error\.status = result\?\.statusCode;/);
  assert.match(engine, /collections: 'collections'/); assert.match(engine, /if \(!result \|\| result\.status !== 'synced'\)/);
});

test('BASELINE (changes in C) local reconciliation of a collection reads only id, receiptNo and status of the response: allocations, lines and onAccount are ignored, and a missing status becomes SYNCED', () => {
  const branch = between(engine, "if (item.tableName === 'collections') {", "if (item.tableName === 'sales_returns'");
  assert.match(branch, /record\.serverId = result\.id \|\| record\.serverId;/);
  assert.match(branch, /record\.receiptNo = result\.receiptNo \|\| result\.receipt_no \|\| record\.receiptNo;/);
  assert.match(branch, /record\.status = result\.status \|\| 'SYNCED';/);
  assert.doesNotMatch(branch, /receipt\b|allocations|lines|onAccount/, 'multi-line information is not reconciled');
});

/* ---------------- classification (extracted from the real source and executed) ---------------- */
function classifier() {
  const methods = [...engine.matchAll(/    private (isNetworkOrTransientError|isBusinessConflict)\([^)]*\): boolean \{[\s\S]*?\n    \}\n/g)].map((m) => m[0]);
  assert.equal(methods.length, 2, 'both classifier methods located in syncEngine.ts');
  const js = ts.transpileModule(`class Engine {\n${methods.join('\n')}\n}\nexports.Engine = Engine;`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
  const ctx = { exports: {} }; vm.runInNewContext(js, ctx);
  const engineInstance = new ctx.exports.Engine();
  return { conflict: (e) => engineInstance.isBusinessConflict(e), transient: (e) => engineInstance.isNetworkOrTransientError(e) };
}

test('classification today: genuine business rejections (400, 404, 409, 422 and the known codes) are terminal conflicts; 5xx and network errors are retried', () => {
  const c = classifier();
  for (const e of [
    { status: 409, code: 'DUPLICATE_PAYMENT' }, { status: 409, code: 'INVOICE_ALREADY_SETTLED' }, { status: 409, code: 'UNALLOCATED_REMAINDER' }, { status: 409, code: 'IDEMPOTENCY_KEY_REUSED' },
    { status: 400, code: 'ALLOCATION_EXCEEDS_RECEIPT' }, { status: 400, code: 'INVALID_ALLOCATION' }, { status: 400, code: 'PDC_REQUIRED' }, { status: 404, code: 'INVOICE_NOT_FOUND' }, { status: 404, code: 'CUSTOMER_NOT_FOUND' }, { status: 422 },
    { code: 'DUPLICATE_PAYMENT' }
  ]) assert.equal(c.conflict(e), true, JSON.stringify(e));
  for (const e of [{ status: 500 }, { status: 502 }, { status: 503 }, { message: 'Network request failed' }, { message: 'timeout of 15000ms exceeded' }]) assert.equal(c.conflict(e), false, JSON.stringify(e));
  for (const e of [{ status: 502 }, { status: 503 }, { status: 504 }, { message: 'Network request failed' }, { message: 'Failed to fetch' }, { message: 'Request timeout' }, { message: 'connection refused' }]) assert.equal(c.transient(e), true, JSON.stringify(e));
  assert.equal(c.transient({ status: 409, code: 'DUPLICATE_PAYMENT' }), false);
});

test('D-A1 FIXED in M4.4.5B (was a BASELINE of the defect): IDEMPOTENCY_IN_PROGRESS (409) is transient and retried; the same status with any other code is still a terminal conflict', () => {
  const c = classifier();
  const inProgress = { status: 409, code: 'IDEMPOTENCY_IN_PROGRESS', message: 'Request is already being processed' };
  // M4.4.5B: was conflict === true / transient === false (the defect). Now:
  assert.equal(c.conflict(inProgress), false, 'no longer a terminal conflict');
  assert.equal(c.transient(inProgress), true, 'treated as transient (retried with bounded backoff)');
  assert.equal(c.conflict({ status: 409, code: 'DUPLICATE_PAYMENT' }), true, 'the fix is not a blanket 409 exemption');
  assert.equal(c.conflict({ status: 409 }), true, 'a 409 without the exact code stays terminal');
  assert.equal(c.conflict({ message: 'Request is already being processed' }), false, 'only the status 409 makes it terminal; the message alone does not');
});

/* ---------------- what the mobile app must never do (PDC lifecycle) and what it cannot do yet (PDC capture) ---------------- */
test('no mobile code performs a PDC lifecycle action (deposit, realize, bounce, cancel) or the retired collection-PDC clear; no screen captures a PDC (decision D3 keeps lifecycle office-only)', () => {
  const offenders = [];
  for (const f of sources) {
    const t = stripComments(fs.readFileSync(f, 'utf8')); const rel = path.relative(SRC, f).replace(/\\/g, '/');
    if (/\/pdcs\/[^'"`]*\/(deposit|realize|bounce|cancel)|\/pdcs\/\$\{[^}]*\}\/(deposit|realize|bounce|cancel)/.test(t)) offenders.push(`${rel}: PDC lifecycle call`);
    if (/collections\/pdc/.test(t)) offenders.push(`${rel}: collections/pdc`);
    if (rel.startsWith('screens/') && /registerPDC|\/pdcs|credit\/pdc/.test(t)) offenders.push(`${rel}: PDC capture from a screen`);
  }
  assert.deepEqual(offenders, []);
});

test('BASELINE (changes in D) the only PDC-related code in the mobile app is the unused helper registerPDC in services/api.ts, which targets the legacy POST /credit/pdc and sends no idempotency key', () => {
  const users = sources.filter((f) => /registerPDC/.test(stripComments(fs.readFileSync(f, 'utf8')))).map((f) => path.relative(SRC, f).replace(/\\/g, '/'));
  assert.deepEqual(users, ['services/api.ts']);
  assert.equal((api.match(/registerPDC/g) || []).length, 3, 'definition, creditAPI entry and nothing else');
  const helper = between(api, 'async registerPDC(data: any) {', 'async getWarehouses()');
  assert.match(helper, /this\.request\('\/credit\/pdc'/); assert.doesNotMatch(helper, /X-Client-Request-Id|clientRequestId/);
});

test('BASELINE (changes in D) the sync engine cannot carry a PDC: no PDC entity in the table-to-entity map, and the local schema has no PDC table', () => {
  const map = between(engine, 'private mapTableToSyncEntity(', 'private formatEntityName(');
  assert.doesNotMatch(map, /pdc/i);
  assert.doesNotMatch(stripComments(read('database', 'schema.ts')), /pdc/i);
});

/* ---------------- M4.4.2 protections (kept covered here in addition to m442-mobile-collections.test.js) ---------------- */
test('M4.4.2 protections still hold in the source: no Verify/Deposit handlers or buttons, and no write to /collections/<id> from any mobile file', () => {
  const list = stripComments(read('screens', 'collections', 'CollectionsScreen.tsx'));
  for (const re of [/handleVerifyCollection/, /handleDepositCollection/, /depositReference/, /Alert\.prompt/, /method:\s*['"](PUT|PATCH|DELETE)['"]/, />\s*Verify\s*</, />\s*Deposit(ed)?\s*</]) assert.doesNotMatch(list, re);
  for (const f of sources) {
    const t = stripComments(fs.readFileSync(f, 'utf8'));
    assert.doesNotMatch(t, /depositReference/, path.relative(SRC, f));
    for (const m of t.matchAll(/\/collections\/(\$\{|:id)/g)) assert.doesNotMatch(t.slice(m.index, m.index + 260), /method:\s*['"](PUT|PATCH|DELETE|POST)['"]/, `${path.relative(SRC, f)}: write to /collections/<id>`);
  }
  assert.match(list, /Verification and deposit are handled by the back office\./);
});
