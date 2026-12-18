/**
 * P2028 question for settlements (settlementService.createSettlement): the transaction reserves its number from the one SET series row (locked until
 * commit) and then builds the stock reconciliation and the settlement. Scenario A: 20 simultaneous settlements. Scenario B: the same while the SET row
 * is held for about 3 s. Errors are classified (transaction start, transaction timeout, pool, connection, business, other). Test only; no fix implied.
 * When SET_P2028_OUT names a file, the measured durations and classifications are written there as JSON (evidence only); when SET_P2028_OUT_DIR names
 * a folder, the same JSON is written there as set-p2028-<run>.json (one new file per run, never overwritten).
 * Disposable, isolated PostgreSQL database only (scripts/run-tests.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const db = require('./database');
const inventoryService = require('./services/inventoryService');
const settlementService = require('./services/settlementService');

const run = `setp${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const signal = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const N = 20; const VAN_QTY = 5; const OBSERVE_AT_MS = 2500; const HOLD_MS = 3000; // observed after Prisma's default 2 s start limit
const evidence = { startedAt: new Date().toISOString(), scenarios: {} };
// Evidence only: what each recorded time measures (the test cannot see inside createSettlement's transaction).
evidence.measures = {
  requestMs: 'the whole createSettlement call: connection acquisition + transaction + commit',
  connectionAcquisitionWaitMs: 'not observable separately from this test',
  setRowWaitMs: 'not observable separately from this test',
  transactionElapsedMs: 'only where Prisma reports it, in a transaction-timeout error (prismaTransactionElapsedMs)'
};
let admin; let adminUser; let product; let series;

test.before(async () => {
  await db.initializeData(); // the default SET series exists before this file reads it
  admin = await db.prisma.user.create({ data: { email: `${uniq('adm')}@example.com`, password: 'x', name: 'Admin', role: 'ADMIN' } });
  adminUser = { userId: admin.id, role: 'ADMIN' };
  product = await db.prisma.product.create({ data: { itemCode: uniq('P'), name: 'SET P2028 Product', price: 10, stockQuantity: 0 } });
  series = await db.prisma.documentSeries.findFirst({ where: { type: 'SET', branch: 'MAIN', active: true } });
  assert.ok(series, 'the default SET series exists');
});
test.after(async () => {
  evidence.endedAt = new Date().toISOString();
  if (process.env.SET_P2028_OUT) fs.writeFileSync(process.env.SET_P2028_OUT, JSON.stringify(evidence, null, 2));
  if (process.env.SET_P2028_OUT_DIR) fs.writeFileSync(path.join(process.env.SET_P2028_OUT_DIR, `set-p2028-${run}.json`), JSON.stringify(evidence, null, 2), { flag: 'wx' });
  await db.prisma.$disconnect();
});

const counter = async () => (await db.prisma.documentSeries.findUnique({ where: { id: series.id } })).nextNo;
const fmt = (n) => `${series.prefix}${String(n).padStart(series.padding, '0')}`;
const classify = (error) => {
  const m = String(error && error.message);
  if (/Unable to start a transaction in the given time/.test(m)) return 'TRANSACTION_START';
  if (/expired transaction|Transaction already closed|timeout for this transaction/i.test(m)) return 'TRANSACTION_TIMEOUT';
  if (/Timed out fetching a new connection/.test(m)) return 'POOL_TIMEOUT';
  if (/Can't reach database server|Connection terminated|ECONNRESET/.test(m)) return 'CONNECTION';
  if (error && error.statusCode) return `BUSINESS:${error.code || error.statusCode}`;
  return 'OTHER';
};

/** A salesman whose van holds VAN_QTY units through the supported adjustment path (one ledger entry, one van-stock row). */
async function salesmanWithStock(i) {
  const s = await db.prisma.user.create({ data: { email: `${uniq('sm')}@example.com`, password: 'x', name: `SetSalesman ${i}`, role: 'SALESMAN' } });
  await inventoryService.adjustVan({ salesmanId: s.id, productId: product.id, delta: VAN_QTY, reason: 'SET P2028 test stock' }, adminUser);
  return s;
}
const settlementInput = (s) => ({
  salesmanId: s.id,
  denominations: [{ denomination: 50, count: 2 }],
  expenses: [{ category: 'FUEL', amount: 10 }],
  inventoryItems: [{ productId: product.id, closingCount: VAN_QTY }],
  notes: 'SET P2028 test'
});
const timed = async (fn) => { const t0 = Date.now(); try { const value = await fn(); const end = Date.now(); return { ok: true, value, ms: end - t0, start: t0, end }; } catch (error) { const end = Date.now(); return { ok: false, error, ms: end - t0, start: t0, end }; } };
const stats = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? { min: s[0], median: s[Math.floor(s.length / 2)], max: s[s.length - 1] } : null; };
// Evidence only (no effect on any assertion): absolute times as ISO strings, Prisma's own transaction age from a timeout error, one entry per request.
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const prismaTxMs = (error) => { const m = /however (\d+) ms passed since the start of the transaction/.exec(String(error && error.message)); return m ? Number(m[1]) : null; };
const perRequest = (outcomes, t0) => outcomes.map((o, i) => (o.ok
  ? { i, ok: true, ms: o.ms, startMs: o.start - t0, endMs: o.end - t0, settlementNo: o.value.settlementNo }
  : { i, ok: false, ms: o.ms, startMs: o.start - t0, endMs: o.end - t0, class: classify(o.error), prismaTransactionElapsedMs: prismaTxMs(o.error) }));

