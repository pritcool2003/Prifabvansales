/**
 * Arabic for the office app (2026-12-25). Pages are written in English; every text is looked up here at the moment it is drawn
 * (see jsx/jsx-runtime.ts), so a page needs no special code. Texts live in ar.json; {0} stands for a changing part.
 * A text that is not in the list stays English: `node scripts/i18n/extract.js` lists those, and a test keeps the list empty.
 * The dictionary is loaded only when somebody chooses Arabic.
 */
type Dict = Record<string, string>;
let exact: Map<string, string> | null = null;
let loose: Map<string, string> = new Map();
let afterNumber: Dict = {};
let patterns: { first: string; re: RegExp; out: string; short: boolean }[] = [];
const cache = new Map<string, string>();

const key = (s: string) => s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function setDictionary(raw: any | null) {
  cache.clear(); patterns = []; loose = new Map(); exact = null; afterNumber = {};
  if (!raw) return;
  const { _after_number, ...dict } = raw as { _after_number: Dict } & Dict;
  afterNumber = _after_number || {};
  exact = new Map(Object.entries(dict as Dict));
  exact.forEach((ar, en) => {
    if (/\{\d\}/.test(en)) {
      const fixed = en.replace(/\{\d\}/g, '').replace(/[^A-Za-z]/g, '').length;
      if (fixed < 2) return;
      patterns.push({ first: en.split('{')[0], re: new RegExp(`^${en.split(/\{\d\}/).map(esc).join('([\\s\\S]+?)')}$`), out: ar, short: fixed < 20 });
    } else loose.set(key(en), ar);
  });
  // the pattern with the most fixed words wins
  patterns.sort((a, b) => b.re.source.length - a.re.source.length);
}
export const isArabic = () => exact !== null;

function lookup(s: string, depth: number): string | null {
  const direct = exact!.get(s) ?? loose.get(key(s));
  if (direct !== undefined) return direct;
  // "Reason *", "Saving…", "Total:" are the same words with a mark
  for (const mark of [/^([:,.•·\s]*)([\s\S]*?)([\s:.…*,·]*)$/, /^([(:,•·|\-–—\s]*)([\s\S]*?)([\s:.…*,;!?)·–—-]*)$/]) {
    const m = s.match(mark);
    if (!m || !m[2] || !(m[1] || m[3])) continue;
    const inner = exact!.get(m[2]) ?? loose.get(key(m[2])) ?? (m[1] || m[3] ? pattern(m[2], depth) : null);
    if (inner != null) return m[1].replace(/,/g, '،') + inner + m[3].replace(/,/g, '،').replace(/\?/g, '؟').replace(/;/g, '؛');
  }
  const whole = pattern(s, depth);
  if (whole !== null || depth > 0 || !s.includes(' · ')) return whole;
  // a line of several facts: "Van sale · 25 Dec 2026"
  const parts = s.split(' · '); const done = parts.map((x) => lookup(x, 1) ?? x);
  return done.some((x, i) => x !== parts[i]) ? done.join(' · ') : null;
}

function pattern(s: string, depth: number): string | null {
  if (depth > 2 || s.length > 600) return null;
  for (const p of patterns) {
    if (p.first && !s.startsWith(p.first)) continue;
    const hit = p.re.exec(s);
    if (!hit) continue;
    const parts = hit.slice(1).map((x) => ({ x, ar: lookup(x, depth + 1) }));
    // "Failed to {0}" must not turn an unknown sentence into half Arabic, half English
    if (p.short && parts.some(({ x, ar }) => ar === null && /(^|\s)[a-z]{3,}(?=[\s.,;)]|$)/.test(x))) continue;
    return p.out.replace(/\{(\d)\}/g, (_, i) => parts[Number(i)]?.ar ?? parts[Number(i)]?.x ?? '');
  }
  return null;
}

/** Arabic for a text, or the text itself. Spaces at the ends are kept. */
export function translate(text: string): string {
  if (!exact || !/[A-Za-z]{2}/.test(text)) return text;
  let out = cache.get(text);
  if (out === undefined) {
    const lead = text.match(/^\s*/)![0]; const tail = text.match(/\s*$/)![0]; const core = text.trim().replace(/\s+/g, ' ');
    const counted = lead && afterNumber[core];
    const hit = counted || lookup(core, 0);
    out = hit ? lead + hit + tail : text;
    if (cache.size > 5000) cache.clear();
    cache.set(text, out);
  }
  return out;
}

/** Month and weekday names in Arabic with 0-9 digits, as UAE invoices and bank papers write them. en-CA is used for machine dates. */
let patched = false;
export function arabicDates() {
  if (patched || typeof window === 'undefined') return;
  patched = true;
  for (const name of ['toLocaleDateString', 'toLocaleString', 'toLocaleTimeString'] as const) {
    const original = Date.prototype[name];
    // eslint-disable-next-line no-extend-native
    Date.prototype[name] = function (this: Date, locales?: any, options?: any) {
      const l = Array.isArray(locales) ? locales[0] : locales;
      return original.call(this, isArabic() && (!l || /^en-(GB|US|AE)$/.test(l) || l === 'en') ? 'ar-AE-u-nu-latn-ca-gregory' : locales, options);
    } as any;
  }
}
