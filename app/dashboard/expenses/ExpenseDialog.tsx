'use client';

import { useEffect, useState } from 'react';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/components/providers/auth-provider';
import { apiClient } from '@/lib/api';

const CATEGORIES = ['Fuel', 'Parking', 'Toll (Salik)', 'Vehicle repair', 'Meals', 'Phone', 'Other'];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });

export function ExpenseDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth() as any;
  const isSalesman = String(user?.role || '').toUpperCase() === 'SALESMAN';
  const [salesmen, setSalesmen] = useState<any[]>([]);
  const [form, setForm] = useState({ salesmanId: '', category: 'Fuel', amount: '', date: today(), description: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open && !isSalesman) apiClient.getUsers('SALESMAN').then((u: any) => setSalesmen(Array.isArray(u) ? u : [])).catch(() => setSalesmen([])); }, [open, isSalesman]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await apiClient.request('/api/expenses', { method: 'POST', body: JSON.stringify({ ...form, amount: Number(form.amount) }) }); toast.success('Expense added'); setForm({ salesmanId: '', category: 'Fuel', amount: '', date: today(), description: '' }); onSaved(); onClose(); }
    catch (err: any) { toast.error(err?.message || 'Could not add the expense'); } finally { setBusy(false); }
  };
  const field = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Add expense</DialogTitle></DialogHeader>
        <form onSubmit={save} className="space-y-3">
          {!isSalesman && <div className="space-y-1"><Label htmlFor="ex-s">Salesman</Label><select id="ex-s" required className={field} value={form.salesmanId} onChange={(e) => setForm({ ...form, salesmanId: e.target.value })}><option value="">Choose…</option>{salesmen.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label htmlFor="ex-c">Category</Label><select id="ex-c" className={field} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
            <div className="space-y-1"><Label htmlFor="ex-a">Amount (AED)</Label><Input id="ex-a" type="number" min="0.01" step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
          </div>
          <div className="space-y-1"><Label htmlFor="ex-d">Date</Label><Input id="ex-d" type="date" max={today()} required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="ex-n">Description</Label><Input id="ex-n" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Saving…' : 'Add expense'}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
