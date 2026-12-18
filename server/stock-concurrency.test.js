const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./database');
const stockLedgerService = require('./services/stockLedgerService');
const orderService = require('./services/orderService');

test('concurrency test: concurrent online createOrder calls on a single available stock unit must not both succeed and failed sale must roll back order creation', async () => {
  const testId = `test-race-${Date.now()}`;
  const salesman = await db.prisma.user.create({
    data: {
      email: `${testId}@example.com`,
      password: 'hash',
      name: 'Test Salesman',
      role: 'SALESMAN'
    }
  });

  const customer = await db.prisma.customer.create({
    data: {
      customerCode: `CUST-${testId}`,
      name: 'Test Customer'
    }
  });

  const product = await db.prisma.product.create({
    data: {
      itemCode: `PROD-${testId}`,
      name: 'Test Product',
      price: 100,
      stockQuantity: 10
    }
  });

  await db.initializeData(); // M4.3D: wait for the default series/settings before this file seeds overlapping series
  // Ensure 'SO' document series exists for order creation
  await db.prisma.documentSeries.upsert({
    where: { type_branch_active: { type: 'SO', branch: 'MAIN', active: true } },
    update: {},
    create: { type: 'SO', branch: 'MAIN', prefix: 'SO-', padding: 5, nextNo: 1, active: true }
  });

  // Seed VanStock with exactly 1 unit
  const vanStock = await db.prisma.vanStock.create({
    data: {
      salesmanId: salesman.id,
      productId: product.id,
      batchKey: 'NO_BATCH',
      quantity: 1
    }
  });

  const orderPayload1 = {
    customer_id: customer.id,
    salesman_id: salesman.id,
    status: 'CONFIRMED',
    total_amount: 100,
    order_items: [{ productId: product.id, quantity: 1, unitPrice: 100 }]
  };

  const orderPayload2 = {
    customer_id: customer.id,
    salesman_id: salesman.id,
    status: 'CONFIRMED',
    total_amount: 100,
    order_items: [{ productId: product.id, quantity: 1, unitPrice: 100 }]
  };

  const userContext = { userId: salesman.id, id: salesman.id, role: 'ADMIN' };

  // 1. ONLINE PATH: Fire two concurrent online createOrder calls (each requesting 1 unit)
  const results = await Promise.allSettled([
    orderService.createOrder(orderPayload1, userContext, { isOfflineSync: false }),
    orderService.createOrder(orderPayload2, userContext, { isOfflineSync: false })
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  // Exactly 1 must succeed and 1 must be rejected with insufficient stock
  assert.equal(fulfilled.length, 1, `Expected exactly 1 online sale to succeed, but ${fulfilled.length} succeeded.`);
  assert.equal(rejected.length, 1, `Expected exactly 1 online sale to fail, but ${rejected.length} failed.`);
  assert.match(rejected[0].reason.message, /Insufficient van stock/);

  const successfulOrder = fulfilled[0].value;

  // VERIFY TRANSACTION ROLLBACK: The failed order must NOT exist in the database!
  const allOrdersInDb = await db.prisma.order.findMany({
    where: { customerId: customer.id }
  });
  assert.equal(allOrdersInDb.length, 1, `Expected exactly 1 order in DB for customer, got ${allOrdersInDb.length}.`);
  assert.equal(allOrdersInDb[0].id, successfulOrder.id, 'The single order in DB must match the successful order.');

  // Check VanStock remaining is 0 (not negative)
  const updatedStock = await db.prisma.vanStock.findUnique({
    where: { id: vanStock.id }
  });
  assert.equal(updatedStock.quantity, 0);

  // 2. OFFLINE SYNC PATH (M4 policy): an offline sale of 2 units when the van holds 0 is a STOCK_CONFLICT, not negative stock
  const offlinePayload = {
    customer_id: customer.id,
    salesman_id: salesman.id,
    status: 'CONFIRMED',
    total_amount: 200,
    order_items: [{ productId: product.id, quantity: 2, unitPrice: 100 }]
  };
  await assert.rejects(() => orderService.createOrder(offlinePayload, userContext, { isOfflineSync: true }), (e) => e.code === 'STOCK_CONFLICT' && e.statusCode === 409);
  assert.equal((await db.prisma.vanStock.findUnique({ where: { id: vanStock.id } })).quantity, 0, 'a conflict must never leave negative stock');
  assert.equal(await db.prisma.order.count({ where: { customerId: customer.id } }), 1, 'the conflicting order was not created');

  // 3. Authorised supervisor override: posted, negative balance flagged with the override reason
  const offlineOrder = await orderService.createOrder(offlinePayload, userContext, { isOfflineSync: true, allowNegativeStock: true, overrideReason: 'Customer already received the goods', overrideById: salesman.id });
  const negativeStock = await db.prisma.vanStock.findUnique({ where: { id: vanStock.id } });
  assert.equal(negativeStock.quantity, -2);

  const ledgerEntry = await db.prisma.stockLedger.findFirst({
    where: { referenceId: offlineOrder.id }
  });
  assert.ok(ledgerEntry, 'Ledger entry should exist for offline order');
  assert.equal(ledgerEntry.metadata?.negativeStockVariance, true);
  assert.equal(ledgerEntry.metadata?.resultingQuantity, -2);
  assert.equal(ledgerEntry.metadata?.supervisorOverride, true);
  assert.match(ledgerEntry.notes, /Negative van stock variance created/);

  // Clean up test data
  await db.prisma.stockLedger.deleteMany({ where: { referenceId: { in: [successfulOrder.id, offlineOrder.id] } } }).catch(() => {});
  await db.prisma.orderItem.deleteMany({ where: { orderId: { in: [successfulOrder.id, offlineOrder.id] } } }).catch(() => {});
  await db.prisma.order.deleteMany({ where: { id: { in: [successfulOrder.id, offlineOrder.id] } } }).catch(() => {});
  await db.prisma.vanStock.delete({ where: { id: vanStock.id } }).catch(() => {});
  await db.prisma.product.delete({ where: { id: product.id } }).catch(() => {});
  await db.prisma.customer.delete({ where: { id: customer.id } }).catch(() => {});
  await db.prisma.user.delete({ where: { id: salesman.id } }).catch(() => {});
});
