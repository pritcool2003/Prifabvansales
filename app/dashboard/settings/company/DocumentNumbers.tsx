'use client';

/** Document numbers (2026-12-25): the start and next number of each document, for example to carry on from an earlier system. */
import { useEffect, useState } from 'react';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiClient } from '@/lib/api';

const NAMES: Record<string, string> = { SO: 'Sales order', SI: 'Tax invoice', RC: 'Receipt', CN: 'Credit note', DN: 'Debit note', EXP: 'Expense', PO: 'Purchase order', SET: 'Settlement', APR: 'Approval', CUST: 'Customer code', PRD: 'Product code' };

export function DocumentNumbers() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [edit, setEdit] = useState<any | null>(null);
  const load = () => apiClient.request('/api/series').then((r: any) => setRows((r.data || []).filter((s: any) => s.active))).catch(() => setRows([]));
  useEffect(() => { load(); }, []);
  const save = async () => {
    const old = rows?.find((r) => r.id === edit.id);
    try {
      await apiClient.request(`/api/series/${edit.id}`, { method: 'PATCH', body: JSON.stringify({ ...(edit.prefix !== old.prefix ? { prefix: edit.prefix } : {}), next_no: Number(edit.nextNo) }) });
      toast.success('Document number saved'); setEdit(null); load();
    } catch (e: any) { toast.error(e?.message || 'Could not save'); }
  };
  const sample = (r: any) => `${r.prefix}${String(r.nextNo).padStart(r.padding, '0')}`;
  return (
    <section className="rounded-lg border border-border bg-card p-4">
      <h2 className="text-base font-semibold">Document numbers</h2>
      <p className="mb-3 mt-0.5 text-sm text-muted-foreground">Set these before the first live sale. A number that was used cannot be used again.</p>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2 pr-3 font-medium">Document</th><th className="py-2 pr-3 font-medium">Starts with</th><th className="py-2 pr-3 font-medium">Next number</th><th className="py-2 pr-3 font-medium">Will look like</th><th /></tr></thead>
        <tbody className="divide-y divide-border">{(rows || []).map((r) => { const e = edit?.id === r.id ? edit : null; return (
          <tr key={r.id}><td className="py-2 pr-3">{NAMES[r.type] || r.type}{r.branch !== 'MAIN' ? ` (${r.branch})` : ''}</td>
            <td className="py-2 pr-3">{e ? <Input aria-label="Starts with" className="h-8 w-32" value={e.prefix} onChange={(x) => setEdit({ ...e, prefix: x.target.value })} /> : r.prefix}</td>
            <td className="py-2 pr-3 tabular-nums">{e ? <Input aria-label="Next number" type="number" min={1} className="h-8 w-28" value={e.nextNo} onChange={(x) => setEdit({ ...e, nextNo: x.target.value })} /> : r.nextNo}</td>
            <td className="py-2 pr-3 tabular-nums text-muted-foreground">{sample(e || r)}</td>
            <td className="whitespace-nowrap py-2 text-right">{e ? <><Button size="sm" className="h-8" onClick={save}>Save</Button> <Button size="sm" variant="ghost" className="h-8" onClick={() => setEdit(null)}>Cancel</Button></> : <Button size="sm" variant="ghost" className="h-8" onClick={() => setEdit({ ...r })}>Change</Button>}</td></tr>); })}
          {rows && !rows.length && <tr><td colSpan={5} className="py-4 text-muted-foreground">No number series found</td></tr>}</tbody>
      </table></div>
    </section>
  );
}