/** What a salesman has after the run: settlements, reconciliations, van stock and ledger entries. */
async function stateOf(s) {
  const [settlements, recs, stock, ledger] = await Promise.all([
    db.prisma.endOfDaySettlement.findMany({ where: { salesmanId: s.id }, include: { cashDenominations: true, expenseLines: true, inventoryItems: true } }),
    db.prisma.stockReconciliation.findMany({ where: { salesmanId: s.id }, include: { items: true } }),
    db.prisma.vanStock.findMany({ where: { salesmanId: s.id } }),
    db.prisma.stockLedger.count({ where: { salesmanId: s.id } })
  ]);
  return { settlements, recs, stock, ledger };
}
/** Integrity for every salesman: a committed settlement is complete and consistent; a failed one left nothing; stock and ledger never moved. */
async function assertIntegrity(salesmen, outcomes) {
  for (let i = 0; i < salesmen.length; i++) {
    const st = await stateOf(salesmen[i]); const ok = outcomes[i].ok;
    assert.equal(st.stock.length, 1, `van stock rows of salesman ${i}`); assert.equal(st.stock[0].quantity, VAN_QTY, `van stock of salesman ${i} unchanged`);
    assert.equal(st.ledger, 1, `ledger entries of salesman ${i}: only the setup adjustment`);
    assert.equal(st.settlements.length, ok ? 1 : 0, `settlements of salesman ${i}`); assert.equal(st.recs.length, ok ? 1 : 0, `reconciliations of salesman ${i}`);
    if (!ok) continue;
    const [set] = st.settlements; const [rec] = st.recs; const got = outcomes[i].value;
    assert.equal(set.id, got.id); assert.equal(set.settlementNo, got.settlementNo); assert.equal(set.status, 'DRAFT');
    assert.equal(set.stockReconciliationId, rec.id, 'settlement linked to its reconciliation'); assert.equal(rec.status, 'PENDING');
    assert.equal(rec.items.length, 1); assert.equal(rec.items[0].productId, product.id);
    assert.deepEqual([rec.items[0].physicalClosingStock, rec.items[0].expectedClosingStock, rec.items[0].variance], [VAN_QTY, VAN_QTY, 0], 'count matches the ledger');
    assert.equal(set.inventoryItems.length, 1); assert.deepEqual([set.inventoryItems[0].closingCount, set.inventoryItems[0].expectedClosing, set.inventoryItems[0].variance], [VAN_QTY, VAN_QTY, 0]);
    assert.equal(Number(set.actualCountedCash), 100); assert.equal(Number(set.expectedCash), 0); assert.equal(Number(set.totalExpenses), 10);
    assert.equal(set.cashDenominations.length, 1); assert.equal(set.expenseLines.length, 1);
  }
}

