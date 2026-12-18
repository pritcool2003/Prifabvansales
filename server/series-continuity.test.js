const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');

const TEST_BRANCH = 'TEST_CONTINUITY';

test('continuity test: seedDocumentSeries backfill picks up max existing document number and maintains continuous numbering', async () => {
  // Safety check: Ensure test branch is isolated and never touches MAIN
  assert.notEqual(TEST_BRANCH, 'MAIN', 'Test must use an isolated branch, never MAIN');

  const salesman = await db.prisma.user.create({
    data: { email: `salesman-cont-${Date.now()}@example.com`, password: 'hash', name: 'Salesman Cont', role: 'SALESMAN' }
  });

  // Clean up any test records using 9000 series & test branch
  await db.prisma.vanTransfer.deleteMany({ where: { transferNumber: { in: ['ST-90001', 'ST-90002', 'ST-90003'] } } });
  await db.prisma.customer.deleteMany({ where: { customerCode: { in: ['CUST-9001', 'CUST-9002'] } } });
  await db.prisma.documentSeries.deleteMany({ where: { branch: TEST_BRANCH } });

  // Existing customer CUST-9002
  const customer1 = await db.prisma.customer.create({
    data: { customerCode: 'CUST-9001', name: 'Test Cust 9001' }
  });
  const customer2 = await db.prisma.customer.create({
    data: { customerCode: 'CUST-9002', name: 'Test Cust 9002' }
  });

  // Existing van transfers ST-90001, ST-90002, ST-90003
  const transfer1 = await db.prisma.vanTransfer.create({
    data: { transferNumber: 'ST-90001', fromSalesmanId: salesman.id, toSalesmanId: salesman.id, status: 'PENDING' }
  });
  const transfer2 = await db.prisma.vanTransfer.create({
    data: { transferNumber: 'ST-90002', fromSalesmanId: salesman.id, toSalesmanId: salesman.id, status: 'PENDING' }
  });
  const transfer3 = await db.prisma.vanTransfer.create({
    data: { transferNumber: 'ST-90003', fromSalesmanId: salesman.id, toSalesmanId: salesman.id, status: 'PENDING' }
  });

  // 1. Execute the backfill in APPLY mode for dedicated TEST_BRANCH
  const res = await seedDocumentSeries({ apply: true, branch: TEST_BRANCH });

  assert.equal(res.maxST, 90003, 'Expected maxST to be detected as 90003');
  assert.equal(res.nextNoST, 90004, 'Expected nextNoST to be seeded as 90004');
  assert.equal(res.maxCUST, 9002, 'Expected maxCUST to be detected as 9002');
  assert.equal(res.nextNoCUST, 9003, 'Expected nextNoCUST to be seeded as 9003');

  // 2. Test next reserveDocumentNumber calls on isolated TEST_BRANCH
  const nextST = await db.reserveDocumentNumber('ST', TEST_BRANCH);
  const nextCUST = await db.reserveDocumentNumber('CUST', TEST_BRANCH);

  // Clean up test data (strictly scoped to TEST_BRANCH and test IDs)
  await db.prisma.vanTransfer.deleteMany({ where: { id: { in: [transfer1.id, transfer2.id, transfer3.id] } } });
  await db.prisma.customer.deleteMany({ where: { id: { in: [customer1.id, customer2.id] } } });
  await db.prisma.user.delete({ where: { id: salesman.id } });
  await db.prisma.documentSeries.deleteMany({ where: { branch: TEST_BRANCH } });

  // Assert continuity
  assert.equal(nextST, 'ST-90004', `Expected continuity! Expected ST-90004, got ${nextST}`);
  assert.equal(nextCUST, 'CUST-9003', `Expected continuity! Expected CUST-9003, got ${nextCUST}`);
});
