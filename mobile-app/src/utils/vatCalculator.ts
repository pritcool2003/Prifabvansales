/**
 * UAE Financial & VAT Engine for Mobile Application
 *
 * MATHEMATICALLY IDENTICAL TO BACKEND (`server/services/vatService.js`).
 *
 * Rules:
 *   1. Half-up currency rounding using Math.round((val + Number.EPSILON) * 100) / 100.
 *   2. Line-item rounding before invoice aggregation to prevent floating point accumulation drift.
 *   3. Support for all UAE VAT Classes:
 *        - STANDARD5 (5%)
 *        - ZERO (0%)
 *        - EXEMPT (0%)
 *   4. VAT-exclusive and VAT-inclusive calculation modes.
 *   5. Guarantees 0.00 AED discrepancy against backend invoice generation.
 */

export const VAT_RATES: Record<string, number> = Object.freeze({
  STANDARD5: 0.05,
  Standard5: 0.05,
  ZERO: 0,
  Zero: 0,
  EXEMPT: 0,
  Exempt: 0,
});

export const roundCurrency = (value: number | string | null | undefined): number => {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return 0;
  const sign = n < 0 ? -1 : 1;
  return sign * Number(`${Math.round(Number(`${Math.abs(n)}e2`))}e-2`);
};

export const toMoney = (value: number | string | null | undefined): string => {
  return roundCurrency(value).toFixed(2);
};

export const getVatRate = (
  vatClass?: string | null,
  fallbackPercentage?: number | string | null
): number => {
  if (
    fallbackPercentage !== undefined &&
    fallbackPercentage !== null &&
    fallbackPercentage !== ''
  ) {
    const parsed = Number(fallbackPercentage);
    if (Number.isFinite(parsed)) {
      return parsed / 100;
    }
  }
  if (!vatClass) return 0.05;
  return VAT_RATES[vatClass] ?? 0.05;
};

export interface CalcLineInput {
  quantity: number;
  unitPrice: number;
  discount?: number;
  vatClass?: string;
  vatPercentage?: number | string;
  vatInclusive?: boolean;
}

export interface CalculatedLine {
  quantity: number;
  unitPrice: number;
  discount: number;
  vatClass: string;
  vatRate: number;
  totalExVat: number;
  vatAmount: number;
  totalIncVat: number;
}

export interface CalculatedInvoice {
  lines: CalculatedLine[];
  subtotal: number;
  taxTotal: number;
  grandTotal: number;
  vatBreakdown: Record<string, number>;
}

/**
 * Calculates a single line item with stable AED half-up rounding.
 */
export function calculateLine(input: CalcLineInput): CalculatedLine {
  const qty = Number(input.quantity || 0);
  const price = Number(input.unitPrice || 0);
  const lineDiscount = Number(input.discount || 0);
  const vatClass = input.vatClass || 'STANDARD5';
  const rate = getVatRate(vatClass, input.vatPercentage);
  const gross = Math.max(qty * price - lineDiscount, 0);
  const isInclusive = input.vatInclusive === true;

  if (isInclusive) {
    const totalIncVat = roundCurrency(gross);
    const totalExVat = rate > 0 ? roundCurrency(totalIncVat / (1 + rate)) : totalIncVat;
    const vatAmount = roundCurrency(totalIncVat - totalExVat);
    return {
      quantity: qty,
      unitPrice: price,
      discount: lineDiscount,
      vatClass,
      vatRate: rate,
      totalExVat,
      vatAmount,
      totalIncVat,
    };
  }

  const totalExVat = roundCurrency(gross);
  const vatAmount = roundCurrency(totalExVat * rate);
  const totalIncVat = roundCurrency(totalExVat + vatAmount);

  return {
    quantity: qty,
    unitPrice: price,
    discount: lineDiscount,
    vatClass,
    vatRate: rate,
    totalExVat,
    vatAmount,
    totalIncVat,
  };
}

/**
 * Split an invoice-level discount across lines in proportion to line value (largest remainder, in fils)
 * so the parts add up exactly to the discount. Matches `server/services/vatService.js`.
 */