test('SET scenario A: 20 simultaneous settlements for 20 salesmen all succeed with unique consecutive numbers and consistent records; durations recorded', { timeout: 120000 }, async () => {
  const ev = evidence.scenarios.A = { startedAt: iso(), passed: [] }; // evidence only: `passed` lists, in order, the checks below that passed
  const salesmen = []; for (let i = 0; i < N; i++) salesmen.push(await salesmanWithStock(i));
  const solo = await salesmanWithStock('solo');
  const single = await timed(() => settlementService.createSettlement(settlementInput(solo), adminUser)); // one uncontended settlement, for its duration
  assert.equal(single.ok, true, single.ok ? '' : `the uncontended settlement failed: ${single.error && single.error.message}`);
  ev.passed.push('uncontendedSettlement');
  const start = await counter();
  const t0 = Date.now();
  const outcomes = await Promise.all(salesmen.map((s) => timed(() => settlementService.createSettlement(settlementInput(s), adminUser))));
  const elapsed = Date.now() - t0;
  const failures = outcomes.filter((o) => !o.ok).map((o) => ({ class: classify(o.error), message: String(o.error && o.error.message).split('\n').pop() }));
  Object.assign(ev, { requests: N, completed: outcomes.length, succeeded: outcomes.filter((o) => o.ok).length, failures, uncontendedMs: single.ms, perRequestMs: stats(outcomes.map((o) => o.ms)), elapsedMs: elapsed, counterStart: start,
    concurrentStartedAt: iso(t0), concurrentEndedAt: iso(t0 + elapsed), perRequest: perRequest(outcomes, t0) });

  await assertIntegrity(salesmen, outcomes);
  ev.passed.push('integrity');
  assert.equal(await counter(), start + outcomes.filter((o) => o.ok).length, 'the SET counter moved only for committed settlements');
  ev.passed.push('counterMovedOnlyForCommitted');
  assert.deepEqual(failures, [], `${failures.length} of ${N} settlements failed: ${JSON.stringify(failures.slice(0, 3))}`);
  ev.passed.push('noFailures');
  assert.deepEqual(outcomes.map((o) => o.value.settlementNo).sort(), Array.from({ length: N }, (_, k) => fmt(start + k)).sort(), 'SET numbers unique and consecutive, format unchanged');
  ev.passed.push('numbersUniqueConsecutive');
  assert.equal(await counter(), start + N, 'the SET counter moved exactly 20');
  ev.passed.push('counterMovedExactlyN');
  ev.endedAt = iso();
});

