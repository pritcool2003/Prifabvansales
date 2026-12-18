const assert = require('assert');
const {
  calculateDenominationTotal,
  normalizeDenominations,
  normalizeExpenseLines,
  summarizeCollectionRows
} = require('../server/services/settlementService');

const denominations = normalizeDenominations([
  { denomination: 100, count: 2 },
  { denomination: 50, count: 1 },
  { denomination: 0.5, count: 4 }
]);

assert.strictEqual(calculateDenominationTotal(denominations), 252);
assert.deepStrictEqual(denominations.map((item) => item.amount), [200, 50, 2]);

const collectionTotals = summarizeCollectionRows([
  { method: 'CASH', amount: 150, collectedAt: new Date() },
  { method: 'CARD', amount: 75.25, collectedAt: new Date() },
  { method: 'UPI', amount: 24.75, collectedAt: new Date() },
  { method: 'CHEQUE', amount: 40, collectedAt: new Date(Date.now() + 86400000) }
]);

assert.strictEqual(collectionTotals.totalCashCollections, 150);
assert.strictEqual(collectionTotals.totalCardCollections, 75.25);
assert.strictEqual(collectionTotals.totalDigitalCollections, 24.75);
assert.strictEqual(collectionTotals.totalPdcCollections, 40);

const expenses = normalizeExpenseLines([
  { category: 'fuel', amount: 25.125, receiptUrl: '/uploads/fuel.jpg' },
  { category: 'parking', amount: 10 }
]);

assert.strictEqual(expenses[0].category, 'FUEL');
assert.strictEqual(expenses[0].amount, 25.13);
assert.strictEqual(expenses[1].category, 'PARKING');

console.log('Phase 5 settlement smoke checks passed');
