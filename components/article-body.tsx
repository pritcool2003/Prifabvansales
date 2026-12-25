import { ReactNode } from 'react';

/** Article text with simple marks: "## heading", "- list", "1. steps", **bold**. Builds React elements, so text is never run as HTML. */
const inline = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*)/g).map((t, i) => (t.startsWith('**') && t.endsWith('**') && t.length > 4 ? <strong key={i} className="font-semibold">{t.slice(2, -2)}</strong> : t));
export function ArticleBody({ text, dir }: { text: string; dir?: 'rtl' | 'ltr' }) {
  const out: ReactNode[] = []; let list: { ordered: boolean; items: string[] } | null = null; let para: string[] = [];
  const flush = () => {
    if (para.length) { out.push(<p key={out.length}>{inline(para.join(' '))}</p>); para = []; }
    if (list) { const L = list.ordered ? 'ol' : 'ul'; out.push(<L key={out.length} className={`${list.ordered ? 'list-decimal' : 'list-disc'} space-y-1.5 ps-6`}>{list.items.map((t, i) => <li key={i}>{inline(t)}</li>)}</L>); list = null; }
  };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim(); let m: RegExpMatchArray | null;
    if (!line) flush();
    else if ((m = line.match(/^##\s+(.*)/))) { flush(); out.push(<h2 key={out.length} className="pt-2 text-base font-semibold">{inline(m[1])}</h2>); }
    else if ((m = line.match(/^(?:-|\d+\.)\s+(.*)/))) { const ordered = /^\d/.test(line); if (para.length || (list && list.ordered !== ordered)) flush(); list = list || { ordered, items: [] }; list.items.push(m[1]); }
    else { if (list) flush(); para.push(line); }
  }
  flush();
  return <div dir={dir} className="space-y-3 text-[15px] leading-7">{out}</div>;
}
