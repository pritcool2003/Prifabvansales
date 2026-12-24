'use client';

/** Customer contacts and delivery windows (competitor coverage, 2026-12-24). Salesmen can also add contacts from the phone. */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Contact, Clock, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const asList = (v: any) => (Array.isArray(v) ? v : v?.customers || v?.data || []);

export default function CustomerContactsPage() {
  const [customers, setCustomers] = useState<any[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [contacts, setContacts] = useState<any[]>([]);
  const [form, setForm] = useState({ name: '', role: '', phone: '', email: '', isPrimary: false, isBuyer: false });
  const [win, setWin] = useState({ from: '', to: '', days: [] as string[] });
  const [optIn, setOptIn] = useState(false);

  useEffect(() => { apiClient.request('/api/customers?limit=1000').then((c: any) => setCustomers(asList(c))).catch((e: any) => toast.error(describeApiError(e, 'Failed to load customers'))); }, []);
  const load = useCallback(async (id: string) => {
    if (!id) return;
    try {
      setContacts(await apiClient.request(`/api/customers/${id}/contacts`));
      const c = customers.find((x) => x.id === id);
      setWin({ from: c?.deliveryWindowFrom || '', to: c?.deliveryWindowTo || '', days: c?.deliveryDays ? String(c.deliveryDays).split(',') : [] });
      setOptIn(Boolean(c?.notifyOptIn));
    } catch (e) { toast.error(describeApiError(e, 'Failed to load contacts')); }
  }, [customers]);
  useEffect(() => { load(customerId); }, [customerId, load]);

  const add = async () => {
    try { await apiClient.request(`/api/customers/${customerId}/contacts`, { method: 'POST', body: JSON.stringify(form) }); setForm({ name: '', role: '', phone: '', email: '', isPrimary: false, isBuyer: false }); load(customerId); }
    catch (e) { toast.error(describeApiError(e, 'Could not save the contact')); }
  };
  const remove = async (id: string) => {
    try { await apiClient.request(`/api/customers/${customerId}/contacts/${id}`, { method: 'DELETE' }); load(customerId); } catch (e) { toast.error(describeApiError(e, 'Could not delete')); }
  };
  const saveOptIn = async (value: boolean) => {
    try { const r: any = await apiClient.request(`/api/customers/${customerId}/notify-opt-in`, { method: 'PUT', body: JSON.stringify({ optIn: value }) }); setOptIn(Boolean(r.notifyOptIn)); }
    catch (e) { toast.error(describeApiError(e, 'Could not change the notification consent')); }
  };
  const saveWindow = async () => {
    try { await apiClient.request(`/api/customers/${customerId}/delivery-window`, { method: 'PUT', body: JSON.stringify({ from: win.from, to: win.to, days: win.days }) }); toast.success('Delivery window saved'); }
    catch (e) { toast.error(describeApiError(e, 'Could not save the window')); }
  };

  return (
    <div className="space-y-6 p-6">
      <div><h1 className="text-2xl font-bold">Customer Contacts</h1><p className="text-sm text-muted-foreground">Buyers, owners and store contacts, plus the preferred delivery window.</p></div>
      <select className="h-9 w-full max-w-md rounded-md border px-2 text-sm" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
        <option value="">Choose a customer…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {customerId && (<>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Clock className="h-5 w-5" />Delivery window</CardTitle><CardDescription>UAE time, 24-hour HH:MM.</CardDescription></CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <Input className="w-28" placeholder="From 08:00" value={win.from} onChange={(e) => setWin({ ...win, from: e.target.value })} />
            <Input className="w-28" placeholder="To 12:00" value={win.to} onChange={(e) => setWin({ ...win, to: e.target.value })} />
            {DAYS.map((d) => <label key={d} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={win.days.includes(d)} onChange={(e) => setWin({ ...win, days: e.target.checked ? [...win.days, d] : win.days.filter((x) => x !== d) })} />{d}</label>)}
            <Button size="sm" onClick={saveWindow}>Save window</Button>
            <label className="ml-4 flex items-center gap-2 text-sm" title="Only with the customer's agreement">
              <input type="checkbox" checked={optIn} onChange={(e) => saveOptIn(e.target.checked)} />SMS/WhatsApp delivery notices (customer agreed)
            </label>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Contact className="h-5 w-5" />Contacts</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Table>
              <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Role</TableHead><TableHead>Phone</TableHead><TableHead>Email</TableHead><TableHead>Flags</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {contacts.map((c) => (
                  <TableRow key={c.id}><TableCell>{c.name}</TableCell><TableCell>{c.role || '-'}</TableCell><TableCell>{c.phone || '-'}</TableCell><TableCell>{c.email || '-'}</TableCell>
                    <TableCell>{[c.isPrimary && 'Primary', c.isBuyer && 'Buyer'].filter(Boolean).join(', ') || '-'}</TableCell>
                    <TableCell><Button size="sm" variant="ghost" onClick={() => remove(c.id)}><Trash2 className="h-4 w-4" /></Button></TableCell></TableRow>
                ))}
                {!contacts.length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No contacts</TableCell></TableRow>}
              </TableBody>
            </Table>
            <div className="grid gap-2 md:grid-cols-7">
              <Input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <Input placeholder="Role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} />
              <Input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              <Input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={form.isPrimary} onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })} />Primary</label>
              <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={form.isBuyer} onChange={(e) => setForm({ ...form, isBuyer: e.target.checked })} />Buyer</label>
              <Button onClick={add} disabled={!form.name.trim()}>Add contact</Button>
            </div>
          </CardContent>
        </Card>
      </>)}
    </div>
  );
}
