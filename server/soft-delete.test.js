require('./test-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('./database');
const app = require('./index');

const JWT_SECRET = process.env.JWT_SECRET;

test('Customer and Product soft-delete verification (unit + HTTP route-level)', async (t) => {
  // Start ephemeral HTTP server listener
  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  // Find or create admin user for auth token
  let adminUser = await db.prisma.user.findFirst({ where: { role: 'ADMIN' } });
  if (!adminUser) {
    adminUser = await db.prisma.user.create({
      data: {
        email: `admin-test-${Date.now()}@example.com`,
        password: 'password123',
        name: 'Test Admin',
        role: 'ADMIN'
      }
    });
  }

  const adminToken = jwt.sign({ userId: adminUser.id, role: 'ADMIN' }, JWT_SECRET, { expiresIn: '15m' });
  const authHeaders = {
    'Authorization': `Bearer ${adminToken}`
  };

  // Setup test Customer and Product fixtures
  const customer = await db.prisma.customer.create({
    data: {
      name: 'Soft Delete Test Customer HTTP',
      customerCode: `CUST-SD-HTTP-${Date.now()}`,
      status: 'active'
    }
  });

  const product = await db.prisma.product.create({
    data: {
      name: 'Soft Delete Test Product HTTP',
      itemCode: `PROD-SD-HTTP-${Date.now()}`,
      price: 100,
      status: 'active'
    }
  });

  // Create an Order referencing the Customer and Product
  const order = await db.prisma.order.create({
    data: {
      orderNumber: `ORD-SD-HTTP-${Date.now()}`,
      customerId: customer.id,
      salesmanId: adminUser.id,
      totalAmount: 100,
      status: 'DELIVERED',
      orderItems: {
        create: {
          productId: product.id,
          quantity: 1,
          unitPrice: 100,
          totalPrice: 100
        }
      }
    }
  });

  t.after(async () => {
    server.close();
    // Cleanup fixtures
    await db.prisma.orderItem.deleteMany({ where: { orderId: order.id } }).catch(() => {});
    await db.prisma.order.delete({ where: { id: order.id } }).catch(() => {});
    await db.prisma.customer.delete({ where: { id: customer.id } }).catch(() => {});
    await db.prisma.product.delete({ where: { id: product.id } }).catch(() => {});
  });

  // --- 1. HTTP DELETE /api/customers/:id ---
  const resCustomerDel = await fetch(`${baseUrl}/api/customers/${customer.id}`, {
    method: 'DELETE',
    headers: authHeaders
  });
  assert.equal(resCustomerDel.status, 200, 'DELETE /api/customers/:id HTTP response status must be 200 OK');
  const bodyCustomerDel = await resCustomerDel.json();
  assert.equal(bodyCustomerDel.message, 'Customer deleted successfully');

  // Assert row still exists in database with deletedAt timestamp set
  const rawCustomerInDb = await db.prisma.customer.findUnique({ where: { id: customer.id } });
  assert.ok(rawCustomerInDb, 'Customer record must still exist in DB table after HTTP soft-delete');
  assert.ok(rawCustomerInDb.deletedAt instanceof Date, 'Customer.deletedAt must be set to a valid Date instance');

  // Assert customer no longer appears in GET /api/customers
  const resCustomerList = await fetch(`${baseUrl}/api/customers`, { headers: authHeaders });
  assert.equal(resCustomerList.status, 200);
  const customerList = await resCustomerList.json();
  const foundCustomerInList = customerList.find(c => c.id === customer.id);
  assert.equal(foundCustomerInList, undefined, 'Soft-deleted customer must NOT appear in GET /api/customers');

  // --- 2. HTTP DELETE /api/products/:id ---
  const resProductDel = await fetch(`${baseUrl}/api/products/${product.id}`, {
    method: 'DELETE',
    headers: authHeaders
  });
  assert.equal(resProductDel.status, 200, 'DELETE /api/products/:id HTTP response status must be 200 OK');
  const bodyProductDel = await resProductDel.json();
  assert.equal(bodyProductDel.message, 'Product deleted successfully');

  // Assert row still exists in database with deletedAt timestamp set
  const rawProductInDb = await db.prisma.product.findUnique({ where: { id: product.id } });
  assert.ok(rawProductInDb, 'Product record must still exist in DB table after HTTP soft-delete');
  assert.ok(rawProductInDb.deletedAt instanceof Date, 'Product.deletedAt must be set to a valid Date instance');

  // Assert product no longer appears in GET /api/products
  const resProductList = await fetch(`${baseUrl}/api/products`, { headers: authHeaders });
  assert.equal(resProductList.status, 200);
  const productList = await resProductList.json();
  const foundProductInList = productList.find(p => p.id === product.id);
  assert.equal(foundProductInList, undefined, 'Soft-deleted product must NOT appear in GET /api/products');

  // --- 3. HISTORICAL DOCUMENT INTEGRITY VERIFICATION ---
  const loadedOrder = await db.prisma.order.findUnique({
    where: { id: order.id },
    include: {
      customer: true,
      orderItems: {
        include: { product: true }
      }
    }
  });

  assert.ok(loadedOrder, 'Historical order must load successfully');
  assert.ok(loadedOrder.customer, 'Historical order must include customer object');
  assert.equal(loadedOrder.customer.id, customer.id, 'Loaded customer ID must match soft-deleted customer');
  assert.equal(loadedOrder.customer.name, 'Soft Delete Test Customer HTTP', 'Loaded customer name must be intact');

  assert.ok(loadedOrder.orderItems.length > 0, 'Historical order items must exist');
  assert.ok(loadedOrder.orderItems[0].product, 'Historical order item must include product object');
  assert.equal(loadedOrder.orderItems[0].product.id, product.id, 'Loaded product ID must match soft-deleted product');
  assert.equal(loadedOrder.orderItems[0].product.name, 'Soft Delete Test Product HTTP', 'Loaded product name must be intact');
});