test('SET scenario B: 20 settlements started while the SET row is held for 3 s all succeed with unique consecutive numbers; nothing partial is left; errors classified', { timeout: 120000 }, async () => {
  const ev = evidence.scenarios.B = { startedAt: iso(), passed: [] }; // evidence only: `passed` lists, in order, the checks below that passed
  const salesmen = []; for (let i = 0; i < N; i++) salesmen.push(await salesmanWithStock(`b${i}`));
  const start = await counter();
  const locked = signal(); const observe = signal(); const release = signal();
  let lockWaiters = null;
  const at = {}; // evidence only: when the holder took the lock, observed, was told to release, ended its callback and settled (committed)
  // One connection takes the SET row lock with the reservation's own statement shape (value unchanged) and, from inside its own transaction, counts the
  // settlement transactions blocked on a lock at 2.5 s. Those not blocked on the lock are still waiting for a connection.
  const holder = db.prisma.$transaction(async (t) => {
    await t.$executeRaw`UPDATE document_series SET next_no = next_no WHERE id = ${series.id}`;
    at.locked = Date.now();
    locked.resolve();
    await observe.promise;
    const [row] = await t.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active' AND wait_event_type = 'Lock'`;
    lockWaiters = row.n;
    at.observed = Date.now();
    await release.promise;
    at.callbackEnded = Date.now();
  }, { timeout: 20000, maxWait: 10000 }).then(() => { at.settled = Date.now(); return null; }, (error) => { at.settled = Date.now(); return error; });
  const early = await Promise.race([locked.promise.then(() => null), holder]);
  assert.equal(early, null, 'the lock holder took the SET row lock');
  ev.passed.push('holderTookLock');
  const t0 = Date.now();
  const running = Promise.all(salesmen.map((s) => timed(() => settlementService.createSettlement(settlementInput(s), adminUser))));
  try {
    await sleep(OBSERVE_AT_MS); observe.resolve();
    for (let i = 0; i < 100 && lockWaiters === null; i++) await sleep(50); // bounded: the observation runs on the holder's own connection
    await sleep(Math.max(0, HOLD_MS - (Date.now() - t0)));
  } finally { observe.resolve(); at.releaseRequested = Date.now(); release.resolve(); }
  assert.equal(await holder, null, 'the lock holder committed');
  ev.passed.push('holderCommitted');
  const outcomes = await running; const elapsed = Date.now() - t0;
  const failures = outcomes.map((o, i) => (o.ok ? null : { salesman: i, class: classify(o.error), ms: o.ms, message: String(o.error && o.error.message).split('\n').pop() })).filter(Boolean);
  const byClass = failures.reduce((m, f) => ({ ...m, [f.class]: (m[f.class] || 0) + 1 }), {});
  Object.assign(ev, { requests: N, completed: outcomes.length, succeeded: outcomes.filter((o) => o.ok).length, failuresByClass: byClass, failures, lockWaitersAt2500ms: lockWaiters,
    perRequestMs: stats(outcomes.map((o) => o.ms)), succeededMs: stats(outcomes.filter((o) => o.ok).map((o) => o.ms)), elapsedMs: elapsed, holdMs: HOLD_MS, counterStart: start,
    concurrentStartedAt: iso(t0), concurrentEndedAt: iso(t0 + elapsed),
    holderMs: { lockTakenBeforeT0: t0 - at.locked, observedAt: at.observed - t0, releaseRequestedAt: at.releaseRequested - t0, callbackEndedAt: at.callbackEnded - t0, settledAt: at.settled - t0 },
    perRequest: perRequest(outcomes, t0) });

  // precondition: the lock was contended AND, after 2.5 s, some settlements had not even started their transaction (they were waiting for a connection)
  assert.ok(Number.isInteger(lockWaiters) && lockWaiters >= 1 && lockWaiters < N, `settlement transactions blocked on the SET lock at ${OBSERVE_AT_MS} ms: ${lockWaiters} (the other ${N - lockWaiters} were waiting for a connection)`);
  ev.passed.push('lockWaitersPrecondition');
  await assertIntegrity(salesmen, outcomes);
  ev.passed.push('integrity');
  assert.equal(await counter(), start + outcomes.filter((o) => o.ok).length, 'the SET counter moved only for committed settlements');
  ev.passed.push('counterMovedOnlyForCommitted');
  assert.deepEqual(failures.map((f) => `${f.class}: ${f.message}`), [], `${failures.length} of ${N} settlements failed: ${JSON.stringify(byClass)}`);
  ev.passed.push('noFailures');
  assert.deepEqual(outcomes.map((o) => o.value.settlementNo).sort(), Array.from({ length: N }, (_, k) => fmt(start + k)).sort(), 'SET numbers unique and consecutive, format unchanged');
  ev.passed.push('numbersUniqueConsecutive');
  assert.ok(elapsed >= HOLD_MS, `every settlement finished only after the lock was released (${elapsed} ms)`);
  ev.passed.push('elapsedAtLeastHold');
  assert.equal(await counter(), start + N, 'the SET counter moved exactly 20');
  ev.passed.push('counterMovedExactlyN');
  ev.endedAt = iso();
});
