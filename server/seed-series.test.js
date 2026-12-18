/**
 * M4.3F phase 5: ST (van transfers) and CUST (customer codes) series are not auto-provisioned; scripts/seedDocumentSeries.js
 * creates them. These tests use isolated branches (never MAIN) in the per-file scratch database.
 * Verifies: dry run by default, definitions (prefix, padding, start after the highest existing document), idempotent repeated
 * runs, preservation of customised series, counters never lowered, numbers handed out afterwards, and what an operator sees when
 * a series is missing.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');
const bcrypt = require('bcryptjs');
const { startApi, caller, login } = require('./test-api');

const run = `seed${Date.now()}`;
let seq = 0;
const newBranch = () => `SEED_${run}_${++seq}`.toUpperCase();
let salesman;
const quiet = async (fn) => { const log = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = log; } };
const series = (branch, type) => db.prisma.documentSeries.findMany({ where: { branch, ...(type ? { type } : {}) }, orderBy: { id: 'asc' } });

test.before(async () => {
  await db.initializeData();
  salesman = await db.prisma.user.create({ data: { email: `${run}@example.com`, password: 'x', name: 'Seed', role: 'SALESMAN' } });
  // existing documents that the script must continue after (the script scans ALL existing documents, whatever their branch)
  for (const n of ['ST-00007', 'ST-00003']) await db.prisma.vanTransfer.create({ data: { transferNumber: n, fromSalesmanId: salesman.id, toSalesmanId: salesman.id, status: 'PENDING' } });
  for (const c of ['CUST-0042', 'CUST-0007']) await db.prisma.customer.create({ data: { customerCode: c, name: `Customer ${c}` } });
});
test.after(async () => { await db.prisma.$disconnect(); });

test('default run is a dry run: it reports what it would do and writes nothing', async () => {
  const branch = newBranch();
  const r = await quiet(() => seedDocumentSeries({ branch }));
  assert.equal(r.applied, false); assert.deepEqual([r.maxST, r.nextNoST, r.maxCUST, r.nextNoCUST], [7, 8, 42, 43]);
  assert.equal((await series(branch)).length, 0, 'nothing written');
});

test('apply creates ST (prefix ST-, padding 5) and CUST (prefix CUST-, padding 4) starting after the highest existing document', async () => {
  const branch = newBranch();
  const r = await quiet(() => seedDocumentSeries({ branch, apply: true })); assert.equal(r.applied, true);
  const [st] = await series(branch, 'ST'); const [cust] = await series(branch, 'CUST');
  assert.deepEqual([st.prefix, st.padding, st.nextNo, st.active, st.branch], ['ST-', 5, 8, true, branch]);
  assert.deepEqual([cust.prefix, cust.padding, cust.nextNo, cust.active, cust.branch], ['CUST-', 4, 43, true, branch]);
  assert.equal(await db.reserveDocumentNumber('ST', branch), 'ST-00008', 'the first van transfer number continues the existing sequence');
  assert.equal(await db.reserveDocumentNumber('CUST', branch), 'CUST-0043', 'the first customer code continues the existing sequence');
  assert.equal(await db.reserveDocumentNumber('ST', branch), 'ST-00009');
});

test('running it more than once is safe: 5 sequential runs leave the same two rows, and the counters keep moving forward only', async () => {
  const branch = newBranch();
  await quiet(() => seedDocumentSeries({ branch, apply: true }));
  const first = await series(branch);
  await db.reserveDocumentNumber('ST', branch); await db.reserveDocumentNumber('ST', branch); // counter now 10 although documents were never created
  for (let i = 0; i < 4; i++) await quiet(() => seedDocumentSeries({ branch, apply: true }));
  const after = await series(branch); assert.equal(after.length, 2, 'no duplicate rows');
  assert.deepEqual(after.map((s) => s.id), first.map((s) => s.id), 'same rows (ids) as after the first run');
  const st = after.find((s) => s.type === 'ST'); const cust = after.find((s) => s.type === 'CUST');
  assert.equal(st.nextNo, 10, 'a counter that moved ahead is NOT pulled back by a re-run'); assert.equal(cust.nextNo, 43);
});

test('an existing customised series is preserved: prefix, padding, active flag and branch are never touched; the counter is never lowered', async () => {
  const branch = newBranch();
  await db.prisma.documentSeries.create({ data: { type: 'ST', branch, prefix: 'X/', padding: 7, nextNo: 900, active: true } });
  await db.prisma.documentSeries.create({ data: { type: 'CUST', branch, prefix: 'C-', padding: 6, nextNo: 5, active: true } }); // counter BELOW the highest existing customer code (42)
  await quiet(() => seedDocumentSeries({ branch, apply: true }));
  const [st] = await series(branch, 'ST'); const [cust] = await series(branch, 'CUST');
  assert.deepEqual([st.prefix, st.padding, st.nextNo, st.active], ['X/', 7, 900, true], 'counter 900 is above the computed 8: left alone');
  assert.deepEqual([cust.prefix, cust.padding, cust.active], ['C-', 6, true], 'format untouched');
  assert.equal(cust.nextNo, 43, 'a counter that would hand out an EXISTING customer code is raised to continue after the highest one');
  assert.equal((await series(branch)).length, 2);
});

test('missing series: what an operator sees (and that nothing is silently invented)', async () => {
  const branch = newBranch();
  await assert.rejects(db.reserveDocumentNumber('ST', branch), (e) => { assert.match(e.message, /Active document series not configured for ST\/SEED_/); assert.match(e.message, /seedDocumentSeries\.js --apply/, 'the message names the remedy'); return true; });
  await assert.rejects(db.reserveDocumentNumber('CUST', branch), /Active document series not configured for CUST\/SEED_.*seedDocumentSeries\.js --apply/s);
  assert.equal((await series(branch)).length, 0, 'reserving never creates a series by itself');
});

test('HTTP end to end: with no CUST series a customer without a code cannot be created (the log names the remedy); after the documented seed run it can, and the code continues the sequence', { timeout: 120000 }, async () => {
  const email = `${run}-api@example.com`; const password = `Pw-${run}-Aa1!`;
  await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 10), name: 'Seed Admin', role: 'ADMIN' } });
  assert.equal((await series('MAIN', 'CUST')).length, 0, 'precondition: this scratch database has no MAIN CUST series (as vansales has none today)');
  const srv = await startApi(); const call = caller(srv);
  try {
    const token = await login(call, email, password);
    // Takeover 2026-12-18: a missing series is 503 SERIES_NOT_CONFIGURED (with the remedy in the body), no longer an anonymous 500.
    const gen = await call('GET', '/api/customers/generate-code', token); assert.equal(gen.status, 503, `code generator fails while the series is missing: got ${gen.status} ${JSON.stringify(gen.body).slice(0, 200)}`);
    assert.equal(gen.body.code, 'SERIES_NOT_CONFIGURED');
    const before = await db.prisma.customer.count();
    const failed = await call('POST', '/api/customers', token, { name: 'Needs A Code' }); assert.equal(failed.status, 503); assert.equal(failed.body.code, 'SERIES_NOT_CONFIGURED');
    assert.match(failed.body.error, /seedDocumentSeries\.js --apply/, 'the response names the remedy');
    assert.equal(await db.prisma.customer.count(), before, 'no customer was created');
    assert.match(srv.output(), /Active document series not configured for CUST\/MAIN\. ST and CUST are not created automatically: run "node server\/scripts\/seedDocumentSeries\.js --apply"/, 'the server log names the remedy');
    await quiet(() => seedDocumentSeries({ branch: 'MAIN', apply: true })); // the documented remedy
    const ok = await call('POST', '/api/customers', token, { name: 'Now It Works' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.customerCode ?? ok.body.customer_code, 'CUST-0043', 'continues after the highest existing code (CUST-0042)');
    const gen2 = await call('GET', '/api/customers/generate-code', token); assert.equal(gen2.status, 200); assert.equal(gen2.body.customerCode, 'CUST-0044');
  } finally { await srv.stop(); }
});
