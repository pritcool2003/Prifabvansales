/**
 * M4.4.1 shared fixtures for the server contract tests (not a test file: the runner only picks *.test.js).
 * Every file that uses it runs against its OWN scratch database (scripts/run-tests.js), through the REAL API process.
 */
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');

function createKit(prefix) {
  const run = `${prefix}${Date.now().toString(36)}`;
  let seq = 0;
  const uniq = (p) => `${run}-${p}${++seq}`;
  const creds = {};
  const kit = { run, uniq, creds, tokens: {}, srv: null, call: null };

  kit.mkUser = async (key, role) => {
    const email = `${uniq(key)}@example.com`; const password = `Pw-${run}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 10), name: key, role } });
    creds[key] = { email, password, id: u.id, role };
    return u;
  };
  kit.start = async (users) => {
    await db.initializeData();
    for (const [key, role] of Object.entries(users)) await kit.mkUser(key, role);
    kit.srv = await startApi(); kit.call = caller(kit.srv);
    for (const key of Object.keys(users)) kit.tokens[key] = await login(kit.call, creds[key].email, creds[key].password);
    return kit;
  };
  kit.stop = async () => { if (kit.srv) await kit.srv.stop(); await db.prisma.$disconnect(); };

  kit.customer = (extra = {}) => db.prisma.customer.create({ data: { customerCode: uniq('C'), name: uniq('Cust'), ...extra } });
  kit.product = (extra = {}) => db.prisma.product.create({ data: { itemCode: uniq('P'), name: uniq('Prod'), price: 10, stockQuantity: 0, ...extra } });
  kit.warehouse = () => db.prisma.warehouse.create({ data: { name: uniq('WH') } });
  /** An invoice with an order for the customer (grand total in AED, VAT not modelled: the tests assert on grandTotal). */
  kit.invoice = async (customer, grandTotal) => {
    const order = await db.prisma.order.create({ data: { customerId: customer.id, orderNumber: uniq('O'), totalAmount: grandTotal } });
    return db.prisma.invoice.create({ data: { orderId: order.id, invoiceNo: uniq('I'), subtotal: grandTotal, grandTotal } });
  };
  return kit;
}

const num = (v) => Number(v);
const balance = (kit, token, customerId) => kit.call('GET', `/api/receivables/customers/${customerId}/balance`, token).then((r) => r.body);
const whStock = async (warehouseId, productId, status) => (await db.prisma.warehouseStock.findMany({ where: { warehouseId, productId, ...(status ? { stockStatus: status } : {}) } })).reduce((a, r) => a + r.quantity, 0);
const ledgerRows = (where) => db.prisma.stockLedger.findMany({ where, orderBy: { createdAt: 'asc' } });

module.exports = { createKit, num, balance, whStock, ledgerRows, db };
