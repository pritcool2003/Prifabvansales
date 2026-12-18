/**
 * M4.4.5B: pure logic for safe single-invoice collection entry (no React Native imports, so it is unit-tested on the server side
 * by transpiling this file).
 *
 * Rules (the SERVER stays authoritative; these checks only stop mistakes before they are queued):
 *  - the invoice can only be one of the customer's OPEN invoices from the server statement (never PAID, CANCELLED or zero balance);
 *  - the amount is a positive number with at most two decimals, never rounded or clipped for the user;
 *  - the amount may not exceed the displayed outstanding balance (compared in whole fils, so float noise cannot matter);
 *  - cached statement data is labelled as possibly out of date.
 */

export type SelectableInvoice = {
  id: string;
  invoiceNo: string;
  outstanding: number; // AED, normalised to a number (a replayed/cached response may carry strings)
  status: string;
  grandTotal: number | null;
  ageDays: number | null;
  date: string | null;
};

export type AmountCheck =
  | { ok: true; amount: number }
  | { ok: false; code: 'REQUIRED' | 'FORMAT' | 'PRECISION' | 'NOT_POSITIVE' | 'NO_INVOICE' | 'EXCEEDS_OUTSTANDING'; error: string };

const EXCLUDED_STATUSES = new Set(['PAID', 'CANCELLED', 'CANCELED']);

const toNumber = (value: unknown): number => {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
};

/** Whole fils (1 AED = 100 fils) of a server-computed amount; NaN when it is not a usable number. */
const toFils = (value: unknown): number => {
  const n = toNumber(value);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};

/** Open invoices of the statement that may be collected against: positive outstanding and not PAID / CANCELLED. */
export function selectableInvoices(statement: any): SelectableInvoice[] {
  const rows = statement && Array.isArray(statement.openInvoices) ? statement.openInvoices : [];
  const result: SelectableInvoice[] = [];
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id) continue;
    const status = String(row.status || '').toUpperCase();
    if (EXCLUDED_STATUSES.has(status)) continue;
    const fils = toFils(row.outstanding);
    if (!Number.isFinite(fils) || fils <= 0) continue;
    const grandTotal = toNumber(row.grandTotal);
    const ageDays = toNumber(row.ageDays);
    result.push({
      id: row.id,
      invoiceNo: String(row.invoiceNo || row.invoice_no || row.id),
      outstanding: fils / 100,
      status,
      grandTotal: Number.isFinite(grandTotal) ? grandTotal : null,
      ageDays: Number.isFinite(ageDays) ? ageDays : null,
      date: row.date ? String(row.date) : null,
    });
  }
  return result;
}

const aed = (fils: number) => `AED ${(fils / 100).toFixed(2)}`;

/**
 * Validate the typed amount against the selected invoice's outstanding balance. Returns the exact amount the user typed
 * (as a number) or the first problem found. Nothing is rounded: more than two decimals is an error, not a rounding.
 */
export function validateCollectionAmount(raw: string, outstanding: unknown): AmountCheck {
  const text = String(raw ?? '').trim();
  if (!text) return { ok: false, code: 'REQUIRED', error: 'Enter the amount received.' };
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return { ok: false, code: 'FORMAT', error: 'Enter digits with an optional dot, for example 125.50 (no signs, commas or letters; start with a digit).' };
  }
  const [whole, decimals = ''] = text.split('.');
  if (whole.length > 9) return { ok: false, code: 'FORMAT', error: 'That amount is too large.' };
  if (decimals.length > 2) {
    return { ok: false, code: 'PRECISION', error: 'Use at most 2 decimal places, for example 10.05. The amount is not rounded for you.' };
  }
  const fils = Number(whole) * 100 + Number((decimals + '00').slice(0, 2));
  if (fils <= 0) return { ok: false, code: 'NOT_POSITIVE', error: 'The amount must be greater than zero.' };
  const outstandingFils = toFils(outstanding);
  if (!Number.isFinite(outstandingFils)) return { ok: false, code: 'NO_INVOICE', error: 'Select an invoice first.' };
  if (fils > outstandingFils) {
    return { ok: false, code: 'EXCEEDS_OUTSTANDING', error: `The amount cannot exceed the outstanding balance of ${aed(outstandingFils)}.` };
  }
  return { ok: true, amount: fils / 100 };
}

export type StatementFreshness = { kind: 'fresh' | 'cached' | 'stale' | 'unknown'; advisory: boolean; text: string };

const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Words for the banner above the invoice list: live server data versus an offline copy that may be out of date. */
export function describeStatementFreshness(info: { cached: boolean; asOf?: string | null } | null | undefined, now: number = Date.now()): StatementFreshness {
  const asOf = info?.asOf ? Date.parse(info.asOf) : NaN;
  if (!info?.cached) {
    return { kind: 'fresh', advisory: false, text: Number.isFinite(asOf) ? `Balances loaded from the server (${stamp(asOf)}).` : 'Balances loaded from the server.' };
  }
  const tail = 'Balances may have changed since then; the server checks the amount again when this collection syncs and may refuse it.';
  if (!Number.isFinite(asOf)) return { kind: 'unknown', advisory: true, text: `Offline copy of the balances (time unknown, possibly out of date). ${tail}` };
  if (now - asOf > DAY_MS) {
    return { kind: 'stale', advisory: true, text: `Offline copy from ${stamp(asOf)}, more than a day old and probably out of date. ${tail}` };
  }
  return { kind: 'cached', advisory: true, text: `Offline copy from ${stamp(asOf)}, may be out of date. ${tail}` };
}
