'use client';

/**
 * Product / customer picker (2026-12-25). Searches the whole catalogue on the server while typing. The forms used to fill a
 * drop-down with the first 50 rows, so anything after that could not be chosen.
 * Keyboard: type, arrows, Enter, Escape. onPick receives the full record (for example to fill in the price).
 */
import { useEffect, useId, useRef, useState } from 'react';
import { ChevronsUpDown, Loader2, Search, X } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { cn } from '@/lib/utils';

export type EntityKind = 'product' | 'customer';
const CONF = {
  product: { path: '/api/products', extra: { status: 'active' } as Record<string, string>, placeholder: 'Search name, code or barcode', empty: 'No product matches', sub: (r: any) => [r.itemCode || r.sku, r.price != null ? `AED ${Number(r.price).toFixed(2)}` : null].filter(Boolean).join(' · ') },
  customer: { path: '/api/customers', extra: {} as Record<string, string>, placeholder: 'Search name, code or phone', empty: 'No customer matches', sub: (r: any) => [r.customerCode, r.phone].filter(Boolean).join(' · ') },
};
/** Records seen by any picker, so a chosen id can show its name after a re-render or in another row. */
const seen: Record<EntityKind, Map<string, any>> = { product: new Map(), customer: new Map() };
export const pickedRecord = (kind: EntityKind, id?: string | null) => (id ? seen[kind].get(id) : undefined);
const remember = (kind: EntityKind, rows: any[]) => rows.forEach((r) => r?.id && seen[kind].set(r.id, r));

export function EntityPicker({ kind, value, onChange, placeholder, className, id, disabled, exclude, 'aria-label': ariaLabel, 'data-testid': testId }: {
  kind: EntityKind; value?: string | null; onChange: (id: string, record: any | null) => void; placeholder?: string; className?: string; id?: string;
  disabled?: boolean; exclude?: (record: any) => boolean; 'aria-label'?: string; 'data-testid'?: string;
}) {
  const conf = CONF[kind];
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [active, setActive] = useState(0);
  const [, redraw] = useState(0);
  const chosen = pickedRecord(kind, value);

  // A value set from elsewhere (edit form, link): read its name once.
  useEffect(() => {
    if (!value || pickedRecord(kind, value)) return;
    let gone = false;
    apiClient.request(`${conf.path}/${encodeURIComponent(value)}`).then((r: any) => { if (!gone && r?.id) { remember(kind, [r]); redraw((n) => n + 1); } }).catch(() => undefined);
    return () => { gone = true; };
  }, [value, kind, conf.path]);

  useEffect(() => {
    if (!open) return;
    let gone = false;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ ...conf.extra, limit: '20', ...(q.trim() ? { search: q.trim() } : {}) });
        const r = await apiClient.request(`${conf.path}?${params}`);
        if (gone) return;
        const list = Array.isArray(r) ? r : [];
        remember(kind, list); setRows(list); setActive(0); setFailed('');
      } catch (e: any) { if (!gone) { setRows([]); setFailed(e?.message || 'Search failed'); } } finally { if (!gone) setBusy(false); }
    }, q ? 200 : 0);
    return () => { gone = true; clearTimeout(t); };
  }, [open, q, kind, conf]);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const shown = exclude ? rows.filter((r) => !exclude(r)) : rows;
  const pick = (r: any) => { remember(kind, [r]); onChange(r.id, r); setOpen(false); setQ(''); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) pick(shown[active]); }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
  };

  return (
    <div ref={root} className={cn('relative w-full', className)}>
      <button type="button" id={id} disabled={disabled} data-testid={testId} aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="flex h-10 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-start text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50">
        <span className={cn('truncate', !value && 'text-muted-foreground')}>{value ? chosen?.name || 'Loading…' : placeholder || (kind === 'product' ? 'Select product' : 'Select customer')}</span>
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          {value && !disabled && <span role="button" tabIndex={-1} aria-label="Clear" className="rounded p-0.5 hover:bg-muted" onClick={(e) => { e.stopPropagation(); onChange('', null); }}><X className="h-3.5 w-3.5" /></span>}
          <ChevronsUpDown className="h-4 w-4" />
        </span>
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full min-w-[260px] rounded-md border border-border bg-popover text-popover-foreground shadow-lg">
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder={conf.placeholder} role="combobox" aria-expanded="true" aria-controls={listId} aria-label={conf.placeholder}
              className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
            {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />}
          </div>
          <ul id={listId} role="listbox" className="max-h-64 overflow-auto py-1">
            {shown.map((r, i) => (
              <li key={r.id} role="option" aria-selected={r.id === value} onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(r); }}
                className={cn('cursor-pointer px-3 py-2 text-sm', i === active && 'bg-muted')}>
                <div className="truncate font-medium">{r.name}</div>
                <div className="truncate text-xs text-muted-foreground">{conf.sub(r)}</div>
              </li>
            ))}
            {!busy && !shown.length && <li className="px-3 py-3 text-sm text-muted-foreground">{failed || conf.empty}</li>}
            {rows.length === 20 && <li className="px-3 py-1.5 text-xs text-muted-foreground">Showing the best 20. Type more to narrow it down.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
