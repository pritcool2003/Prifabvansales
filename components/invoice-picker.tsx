'use client';

/** The customer's invoices, newest first, with a search by number when there are many (2026-12-25). */
import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { apiClient } from '@/lib/api';

export function InvoicePicker({ customerId, value, onChange, id }: { customerId: string; value: string; onChange: (id: string) => void; id?: string }) {
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  useEffect(() => { setQ(''); }, [customerId]);
  useEffect(() => {
    if (!customerId) { setRows([]); setTotal(0); return; }
    let gone = false; setState('loading');
    const t = setTimeout(() => apiClient.requestPage(`/api/invoices?customerId=${customerId}&limit=50${q.trim() ? `&search=${encodeURIComponent(q.trim())}` : ''}`)
      .then((r: any) => { if (!gone) { setRows((r.rows || []).filter((i: any) => i.status !== 'CANCELLED')); if (!q.trim()) setTotal(r.total); setState('idle'); } })
      .catch(() => { if (!gone) { setRows([]); setState('error'); } }), q ? 200 : 0);
    return () => { gone = true; clearTimeout(t); };
  }, [customerId, q]);
  return (
    <div className="flex gap-2">
      {total > 50 && <Input aria-label="Find invoice number" placeholder="Find number" className="w-36" value={q} onChange={(e) => setQ(e.target.value)} />}
      <select id={id} required disabled={!customerId} className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{!customerId ? 'Choose the customer first' : state === 'loading' ? 'Loading…' : state === 'error' ? 'Could not load the invoices' : rows.length ? 'Choose an invoice' : 'No invoices for this customer'}</option>
        {rows.map((i) => <option key={i.id} value={i.id}>{i.invoiceNo} · {new Date(i.createdAt).toLocaleDateString('en-GB')} · AED {Number(i.grandTotal).toFixed(2)}</option>)}
      </select>
    </div>
  );
}
