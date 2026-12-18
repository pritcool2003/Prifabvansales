/**
 * M4.3E: first-use provisioning of document series (inventoryService.nextNumber) under concurrency.
 *
 * Before: `upsert(update: {})` is SELECT-then-INSERT. Simultaneous first uses of a non-default series (GRN, LR, WT, OB, RT)
 * all saw "missing"; the losers failed with P2002 and the whole document was refused (measured: 120 of 300 transactions
 * failed with 20 simultaneous first uses). Number reservation itself (`next_no = next_no + 1`) was already atomic.
 * After: INSERT ... ON CONFLICT DO NOTHING. These tests use disposable, isolated PostgreSQL databases only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const inv = require('./services/inventoryService');
const { startApi, caller } = require('./test-api');

const run = `fu${Date.now()}`;
let seq = 0;
const uniq = (p) => `${run}-${p}${++seq}`;
const newType = (p) => `${p}_${run}_${++seq}`.toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tx = (fn) => db.prisma.$transaction(fn, { timeout: 60000, maxWait: 60000 }); // generous waits: these tests measure correctness, not pool pressure
const rows = (type, extra = {}) => db.prisma.documentSeries.findMany({ where: { type, ...extra }, orderBy: { id: 'asc' } });
const fmt = (prefix, n, padding = 5) => `${prefix}${String(n).padStart(padding, '0')}`;
const range = (n, from = 1) => Array.from({ length: n }, (_, i) => from + i);
// The GRN / LR numbers are unique per document, so a test that wants a "first use" must also remove the documents that used the
// numbers before (otherwise the restarted numbering would collide with them, which is a property of the fixture, not of nextNumber).
const resetDocs = async () => {
  await db.prisma.grnItem.deleteMany({}); await db.prisma.grn.deleteMany({});
  await db.prisma.loadRequestItem.deleteMany({}); await db.prisma.loadRequest.deleteMany({});
  await db.prisma.documentSeries.deleteMany({ where: { type: { in: ['GRN', 'LR'] } } });
};
let adminUser; let adminEmail; let adminPassword;

test.before(async () => {
  await db.initializeData(); // M4.3D: defaults exist before this file touches series
  adminEmail = `${uniq('adm')}@example.com`; adminPassword = `Pw-${run}-Aa1!`;
  const admin = await db.prisma.user.create({ data: { email: adminEmail, password: await bcrypt.hash(adminPassword, 10), name: 'Series Admin', role: 'ADMIN' } });
  adminUser = { userId: admin.id, role: 'ADMIN' };
});
test.after(async () => { await db.prisma.$disconnect(); });

test('first use of a missing non-default series creates it with the documented defaults and returns the first number', async () => {
  const T = newType('FIRST');
  assert.equal((await rows(T)).length, 0);
  const n = await tx((t) => inv.nextNumber(t, T, `${T}-`));
  assert.equal(n, fmt(`${T}-`, 1));
  const [s, ...rest] = await rows(T);
  assert.equal(rest.length, 0);
  assert.deepEqual([s.prefix, s.padding, s.nextNo, s.branch, s.active], [`${T}-`, 5, 2, 'MAIN', true]);
});

test('repeated attempts: five sequential calls give 1..5, one series row, same id, counter 6', async () => {
  const T = newType('REPEAT');
  const first = await tx((t) => inv.nextNumber(t, T, `${T}-`)); const id = (await rows(T))[0].id;
  const more = []; for (let i = 0; i < 4; i++) more.push(await tx((t) => inv.nextNumber(t, T, `${T}-`)));
  assert.deepEqual([first, ...more], range(5).map((i) => fmt(`${T}-`, i)));
  const all = await rows(T); assert.equal(all.length, 1); assert.equal(all[0].id, id); assert.equal(all[0].nextNo, 6);
});

test('30 simultaneous first uses (10 rounds): none fails, numbers are exactly 1..30, one series row', { timeout: 240000 }, async () => {
  for (let round = 1; round <= 10; round++) {
    const T = newType('SIM');
    const results = await Promise.allSettled(Array.from({ length: 30 }, () => tx((t) => inv.nextNumber(t, T, `${T}-`))));
    const failed = results.filter((r) => r.status === 'rejected');
    assert.equal(failed.length, 0, `round ${round}: ${failed.map((r) => `${r.reason.code || ''} ${String(r.reason.message).split('\n').pop()}`).slice(0, 3).join(' | ')}`);
    const numbers = results.map((r) => r.value).sort();
    assert.deepEqual(numbers, range(30).map((i) => fmt(`${T}-`, i)).sort(), `round ${round}: unique and consecutive`);
    const all = await rows(T); assert.equal(all.length, 1, `round ${round}: exactly one series row`); assert.equal(all[0].nextNo, 31);
  }
});

test('concurrent reservations after the series exists: 40 unique consecutive numbers continuing the counter', async () => {
  const T = newType('AFTER');
  await db.prisma.documentSeries.create({ data: { type: T, branch: 'MAIN', prefix: `${T}-`, padding: 6, nextNo: 100, active: true } });
  const results = await Promise.all(Array.from({ length: 40 }, () => tx((t) => inv.nextNumber(t, T, 'IGNORED-', 9))));
  assert.deepEqual([...results].sort(), range(40, 100).map((i) => fmt(`${T}-`, i, 6)).sort());
  assert.equal((await rows(T))[0].nextNo, 140);
});

test('an existing customised series is preserved: prefix, padding, branch, active flag and counter (20 simultaneous calls; other rows untouched)', async () => {
  const T = newType('CUSTOM');
  await db.prisma.documentSeries.create({ data: { type: T, branch: 'MAIN', prefix: 'GR/', padding: 7, nextNo: 500, active: true } });
  await db.prisma.documentSeries.create({ data: { type: T, branch: 'MAIN', prefix: 'OLD-', padding: 3, nextNo: 9, active: false } }); // retired series of the same type
  await db.prisma.documentSeries.create({ data: { type: T, branch: 'DXB', prefix: 'DXB-', padding: 4, nextNo: 77, active: true } }); // another branch
  const before = (await rows(T)).map((r) => ({ ...r }));
  const results = await Promise.all(Array.from({ length: 20 }, () => tx((t) => inv.nextNumber(t, T, `${T}-`, 5)))); // different prefix/padding arguments must be ignored
  assert.deepEqual([...results].sort(), range(20, 500).map((i) => fmt('GR/', i, 7)).sort());
  const after = await rows(T);
  assert.equal(after.length, 3);
  const pick = (list, branch, active) => list.find((r) => r.branch === branch && r.active === active);
  assert.deepEqual({ ...pick(after, 'MAIN', true), nextNo: 0 }, { ...pick(before, 'MAIN', true), nextNo: 0 }, 'active series identical apart from the counter');
  assert.equal(pick(after, 'MAIN', true).nextNo, 520);
  assert.deepEqual(pick(after, 'MAIN', false), pick(before, 'MAIN', false), 'retired series untouched');
  assert.deepEqual(pick(after, 'DXB', true), pick(before, 'DXB', true), 'other branch untouched');
});

test('only a retired (inactive) series exists: first use creates a new active series and leaves the retired one untouched', async () => {
  const T = newType('RETIRED');
  await db.prisma.documentSeries.create({ data: { type: T, branch: 'MAIN', prefix: 'OLD-', padding: 3, nextNo: 40, active: false } });
  const results = await Promise.all(Array.from({ length: 10 }, () => tx((t) => inv.nextNumber(t, T, `${T}-`))));
  assert.deepEqual([...results].sort(), range(10).map((i) => fmt(`${T}-`, i)).sort());
  const all = await rows(T); assert.equal(all.length, 2);
  assert.deepEqual(all.find((r) => !r.active), { ...all.find((r) => !r.active) , prefix: 'OLD-', padding: 3, nextNo: 40 });
  assert.equal(all.find((r) => r.active).nextNo, 11);
});

test('multiple document types and branches at once (50 simultaneous first uses): each type unique 1..10; other branches keep their own counters', { timeout: 120000 }, async () => {
  const types = ['GRN', 'LR', 'WT', 'OB', 'RT'].map((p) => newType(p));
  await db.prisma.documentSeries.create({ data: { type: types[0], branch: 'DXB', prefix: 'DXB-', padding: 4, nextNo: 77, active: true } });
  const jobs = types.flatMap((T) => Array.from({ length: 10 }, () => tx((t) => inv.nextNumber(t, T, `${T}-`)).then((n) => [T, n])));
  const results = await Promise.allSettled(jobs);
  assert.equal(results.filter((r) => r.status === 'rejected').length, 0, results.filter((r) => r.status === 'rejected').map((r) => String(r.reason).slice(0, 200)).join(' | '));
  for (const T of types) {
    const nums = results.map((r) => r.value).filter(([t]) => t === T).map(([, n]) => n).sort();
    assert.deepEqual(nums, range(10).map((i) => fmt(`${T}-`, i)).sort(), `${T}: unique and consecutive`);
    assert.equal((await rows(T, { branch: 'MAIN', active: true })).length, 1, `${T}: exactly one MAIN active series`);
  }
  const dxb = (await rows(types[0], { branch: 'DXB' }))[0]; assert.deepEqual([dxb.prefix, dxb.padding, dxb.nextNo], ['DXB-', 4, 77], 'DXB series untouched');
});

test('rollback: a failed document leaves no series behind on first use, and does not move an existing counter', async () => {
  const T = newType('RB1');
  await assert.rejects(tx(async (t) => { await inv.nextNumber(t, T, `${T}-`); throw new Error('document failed after numbering'); }), /document failed/);
  assert.equal((await rows(T)).length, 0, 'the provisioning was rolled back with the document');
  assert.equal(await tx((t) => inv.nextNumber(t, T, `${T}-`)), fmt(`${T}-`, 1), 'the next first use starts at 1');
  const before = (await rows(T))[0].nextNo;
  await assert.rejects(tx(async (t) => { await inv.nextNumber(t, T, `${T}-`); throw new Error('another failure'); }), /another failure/);
  assert.equal((await rows(T))[0].nextNo, before, 'counter unchanged by the rolled-back reservation');
});

test('rollback under concurrency: 20 simultaneous first uses where half fail after numbering: committed numbers are unique and exactly 1..10', { timeout: 120000 }, async () => {
  for (let round = 1; round <= 5; round++) {
    const T = newType('RB2');
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => tx(async (t) => {
      const n = await inv.nextNumber(t, T, `${T}-`);
      if (i % 2 === 1) throw new Error(`document ${i} failed`);
      return n;
    })));
    const committed = results.filter((r) => r.status === 'fulfilled').map((r) => r.value).sort();
    const unexpected = results.filter((r) => r.status === 'rejected' && !/document \d+ failed/.test(String(r.reason.message)));
    assert.equal(unexpected.length, 0, `round ${round}: only the deliberate failures may fail: ${unexpected.map((r) => String(r.reason.message).split('\n').pop()).join(' | ')}`);
    assert.equal(committed.length, 10);
    assert.deepEqual(committed, range(10).map((i) => fmt(`${T}-`, i)).sort(), `round ${round}: no duplicates, no committed number reissued, no gaps`);
    const all = await rows(T); assert.equal(all.length, 1); assert.equal(all[0].nextNo, 11);
  }
});

test('unrelated database errors are not swallowed (no blanket P2002 handling)', async () => {
  const boom = new Error('boom: connection lost');
  await assert.rejects(inv.nextNumber({ documentSeries: { findFirst: async () => { throw boom; } } }, 'X', 'X-'), (e) => e === boom);
  const p2002 = Object.assign(new Error('looks like a unique violation from elsewhere'), { code: 'P2002' });
  await assert.rejects(inv.nextNumber({ documentSeries: { findFirst: async () => null, createMany: async () => { throw p2002; } } }, 'X', 'X-'), (e) => e === p2002);
  await assert.rejects(inv.nextNumber({ documentSeries: { findFirst: async () => null, createMany: async () => ({ count: 0 }) } }, 'X', 'X-'), /Active document series not configured for X\/MAIN/, 'a series that still does not exist is reported, not hidden');
});

/* ------------------------------------------------------------------ real documents through the real services */
test('real documents: 20 simultaneous GRNs and 20 simultaneous load requests on a database with no GRN/LR series all succeed with unique numbers', { timeout: 180000 }, async () => {
  await resetDocs();
  const wh = await db.prisma.warehouse.create({ data: { name: uniq('WH') } });
  const products = await Promise.all(range(20).map((i) => db.prisma.product.create({ data: { itemCode: uniq('P'), name: `P${i}`, price: 10, stockQuantity: 0 } })));
  const grns = await Promise.allSettled(products.map((p) => inv.postGrn({ warehouseId: wh.id, items: [{ productId: p.id, quantity: 1 }] }, adminUser)));
  assert.equal(grns.filter((r) => r.status === 'rejected').length, 0, grns.filter((r) => r.status === 'rejected').map((r) => String(r.reason.message).split('\n').pop()).slice(0, 3).join(' | '));
  const grnNos = grns.map((r) => r.value.grnNumber).sort();
  assert.deepEqual(grnNos, range(20).map((i) => fmt('GRN-', i)).sort(), 'GRN numbers unique and consecutive, format unchanged');
  const salesmen = await Promise.all(range(20).map(() => db.prisma.user.create({ data: { email: `${uniq('sm')}@example.com`, password: 'x', name: 'S', role: 'SALESMAN' } })));
  const lrs = await Promise.allSettled(salesmen.map((s) => inv.createLoadRequest({ salesmanId: s.id, items: [{ productId: products[0].id, quantity: 1 }] }, adminUser)));
  assert.equal(lrs.filter((r) => r.status === 'rejected').length, 0, lrs.filter((r) => r.status === 'rejected').map((r) => String(r.reason.message).split('\n').pop()).slice(0, 3).join(' | '));
  assert.deepEqual(lrs.map((r) => r.value.requestNo).sort(), range(20).map((i) => fmt('LR-', i)).sort(), 'load request numbers unique and consecutive, format unchanged');
});

