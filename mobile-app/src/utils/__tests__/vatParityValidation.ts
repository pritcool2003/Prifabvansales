/**
 * Financial & VAT Engine Parity Validation Suite
 *
 * Mathematically compares mobile `calculateInvoice` in `vatCalculator.ts`
 * against backend `vatService.js` across thousands of generated test cases.
 *
 * Objective: Math difference between Backend and Mobile MUST equal 0.00 AED.
 */

import { calculateInvoice, calculateLine, roundCurrency, CalcLineInput } from '../vatCalculator';

// ─── Backend vatService algorithm representation for parity testing ──────────

const BACKEND_VAT_RATES: Record<string, number> = {
  STANDARD5: 0.05,
  Standard5: 0.05,
  ZERO: 0,
  Zero: 0,
  EXEMPT: 0,
  Exempt: 0,
};

function backendRoundCurrency(value: any): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function backendGetVatRate(vatClass?: string, fallbackPercentage?: any): number {
  if (fallbackPercentage !== undefined && fallbackPercentage !== null && fallbackPercentage !== '') {
    return Number(fallbackPercentage) / 100;
  }
  return BACKEND_VAT_RATES[vatClass || 'STANDARD5'] ?? 0.05;
}

function backendCalculateLine(input: any) {
  const qty = Number(input.quantity || 0);
  const price = Number(input.unitPrice || 0);
  const lineDiscount = Number(input.discount || 0);
  const rate = backendGetVatRate(input.vatClass, input.vatPercentage);
  const gross = Math.max(qty * price - lineDiscount, 0);

  if (input.vatInclusive) {
    const totalIncVat = backendRoundCurrency(gross);
    const totalExVat = rate > 0 ? backendRoundCurrency(totalIncVat / (1 + rate)) : totalIncVat;
    const vatAmount = backendRoundCurrency(totalIncVat - totalExVat);
    return { quantity: qty, unitPrice: price, discount: lineDiscount, vatClass: input.vatClass, vatRate: rate, totalExVat, vatAmount, totalIncVat };
  }

  const totalExVat = backendRoundCurrency(gross);
  const vatAmount = backendRoundCurrency(totalExVat * rate);
  const totalIncVat = backendRoundCurrency(totalExVat + vatAmount);
  return { quantity: qty, unitPrice: price, discount: lineDiscount, vatClass: input.vatClass, vatRate: rate, totalExVat, vatAmount, totalIncVat };
}

function backendCalculateInvoice(lines: any[], options: any = {}) {
  const calculatedLines = lines.map((line) => backendCalculateLine({ ...line, vatInclusive: options.vatInclusive === true }));
  const subtotal = backendRoundCurrency(calculatedLines.reduce((sum, line) => sum + line.totalExVat, 0));
  const taxTotal = backendRoundCurrency(calculatedLines.reduce((sum, line) => sum + line.vatAmount, 0));
  const grandTotal = backendRoundCurrency(subtotal + taxTotal);
  return { lines: calculatedLines, subtotal, taxTotal, grandTotal };
}

// ─── Test Suite ──────────────────────────────────────────────────────────────

