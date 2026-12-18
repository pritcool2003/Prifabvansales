const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const seriesService = require('./services/seriesService');
const { reserveOfflineRange } = require('./services/offlineNumberRangeService');

test('concurrency test #1: seriesService.reserveNumber must not return duplicate document numbers under 10 concurrent calls', async () => {
  const prefix = `INV-RACE-${Date.now()}-`;
  const type = `SI_RACE_${Date.now()}`;
  await db.prisma.documentSeries.create({
    data: { type, branch: 'MAIN', prefix, nextNo: 100, padding: 5, active: true }
  });

  const numbers = await Promise.all(
    Array.from({ length: 10 }, () => seriesService.reserveNumber(type, 'MAIN'))
  );

  await db.prisma.documentSeries.deleteMany({ where: { prefix } }).catch(() => {});

  const uniqueNumbers = new Set(numbers);
  assert.equal(
    uniqueNumbers.size,
    10,
    `Race condition exposed in seriesService.reserveNumber! Generated ${uniqueNumbers.size} unique numbers out of 10 calls: ${JSON.stringify(numbers)}`
  );
});

test('concurrency test #2: db.reserveDocumentNumber must not return duplicate document numbers under concurrent calls', async () => {
  const prefix = `ORD-RACE-${Date.now()}-`;
  const type = `SO_RACE_${Date.now()}`;
  await db.prisma.documentSeries.create({
    data: { type, branch: 'MAIN', prefix, nextNo: 200, padding: 5, active: true }
  });

  const numbers = await Promise.all(
    Array.from({ length: 10 }, () => db.reserveDocumentNumber(type, 'MAIN'))
  );

  await db.prisma.documentSeries.deleteMany({ where: { prefix } }).catch(() => {});

  const uniqueNumbers = new Set(numbers);
  assert.equal(
    uniqueNumbers.size,
    10,
    `Race condition exposed in db.reserveDocumentNumber! Generated ${uniqueNumbers.size} unique numbers out of 10 calls: ${JSON.stringify(numbers)}`
  );
});

test('concurrency test #3: reserveOfflineRange must not issue overlapping offline ranges for different salesmen under concurrent calls', async () => {
  const testDate = new Date('2026-12-31');
  const testId = `salesman-race-${Date.now()}`;
  
  const user1 = await db.prisma.user.create({
    data: { email: `${testId}-1@example.com`, password: 'hash', name: 'Salesman 1', role: 'SALESMAN' }
  });
  const user2 = await db.prisma.user.create({
    data: { email: `${testId}-2@example.com`, password: 'hash', name: 'Salesman 2', role: 'SALESMAN' }
  });

  const [range1, range2] = await Promise.all([
    reserveOfflineRange({ salesmanId: user1.id, deviceId: 'dev1', businessDate: testDate, documentType: 'SO', rangeSize: 10 }),
    reserveOfflineRange({ salesmanId: user2.id, deviceId: 'dev2', businessDate: testDate, documentType: 'SO', rangeSize: 10 })
  ]);

  await db.prisma.offlineNumberRange.deleteMany({ where: { documentType: 'SO', businessDate: range1.businessDate } }).catch(() => {});
  await db.prisma.user.deleteMany({ where: { id: { in: [user1.id, user2.id] } } }).catch(() => {});

  assert.notEqual(
    range1.startNo,
    range2.startNo,
    `Race condition exposed in reserveOfflineRange! Both offline ranges started at the same startNo: ${range1.startNo}`
  );
});

test('concurrency test #4: reserveOfflineRange must return the exact same range without constraint error when called concurrently for the SAME salesman and device', async () => {
  const testDate = new Date('2026-12-30');
  const testId = `salesman-same-${Date.now()}`;

  const user = await db.prisma.user.create({
    data: { email: `${testId}@example.com`, password: 'hash', name: 'Salesman Same', role: 'SALESMAN' }
  });

  // Concurrent calls for the EXACT SAME salesman, device, date, and documentType
  const results = await Promise.all([
    reserveOfflineRange({ salesmanId: user.id, deviceId: 'dev-same', businessDate: testDate, documentType: 'SO', rangeSize: 10 }),
    reserveOfflineRange({ salesmanId: user.id, deviceId: 'dev-same', businessDate: testDate, documentType: 'SO', rangeSize: 10 })
  ]);

  await db.prisma.offlineNumberRange.deleteMany({ where: { salesmanId: user.id } }).catch(() => {});
  await db.prisma.user.delete({ where: { id: user.id } }).catch(() => {});

  assert.equal(results[0].id, results[1].id, 'Expected both concurrent callers to receive the exact same existing range record');
  assert.equal(results[0].startNo, results[1].startNo, 'Expected startNo to match');
});