/* ------------------------------------------------------------------ P2028: waiting for a connection behind a locked series row */

test('P2028: 20 GRNs queued behind a 4 s lock on the GRN series row all succeed with unique consecutive numbers; those still waiting for a connection after 2 s are not refused', { timeout: 60000 }, async () => {
  await resetDocs();
  const wh = await db.prisma.warehouse.create({ data: { name: uniq('WH') } });
  const products = await Promise.all(range(20).map((i) => db.prisma.product.create({ data: { itemCode: uniq('P'), name: `LP${i}`, price: 10, stockQuantity: 0 } })));
  const series = await db.prisma.documentSeries.create({ data: { type: 'GRN', branch: 'MAIN', prefix: 'GRN-', padding: 5, nextNo: 1, active: true } });
  const OBSERVE_AT_MS = 2500; const HOLD_MS = 4000; // observed after Prisma's default 2 s start limit; the lock is released after both
  const signal = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
  const locked = signal(); const observe = signal(); const release = signal();
  let lockWaiters = null;
  // One connection takes the series row lock with the reservation's own statement shape (value unchanged), then reports, from inside its own
  // transaction, how many GRN transactions are blocked on a lock. GRNs that are not blocked on the lock are still waiting for a connection.
  const holder = db.prisma.$transaction(async (t) => {
    await t.$executeRaw`UPDATE document_series SET next_no = next_no WHERE id = ${series.id}`;
    locked.resolve();
    await observe.promise;
    const [row] = await t.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active' AND wait_event_type = 'Lock'`;
    lockWaiters = row.n;
    await release.promise;
  }, { timeout: 20000, maxWait: 10000 }).then(() => null, (error) => error);
  const early = await Promise.race([locked.promise.then(() => null), holder]);
  assert.equal(early, null, 'the lock holder took the series row lock');
  const t0 = Date.now();
  const grns = Promise.allSettled(products.map((p) => inv.postGrn({ warehouseId: wh.id, items: [{ productId: p.id, quantity: 1 }] }, adminUser)));
  try {
    await sleep(OBSERVE_AT_MS); observe.resolve();
    for (let i = 0; i < 100 && lockWaiters === null; i++) await sleep(50); // bounded: the observation runs on the holder's own connection
    await sleep(Math.max(0, HOLD_MS - (Date.now() - t0)));
  } finally { observe.resolve(); release.resolve(); }
  assert.equal(await holder, null, 'the lock holder committed');
  const results = await grns; const elapsed = Date.now() - t0;
  const rejected = results.filter((r) => r.status === 'rejected').map((r) => String(r.reason && r.reason.message).split('\n').pop());
  // precondition: the lock was contended AND, after 2.5 s, some GRNs had not even started their transaction (they were waiting for a connection)
  assert.ok(Number.isInteger(lockWaiters) && lockWaiters >= 1 && lockWaiters < 20, `GRN transactions blocked on the series lock at ${OBSERVE_AT_MS} ms: ${lockWaiters} (the other ${20 - lockWaiters} were waiting for a connection)`);
  assert.deepEqual(rejected, [], `${rejected.length} of 20 GRNs failed: ${rejected.slice(0, 3).join(' | ')}`);
  assert.deepEqual(results.map((r) => r.value.grnNumber).sort(), range(20).map((i) => fmt('GRN-', i)).sort(), 'GRN numbers unique and consecutive, format unchanged');
  assert.ok(elapsed >= HOLD_MS, `every GRN finished only after the lock was released (${elapsed} ms)`);
  const after = await rows('GRN'); assert.equal(after.length, 1); assert.equal(after[0].nextNo, 21, 'one series row, counter moved exactly 20');
});