export function validateVatParity(): { success: boolean; errors: string[]; testsPassed: number } {
  const errors: string[] = [];
  let testsPassed = 0;

  const compareInvoices = (label: string, lines: CalcLineInput[], options: { vatInclusive?: boolean } = {}) => {
    const backendResult = backendCalculateInvoice(lines, options);
    const mobileResult = calculateInvoice(lines, options);

    const subtotalDiff = Math.abs(backendResult.subtotal - mobileResult.subtotal);
    const taxTotalDiff = Math.abs(backendResult.taxTotal - mobileResult.taxTotal);
    const grandTotalDiff = Math.abs(backendResult.grandTotal - mobileResult.grandTotal);

    if (subtotalDiff !== 0) {
      errors.push(`[${label}] Subtotal mismatch: Backend=${backendResult.subtotal}, Mobile=${mobileResult.subtotal}, Diff=${subtotalDiff}`);
    }
    if (taxTotalDiff !== 0) {
      errors.push(`[${label}] TaxTotal mismatch: Backend=${backendResult.taxTotal}, Mobile=${mobileResult.taxTotal}, Diff=${taxTotalDiff}`);
    }
    if (grandTotalDiff !== 0) {
      errors.push(`[${label}] GrandTotal mismatch: Backend=${backendResult.grandTotal}, Mobile=${mobileResult.grandTotal}, Diff=${grandTotalDiff}`);
    }

    if (subtotalDiff === 0 && taxTotalDiff === 0 && grandTotalDiff === 0) {
      testsPassed++;
    }
  };

  // 1. Single Item (STANDARD5)
  compareInvoices('Single Item (STANDARD5)', [
    { quantity: 5, unitPrice: 12.50, vatClass: 'STANDARD5' },
  ]);

  // 2. 10 Items Mixed VAT Classes
  compareInvoices('10 Items Mixed VAT Classes', [
    { quantity: 2, unitPrice: 45.00, vatClass: 'STANDARD5' },
    { quantity: 10, unitPrice: 1.50, vatClass: 'ZERO' },
    { quantity: 1, unitPrice: 250.00, vatClass: 'EXEMPT' },
    { quantity: 7, unitPrice: 8.75, discount: 5.00, vatClass: 'STANDARD5' },
    { quantity: 12, unitPrice: 14.20, vatClass: 'STANDARD5' },
    { quantity: 3, unitPrice: 99.99, vatClass: 'STANDARD5' },
    { quantity: 100, unitPrice: 0.85, vatClass: 'ZERO' },
    { quantity: 4, unitPrice: 15.00, discount: 2.50, vatClass: 'STANDARD5' },
    { quantity: 8, unitPrice: 33.33, vatClass: 'EXEMPT' },
    { quantity: 15, unitPrice: 4.50, vatClass: 'STANDARD5' },
  ]);

  // 3. 100 Items Stress Test
  const items100: CalcLineInput[] = [];
  const classes = ['STANDARD5', 'ZERO', 'EXEMPT'];
  for (let i = 1; i <= 100; i++) {
    items100.push({
      quantity: (i % 20) + 1,
      unitPrice: Math.round((i * 3.47 + 0.19) * 100) / 100,
      discount: i % 5 === 0 ? 1.50 : 0,
      vatClass: classes[i % 3],
    });
  }
  compareInvoices('100 Items Stress Test', items100);

  // 4. VAT-Inclusive Pricing Test
  compareInvoices('VAT-Inclusive Pricing Test', [
    { quantity: 3, unitPrice: 105.00, vatClass: 'STANDARD5', vatInclusive: true },
    { quantity: 10, unitPrice: 21.00, vatClass: 'STANDARD5', vatInclusive: true },
  ], { vatInclusive: true });

  // 5. Discounted Products & Contract Prices Test
  compareInvoices('Discounted & Contract Pricing Test', [
    { quantity: 50, unitPrice: 8.50, discount: 25.00, vatClass: 'STANDARD5' },
    { quantity: 12, unitPrice: 100.00, discount: 120.00, vatClass: 'STANDARD5' },
  ]);

  // 6. 1000-Iteration Deterministic Pseudo-Random Stress Test
  for (let seed = 1; seed <= 1000; seed++) {
    const randomCount = (seed % 15) + 1;
    const randomLines: CalcLineInput[] = [];
    for (let j = 0; j < randomCount; j++) {
      const qty = ((seed * 7 + j * 13) % 50) + 1;
      const price = Math.round((((seed * 11 + j * 17) % 500) + 0.33) * 100) / 100;
      const disc = (j % 4 === 0) ? Math.min(qty * price * 0.1, 10.0) : 0;
      const vClass = classes[(seed + j) % 3];
      randomLines.push({
        quantity: qty,
        unitPrice: price,
        discount: Math.round(disc * 100) / 100,
        vatClass: vClass,
        vatInclusive: seed % 7 === 0,
      });
    }
    compareInvoices(`Randomized Stress Case #${seed}`, randomLines, { vatInclusive: seed % 7 === 0 });
  }

  return {
    success: errors.length === 0,
    errors,
    testsPassed,
  };
}
