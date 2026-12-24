'use client';

/**
 * B2B portal administration (competitor coverage, 2026-12-24): customer portal accounts, home-page banners and recurring
 * orders. Customers sign in at /portal; their orders arrive here as PENDING orders of type PORTAL.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Globe, Megaphone, Repeat } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const asList = (v: any) => (Array.isArray(v) ? v : v?.customers || v?.data || []);

export default function PortalAccountsPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [banners, setBanners] = useState<any[]>([]);
  const [recurring, setRecurring] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [form, setForm] = useState({ customerId: '', email: '', name: '', temporaryPassword: '' });
  const [banner, setBanner] = useState({ title: '', body: '', customerGroup: '' });

  const load = useCallback(async () => {
    try {
      const [a, b, r, c] = await Promise.all([apiClient.request('/api/portal-admin/accounts'), apiClient.request('/api/portal-admin/banners'), apiClient.request('/api/portal-admin/recurring'), apiClient.request('/api/customers?limit=1000').catch(() => [])]);
      setAccounts(a); setBanners(b); setRecurring(r); setCustomers(asList(c));
    } catch (e) { toast.error(describeApiError(e, 'Failed to load the portal settings')); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const create = async () => {
    try { await apiClient.request('/api/portal-admin/accounts', { method: 'POST', body: JSON.stringify(form) }); toast.success('Portal account created; give the customer the temporary password'); setForm({ customerId: '', email: '', name: '', temporaryPassword: '' }); load(); }
    catch (e) { toast.error(describeApiError(e, 'Could not create the account')); }
  };
  const patch = async (id: string, body: any) => {
    try { await apiClient.request(`/api/portal-admin/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }); load(); } catch (e) { toast.error(describeApiError(e, 'Could not update the account')); }
  };
  const reset = (id: string) => { const p = window.prompt('New temporary password (10+ characters, letters and digits)'); if (p) patch(id, { temporaryPassword: p }); };
  const addBanner = async () => {
    try { await apiClient.request('/api/portal-admin/banners', { method: 'POST', body: JSON.stringify(banner) }); setBanner({ title: '', body: '', customerGroup: '' }); load(); } catch (e) { toast.error(describeApiError(e, 'Could not add the banner')); }
  };
  const toggleBanner = async (b: any) => { try { await apiClient.request(`/api/portal-admin/banners/${b.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: !b.isActive }) }); load(); } catch (e) { toast.error(describeApiError(e, 'Could not update')); } };
  const runNow = async () => {
    try { const r: any = await apiClient.request('/api/portal-admin/recurring/run', { method: 'POST', body: '{}' }); toast.success(`Processed ${r.processed} due recurring order(s)`); load(); } catch (e) { toast.error(describeApiError(e, 'Run failed')); }
  };

  return (
    <div className="space-y-6 p-6">
      <div><h1 className="text-2xl font-bold">Customer Portal</h1><p className="text-sm text-muted-foreground">Customers order online at <span className="font-mono">/portal</span> with their own prices. Their orders appear in Orders as PENDING (type PORTAL) for confirmation.</p></div>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Globe className="h-5 w-5" />Portal accounts</CardTitle><CardDescription>The customer must change the temporary password at first sign-in. 5 wrong passwords lock the account for 15 minutes.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 md:grid-cols-5">
            <select className="h-9 rounded-md border px-2 text-sm" value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}><option value="">Customer…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <Input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <Input placeholder="Contact name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Input placeholder="Temporary password" value={form.temporaryPassword} onChange={(e) => setForm({ ...form, temporaryPassword: e.target.value })} />
            <Button onClick={create} disabled={!form.customerId || !form.email || !form.name || !form.temporaryPassword}>Create account</Button>
          </div>
          <Table>
            <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead>Email</TableHead><TableHead>Name</TableHead><TableHead>Status</TableHead><TableHead>Last sign-in</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {accounts.map((a) => (
                <TableRow key={a.id}><TableCell>{a.customer?.name}</TableCell><TableCell>{a.email}</TableCell><TableCell>{a.name}</TableCell>
                  <TableCell><Badge variant={a.isActive ? 'default' : 'secondary'}>{a.isActive ? (a.mustChangePassword ? 'Awaiting first sign-in' : 'Active') : 'Disabled'}</Badge>{a.lockedUntil && new Date(a.lockedUntil) > new Date() && <Badge variant="destructive" className="ml-1">Locked</Badge>}</TableCell>
                  <TableCell>{a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleString() : 'Never'}</TableCell>
                  <TableCell className="space-x-1 text-right"><Button size="sm" variant="outline" onClick={() => reset(a.id)}>Reset password</Button><Button size="sm" variant="ghost" onClick={() => patch(a.id, { isActive: !a.isActive })}>{a.isActive ? 'Disable' : 'Enable'}</Button></TableCell></TableRow>
              ))}
              {!accounts.length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No portal accounts yet</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Megaphone className="h-5 w-5" />Home page banners</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 md:grid-cols-4">
            <Input placeholder="Title" value={banner.title} onChange={(e) => setBanner({ ...banner, title: e.target.value })} />
            <Input placeholder="Text" value={banner.body} onChange={(e) => setBanner({ ...banner, body: e.target.value })} />
            <Input placeholder="Customer group (optional)" value={banner.customerGroup} onChange={(e) => setBanner({ ...banner, customerGroup: e.target.value })} />
            <Button onClick={addBanner} disabled={!banner.title.trim()}>Add banner</Button>
          </div>
          {banners.map((b) => <div key={b.id} className="flex items-center justify-between rounded-md border p-2 text-sm"><span><strong>{b.title}</strong> {b.body} {b.customerGroup && <Badge variant="outline">{b.customerGroup}</Badge>}</span><Button size="sm" variant="ghost" onClick={() => toggleBanner(b)}>{b.isActive ? 'Hide' : 'Show'}</Button></div>)}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><Repeat className="h-5 w-5" />Recurring orders</CardTitle><Button size="sm" variant="outline" onClick={runNow}>Create due orders now</Button></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead>Template</TableHead><TableHead>Frequency</TableHead><TableHead>Next order</TableHead><TableHead>Last run</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {recurring.map((r) => <TableRow key={r.id}><TableCell>{r.customer?.name}</TableCell><TableCell>{r.template?.name}</TableCell><TableCell>{r.frequency}</TableCell><TableCell>{r.nextRunDate}</TableCell><TableCell>{r.lastRunAt ? new Date(r.lastRunAt).toLocaleString() : '-'}</TableCell><TableCell>{r.isActive ? 'Active' : 'Stopped'}</TableCell></TableRow>)}
              {!recurring.length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No recurring orders</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
