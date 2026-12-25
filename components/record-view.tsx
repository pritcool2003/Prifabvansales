'use client';

/** Building blocks for detail pages (2026-12-25): title row, fact list, lines table, load states. */
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { apiClient } from '@/lib/api';

export const aed = (n: any) => `AED ${Number(n || 0).toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const day = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' }) : '—');
export const label = (s?: string | null) => (s ? s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '—');

export function useRecord<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const load = useCallback(async () => {
    if (!path) return;
    try { setData(await apiClient.request(path)); setState('ready'); }
    catch (e: any) { setState(e?.status === 404 ? 'missing' : 'error'); setMessage(e?.message || 'Could not load this record'); }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { data, state, message, reload: load };
}

export function RecordState({ state, message, noun, back }: { state: string; message?: string; noun: string; back: string }) {
  const router = useRouter();
  if (state === 'loading') return <div className="space-y-4" aria-busy="true"><div className="h-8 w-64 animate-pulse rounded bg-muted" /><div className="h-40 animate-pulse rounded-lg bg-muted" /></div>;
  return (
    <div className="py-16 text-center">
      <p className="font-medium">{state === 'missing' ? `${noun} not found` : `Could not load this ${noun.toLowerCase()}`}</p>
      <p className="mt-1 text-sm text-muted-foreground">{state === 'missing' ? 'It may have been deleted, or you do not have access to it.' : message}</p>
      <Button className="mt-4" variant="outline" size="sm" onClick={() => router.push(back)}>Go back to the list</Button>
    </div>
  );
}

export function RecordHeader({ title, subtitle, status, back, actions }: { title: string; subtitle?: ReactNode; status?: ReactNode; back: string; actions?: ReactNode }) {
  const router = useRouter();
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2">
        <Button variant="ghost" size="icon" className="mt-0.5 h-8 w-8 shrink-0" aria-label="Back to the list" onClick={() => router.push(back)}><ArrowLeft className="h-4 w-4 rtl:rotate-180" /></Button>
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">{title}{status && (typeof status === 'string' ? <Badge variant="outline">{label(status)}</Badge> : status)}</h1>
          {subtitle && <div className="mt-0.5 text-sm text-muted-foreground">{subtitle}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-border bg-card p-4 ${className}`}><h2 className="mb-3 text-sm font-semibold">{title}</h2>{children}</section>;
}
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="grid grid-cols-[minmax(110px,auto)_1fr] gap-x-4 gap-y-2 text-sm">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{v === null || v === undefined || v === '' ? '—' : v}</dd></div>)}</dl>;
}
export function Lines({ head, rows, empty = 'No lines' }: { head: string[]; rows: ReactNode[][]; empty?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-border text-left text-xs text-muted-foreground">{head.map((h, i) => <th key={h} className={`py-2 pr-3 font-medium ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-border">{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={`py-2 pr-3 ${j ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{c}</td>)}</tr>)}
          {!rows.length && <tr><td colSpan={head.length} className="py-6 text-center text-muted-foreground">{empty}</td></tr>}</tbody>
      </table>
    </div>
  );
}
