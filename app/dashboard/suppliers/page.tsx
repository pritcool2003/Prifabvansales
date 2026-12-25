'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/components/providers/auth-provider';
import { apiClient } from '@/lib/api';

export default function SuppliersPage() {
  const router = useRouter();
  const { user } = useAuth() as any;
  const canEdit = ['ADMIN', 'ACCOUNTANT'].includes(String(user?.role || '').toUpperCase());
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { apiClient.getSuppliers().then((r: any) => setRows(Array.isArray(r) ? r : [])).catch((e: any) => { setRows([]); setError(e?.message || 'Could not load the suppliers'); }); }, []);
  const needle = q.trim().toLowerCase();
  const shown = (rows || []).filter((s) => !needle || [s.name, s.contactPerson, s.phone, s.trn].some((v) => String(v || '').toLowerCase().includes(needle)));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Suppliers</h1>
        {canEdit && <Button size="sm" onClick={() => router.push('/dashboard/suppliers/add')}><Plus className="mr-1.5 h-4 w-4" />Add supplier</Button>}
      </div>
      <div className="relative max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Search suppliers" className="bg-card pl-9" placeholder="Search name, phone or TRN" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm" aria-busy={rows === null}>
          <thead><tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground"><th className="px-3 py-3 font-medium">Supplier</th><th className="px-3 py-3 font-medium">Contact</th><th className="px-3 py-3 font-medium">Phone</th><th className="hidden px-3 py-3 font-medium lg:table-cell">TRN</th><th className="hidden px-3 py-3 font-medium lg:table-cell">Address</th>{canEdit && <th className="px-3 py-3" />}</tr></thead>
          <tbody className="divide-y divide-border">
            {shown.map((s) => <tr key={s.id}><td className="px-3 py-3 font-medium">{s.name}<div className="text-xs font-normal text-muted-foreground">{s.email}</div></td><td className="px-3 py-3">{s.contactPerson || '—'}</td><td className="whitespace-nowrap px-3 py-3 tabular-nums">{s.phone || '—'}</td><td className="hidden px-3 py-3 tabular-nums lg:table-cell">{s.trn || '—'}</td><td className="hidden px-3 py-3 lg:table-cell">{s.address || '—'}</td>{canEdit && <td className="px-3 py-3 text-right"><Button size="sm" variant="ghost" onClick={() => router.push(`/dashboard/suppliers/edit/${s.id}`)}>Edit</Button></td>}</tr>)}
            {!shown.length && <tr><td colSpan={6} className="px-3 py-10 text-center text-muted-foreground">{rows === null ? 'Loading…' : needle ? 'No supplier matches' : 'No suppliers yet'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
