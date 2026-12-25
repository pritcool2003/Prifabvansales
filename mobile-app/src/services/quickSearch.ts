/**
 * Quick search on the phone (2026-12-25). Each record's searchable text is lower-cased once and kept, so typing over tens of
 * thousands of products stays smooth. Words may be typed in any order; an exact code or barcode comes first.
 */
const textCache = new WeakMap<object, string>();
const CODES = ['sku', 'barcode', 'itemCode', 'item_code', 'customerCode', 'customer_code'];
const FIELDS = ['name', ...CODES, 'phone', 'city', 'email'];
const codeOf = (r: any) => CODES.map((k) => String(r[k] || '').toLowerCase());

function textOf(r: any): string {
  let s = textCache.get(r);
  if (s === undefined) { s = FIELDS.map((k) => r[k]).filter(Boolean).join(' ').toLowerCase(); textCache.set(r, s); }
  return s;
}

export function quickSearch<T extends object>(rows: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  const words = q.split(/\s+/);
  const first: T[] = []; const start: T[] = []; const rest: T[] = [];
  for (const r of rows) {
    const text = textOf(r);
    if (!words.every((w) => text.includes(w))) continue;
    if (codeOf(r).includes(q)) first.push(r); else if (text.startsWith(q)) start.push(r); else rest.push(r);
  }
  return [...first, ...start, ...rest];
}

/** The record whose code, barcode or name is exactly what was scanned. */
export function findByCode<T extends object>(rows: T[], code: string): T | undefined {
  const c = String(code || '').trim().toLowerCase();
  if (!c) return undefined;
  return rows.find((r) => codeOf(r).includes(c)) || rows.find((r: any) => String(r.name || '').toLowerCase() === c);
}
