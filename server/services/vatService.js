const VAT_RATES = Object.freeze({
  STANDARD5: 0.05,
  Standard5: 0.05,
  ZERO: 0,
  Zero: 0,
  EXEMPT: 0,
  Exempt: 0
});

// Half-up to 2 decimals via exponent notation, so 1.005 -> 1.01 (Math.round(1.005 * 100) / 100 gives 1.00 in binary floats).
const roundCurrency = (value) => {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return 0;
  const sign = n < 0 ? -1 : 1;
  return sign * Number(`${Math.round(`${Math.abs(n)}e2`)}e-2`);
};

const toMoney = (value) => roundCurrency(value).toFixed(2);

const getVatRate = (vatClass, fallbackPercentage) => {
  if (fallbackPercentage !== undefined && fallbackPercentage !== null && fallbackPercentage !== '') {
    return Number(fallbackPercentage) / 100;
  }
  return VAT_RATES[vatClass] ?? 0.05;
};

/**
 * Calculates a UAE VAT line with stable AED rounding.
 * Prices are treated as VAT-exclusive unless vatInclusive is true.
 */
function calculateLine({ quantity, unitPrice, discount = 0, vatClass = 'STANDARD5', vatPercentage, vatInclusive = false }) {
  const qty = Number(quantity || 0);
  const price = Number(unitPrice || 0);
  const lineDiscount = Number(discount || 0);
  const rate = getVatRate(vatClass, vatPercentage);
  const gross = Math.max(qty * price - lineDiscount, 0);

  if (vatInclusive) {
    const totalIncVat = roundCurrency(gross);
    const totalExVat = rate > 0 ? roundCurrency(totalIncVat / (1 + rate)) : totalIncVat;
    const vatAmount = roundCurrency(totalIncVat - totalExVat);
    return { quantity: qty, unitPrice: price, discount: lineDiscount, vatClass, vatRate: rate, totalExVat, vatAmount, totalIncVat };
  }

  const totalExVat = roundCurrency(gross);
  const vatAmount = roundCurrency(totalExVat * rate);
  const totalIncVat = roundCurrency(totalExVat + vatAmount);
  return { quantity: qty, unitPrice: price, discount: lineDiscount, vatClass, vatRate: rate, totalExVat, vatAmount, totalIncVat };
}

/**
 * Split an invoice-level discount across lines in proportion to line value (largest remainder, in fils) so the
 * parts add up exactly to the discount. UAE VAT: a discount reduces the taxable amount of the lines it applies to.
 */
function allocateInvoiceDiscount(lineValues, discount) {
  const valueFils = lineValues.map((v) => Math.round(roundCurrency(v) * 100));
  const sumFils = valueFils.reduce((s, v) => s + v, 0);
  const discountFils = Math.round(roundCurrency(discount) * 100);
  if (discountFils <= 0 || sumFils <= 0) return lineValues.map(() => 0);
  const capped = Math.min(discountFils, sumFils);
  const raw = valueFils.map((v) => (v * capped) / sumFils);
  const parts = raw.map(Math.floor);
  let remainder = capped - parts.reduce((s, v) => s + v, 0);
  raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((x, y) => y.frac - x.frac || x.i - y.i)
    .forEach(({ i }) => { if (remainder > 0 && parts[i] < valueFils[i]) { parts[i] += 1; remainder -= 1; } });
  return parts.map((part) => part / 100);
}

function calculateInvoice(lines, options = {}) {
  const inclusive = options.vatInclusive === true;
  const gross = lines.map((l) => Math.max(Number(l.quantity || 0) * Number(l.unitPrice || 0) - Number(l.discount || 0), 0));
  const shares = allocateInvoiceDiscount(gross, options.invoiceDiscount || 0);
  const calculatedLines = lines.map((line, i) => {
    const calc = calculateLine({ ...line, discount: Number(line.discount || 0) + shares[i], vatInclusive: inclusive });
    return { ...calc, itemDiscount: Number(line.discount || 0), invoiceDiscountShare: shares[i] };
  });
  const subtotal = roundCurrency(calculatedLines.reduce((sum, line) => sum + line.totalExVat, 0));
  const taxTotal = roundCurrency(calculatedLines.reduce((sum, line) => sum + line.vatAmount, 0));
  const grandTotal = roundCurrency(subtotal + taxTotal);
  const vatBreakdown = calculatedLines.reduce((acc, line) => {
    const key = `${roundCurrency(line.vatRate * 100).toFixed(2)}%`;
    acc[key] = roundCurrency((acc[key] || 0) + line.vatAmount);
    return acc;
  }, {});

  return { lines: calculatedLines, subtotal, taxTotal, grandTotal, vatBreakdown, invoiceDiscount: roundCurrency(shares.reduce((x, y) => x + y, 0)) };
}

/**
 * Credit for returning `qty` of a line originally invoiced as origQty with ex-VAT value origExVat.
 * Cumulative credit is proportional and rounded half-up, and each return is the DIFFERENCE of cumulative credits,
 * so any sequence of partial returns that totals origQty credits exactly the original ex-VAT and VAT (never more).
 */
function proportionalCredit({ origExVat, origVat, origQty, priorQty = 0, qty }) {
  const cum = (v, q) => roundCurrency((Number(v) * q) / origQty);
  const totalExVat = roundCurrency(cum(origExVat, priorQty + qty) - cum(origExVat, priorQty));
  const vatAmount = roundCurrency(cum(origVat, priorQty + qty) - cum(origVat, priorQty));
  return { totalExVat, vatAmount, totalIncVat: roundCurrency(totalExVat + vatAmount) };
}

function calculatePaymentStatus(invoiceTotal, paidAmount) {
  const total = roundCurrency(invoiceTotal);
  const paid = roundCurrency(paidAmount);
  if (paid <= 0) return 'OPEN';
  if (paid >= total) return 'PAID';
  return 'PARTIALLY_PAID';
}

module.exports = {
  VAT_RATES,
  allocateInvoiceDiscount,
  roundCurrency,
  toMoney,
  getVatRate,
  calculateLine,
  calculateInvoice,
  proportionalCredit,
  calculatePaymentStatus
};
