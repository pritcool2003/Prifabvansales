// M4.7 UAE VAT policy tests (pure functions, no database). Policy: docs/product-audit/VAT_POLICY.md
const test = require('node:test');
const assert = require('node:assert/strict');
const vat = require('./services/vatService');

test('exclusive / inclusive pricing reconcile to the shelf price', () => {
  for (const price of [0.01, 0.99, 9.99, 10.5, 105, 1234.56]) {
    const inc = vat.calculateLine({ quantity: 1, unitPrice: price, vatInclusive: true });
    assert.equal(vat.roundCurrency(inc.totalExVat + inc.vatAmount), price);
  }
  const ex = vat.calculateLine({ quantity: 3, unitPrice: 10.1 });
  assert.deepEqual([ex.totalExVat, ex.vatAmount, ex.totalIncVat], [30.3, 1.52, 31.82]);
});

test('line discount reduces the taxable value; multiple rates in one invoice break down per rate', () => {
  const inv = vat.calculateInvoice([
    { quantity: 2, unitPrice: 50, discount: 10 },                   // 90 @5% = 4.50
    { quantity: 1, unitPrice: 20, vatClass: 'ZERO' },               // 20 @0%
    { quantity: 1, unitPrice: 15, vatClass: 'EXEMPT' },             // 15 exempt
  ]);
  assert.equal(inv.subtotal, 125);
  assert.equal(inv.taxTotal, 4.5);
  assert.equal(inv.grandTotal, 129.5);
  assert.deepEqual(inv.vatBreakdown, { '5.00%': 4.5, '0.00%': 0 });
});

test('invoice-level discount is spread pro rata before VAT and adds up exactly', () => {
  const inv = vat.calculateInvoice([{ quantity: 1, unitPrice: 10 }, { quantity: 1, unitPrice: 10 }, { quantity: 1, unitPrice: 10 }], { invoiceDiscount: 1 });
  assert.equal(inv.invoiceDiscount, 1);
  assert.equal(inv.subtotal, 29);
  assert.equal(inv.lines.reduce((s, l) => s + l.invoiceDiscountShare, 0).toFixed(2), '1.00');
});

test('multi-line rounding: VAT is rounded per line and summed (never 5% of the subtotal)', () => {
  const lines = Array.from({ length: 10 }, () => ({ quantity: 1, unitPrice: 0.1 })); // each 0.005 -> 0.01 half-up
  const inv = vat.calculateInvoice(lines);
  assert.equal(inv.taxTotal, 0.1, 'ten lines of 0.10: each line VAT 0.005 rounds to 0.01');
  assert.equal(vat.roundCurrency(inv.subtotal * 0.05), 0.05, 'whereas invoice-level rounding would give 0.05');
});

test('partial returns credit exactly the original ex-VAT and VAT, whatever the order and split', () => {
  const orig = { origExVat: 30.3, origVat: vat.calculateLine({ quantity: 1, unitPrice: 30.3 }).vatAmount, origQty: 3 };
  // 1 + 1 + 1
  let prior = 0; let ex = 0; let vt = 0;
  for (let i = 0; i < 3; i++) { const c = vat.proportionalCredit({ ...orig, priorQty: prior, qty: 1 }); ex += c.totalExVat; vt += c.vatAmount; prior += 1; }
  assert.equal(vat.roundCurrency(ex), 30.3); assert.equal(vat.roundCurrency(vt), orig.origVat);
  // 2 + 1
  const a = vat.proportionalCredit({ ...orig, priorQty: 0, qty: 2 }); const b = vat.proportionalCredit({ ...orig, priorQty: 2, qty: 1 });
  assert.equal(vat.roundCurrency(a.totalExVat + b.totalExVat), 30.3);
  assert.equal(vat.roundCurrency(a.vatAmount + b.vatAmount), orig.origVat);
  // naive per-unit credit would over-credit: 3 x round(10.1 * 5%) = 1.53 > 1.52 invoiced
  const naive = 3 * vat.calculateLine({ quantity: 1, unitPrice: 10.1 }).vatAmount;
  assert.ok(naive > orig.origVat, 'documents the defect the cumulative method removes');
});

test('credit note and debit note totals follow the same line arithmetic', () => {
  const credit = vat.calculateInvoice([{ quantity: 2, unitPrice: 12.35 }]);
  const debit = vat.calculateInvoice([{ quantity: 1, unitPrice: 25 }], {});
  assert.equal(credit.grandTotal, vat.roundCurrency(credit.subtotal + credit.taxTotal));
  assert.equal(debit.taxTotal, 1.25);
});
