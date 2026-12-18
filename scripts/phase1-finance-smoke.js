const assert = require('assert');
const {
  calculateInvoice,
  calculatePaymentStatus,
  roundCurrency,
  toMoney
} = require('../server/services/vatService');

const invoice = calculateInvoice([
  { quantity: 2, unitPrice: 10, vatClass: 'STANDARD5' },
  { quantity: 1, unitPrice: 5, vatClass: 'ZERO' },
  { quantity: 3, unitPrice: 2.333, vatClass: 'STANDARD5' }
]);

assert.strictEqual(toMoney(invoice.subtotal), '32.00');
assert.strictEqual(toMoney(invoice.taxTotal), '1.35');
assert.strictEqual(toMoney(invoice.grandTotal), '33.35');
assert.strictEqual(calculatePaymentStatus(invoice.grandTotal, 0), 'OPEN');
assert.strictEqual(calculatePaymentStatus(invoice.grandTotal, 10), 'PARTIALLY_PAID');
assert.strictEqual(calculatePaymentStatus(invoice.grandTotal, 33.35), 'PAID');
assert.strictEqual(roundCurrency(1.005), 1.01);

console.log('Phase 1 finance smoke checks passed');