/* ------------------------------------------------------------------ HTTP regression (real API process) */

test('HTTP: 20 simultaneous POST /api/inventory/grn and 20 POST /api/inventory/load-requests on a fresh series return 201 with unique numbers', { timeout: 240000 }, async () => {
  await resetDocs();
  const wh = await db.prisma.warehouse.create({ data: { name: uniq('WH') } });
  const products = await Promise.all(range(20).map((i) => db.prisma.product.create({ data: { itemCode: uniq('P'), name: `HP${i}`, price: 10, stockQuantity: 0 } })));
  const salesmen = await Promise.all(range(20).map(() => db.prisma.user.create({ data: { email: `${uniq('hs')}@example.com`, password: 'x', name: 'S', role: 'SALESMAN' } })));
  const srv = await startApi({ jwt: 'series-first-use-test-secret-0123456789abcdef0123' }); // TEST-INFRA-RELIABILITY-1: OS-assigned port, own child
  try {
    const call = caller(srv);
    const login = await call('POST', '/api/auth/login', null, { email: adminEmail, password: adminPassword }); assert.equal(login.status, 200, JSON.stringify(login.body));
    const token = login.body.token;
    const g = await Promise.all(products.map((p) => call('POST', '/api/inventory/grn', token, { warehouseId: wh.id, items: [{ productId: p.id, quantity: 1 }] })));
    assert.deepEqual(g.map((r) => r.status), Array(20).fill(201), JSON.stringify(g.filter((r) => r.status !== 201).slice(0, 2)) + '\n' + srv.output().split(/\r?\n/).filter((l) => /Unique constraint|target|fields|invocation/.test(l)).slice(0, 8).join('\n').slice(0, 2400));
    assert.deepEqual(g.map((r) => r.body.grnNumber).sort(), range(20).map((i) => fmt('GRN-', i)).sort(), 'GRN numbers over HTTP');
    const l = await Promise.all(salesmen.map((s) => call('POST', '/api/inventory/load-requests', token, { salesmanId: s.id, items: [{ productId: products[0].id, quantity: 1 }] })));
    assert.deepEqual(l.map((r) => r.status), Array(20).fill(201), JSON.stringify(l.filter((r) => r.status !== 201).slice(0, 2)) + '\n' + srv.output().split(/\r?\n/).filter((l2) => /unhandled_error|Error|P20\d\d|Unable to start/.test(l2)).slice(0, 6).join('\n').slice(0, 1800));
    assert.deepEqual(l.map((r) => r.body.requestNo).sort(), range(20).map((i) => fmt('LR-', i)).sort(), 'load request numbers over HTTP');
    assert.equal((await rows('GRN')).length, 1); assert.equal((await rows('LR')).length, 1);
    assert.doesNotMatch(srv.output(), /P2002|Unique constraint failed/, 'no unique-constraint error in the server log');
  } finally { await srv.stop(); }
});