export function allocateInvoiceDiscount(lineValues: number[], discount: number): number[] {
  const valueFils = lineValues.map((v) => Math.round(roundCurrency(v) * 100));
  const sumFils = valueFils.reduce((s, v) => s + v, 0);
  const discountFils = Math.round(roundCurrency(discount) * 100);
  if (discountFils <= 0 || sumFils <= 0) return lineValues.map(() => 0);
  const capped = Math.min(discountFils, sumFils);
  const raw = valueFils.map((v) => (v * capped) / sumFils);
  const parts = raw.map(Math.floor);
  let remainder = capped - parts.reduce((s, v) => s + v, 0);
  raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((x, y) => y.frac - x.frac || x.i - y.i)
    .forEach(({ i }) => {
      if (remainder > 0 && parts[i] < valueFils[i]) {
        parts[i] += 1;
        remainder -= 1;
      }
    });
  return parts.map((part) => part / 100);
}

/**
 * Credit for returning `qty` of a line originally invoiced as `origQty` with ex-VAT value `origExVat`.
 * Matches `server/services/vatService.js`.
 */
export function proportionalCredit({
  origExVat,
  origVat,
  origQty,
  priorQty = 0,
  qty,
}: {
  origExVat: number;
  origVat: number;
  origQty: number;
  priorQty?: number;
  qty: number;
}): { totalExVat: number; vatAmount: number; totalIncVat: number } {
  if (!origQty || origQty <= 0) return { totalExVat: 0, vatAmount: 0, totalIncVat: 0 };
  const cum = (v: number, q: number) => roundCurrency((Number(v) * q) / origQty);
  const totalExVat = roundCurrency(cum(origExVat, priorQty + qty) - cum(origExVat, priorQty));
  const vatAmount = roundCurrency(cum(origVat, priorQty + qty) - cum(origVat, priorQty));
  return { totalExVat, vatAmount, totalIncVat: roundCurrency(totalExVat + vatAmount) };
}

/**
 * Calculates an entire invoice / order cart.
 * Mathematically identical to backend `calculateInvoice` in `vatService.js`.
 */
export function calculateInvoice(
  lines: CalcLineInput[],
  options: { vatInclusive?: boolean; invoiceDiscount?: number } = {}
): CalculatedInvoice {
  const gross = lines.map((l) =>
    Math.max(Number(l.quantity || 0) * Number(l.unitPrice || 0) - Number(l.discount || 0), 0)
  );
  const shares = allocateInvoiceDiscount(gross, options.invoiceDiscount || 0);
  const calculatedLines = lines.map((line, i) =>
    calculateLine({
      ...line,
      discount: Number(line.discount || 0) + shares[i],
      vatInclusive: options.vatInclusive === true,
    })
  );

  const subtotal = roundCurrency(
    calculatedLines.reduce((sum, line) => sum + line.totalExVat, 0)
  );
  const taxTotal = roundCurrency(
    calculatedLines.reduce((sum, line) => sum + line.vatAmount, 0)
  );
  const grandTotal = roundCurrency(subtotal + taxTotal);

  const vatBreakdown = calculatedLines.reduce((acc, line) => {
    const key = `${roundCurrency(line.vatRate * 100).toFixed(2)}%`;
    acc[key] = roundCurrency((acc[key] || 0) + line.vatAmount);
    return acc;
  }, {} as Record<string, number>);

  return {
    lines: calculatedLines,
    subtotal,
    taxTotal,
    grandTotal,
    vatBreakdown,
  };
}

export function calculatePaymentStatus(
  invoiceTotal: number,
  paidAmount: number
): 'OPEN' | 'PARTIALLY_PAID' | 'PAID' {
  const total = roundCurrency(invoiceTotal);
  const paid = roundCurrency(paidAmount);
  if (paid <= 0) return 'OPEN';
  if (paid >= total) return 'PAID';
  return 'PARTIALLY_PAID';
}
