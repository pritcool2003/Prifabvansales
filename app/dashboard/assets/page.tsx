'use client';

/**
 * Customer assets (competitor coverage, 2026-12-24): coolers, freezers, racks and POSM. Register, place at a customer,
 * withdraw, send to service, retire; see the last field verification and handle service requests raised by salesmen.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, Plus, Refrigerator, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const TYPES = ['COOLER', 'FREEZER', 'RACK', 'POSM', 'OTHER'];
const NEXT: Record<string, string[]> = { IN_STORE: ['PLACE', 'SEND_TO_SERVICE', 'RETIRE'], PLACED: ['WITHDRAW', 'SEND_TO_SERVICE'], UNDER_SERVICE: ['RETURN_FROM_SERVICE', 'RETIRE'], RETIRED: [] };

export default function AssetsPage() {
  const [assets, setAssets] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ assetCode: '', name: '', type: 'COOLER', serialNumber: '', brand: '' });
  const [placeFor, setPlaceFor] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, r, c] = await Promise.all([apiClient.request('/api/assets'), apiClient.request('/api/assets/service-requests'), apiClient.request('/api/customers?limit=500').catch(() => [])]);
      setAssets(a); setRequests(r); setCustomers(Array.isArray(c) ? c : c?.customers || c?.data || []);
    } catch (e) { toast.error(describeApiError(e, 'Request failed')); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const create = async () => {
    try { await apiClient.request('/api/assets', { method: 'POST', body: JSON.stringify(form) }); toast.success('Asset registered'); setForm({ assetCode: '', name: '', type: 'COOLER', serialNumber: '', brand: '' }); load(); }
    catch (e) { toast.error(describeApiError(e, 'Request failed')); }
  };
  const move = async (asset: any, action: string) => {
    const customerId = placeFor[asset.id];
    if (action === 'PLACE' && !customerId) { toast.error('Choose the customer first'); return; }
    const reason = action === 'PLACE' ? undefined : window.prompt(`Reason for ${action.replace(/_/g, ' ').toLowerCase()}?`) || undefined;
    try { await apiClient.request(`/api/assets/${asset.id}/move`, { method: 'POST', body: JSON.stringify({ action, customerId, reason }) }); load(); }
    catch (e) { toast.error(describeApiError(e, 'Request failed')); }
  };
  const setRequest = async (r: any, status: string) => {
    const resolutionNotes = status === 'RESOLVED' ? window.prompt('Resolution notes') : undefined;
    if (status === 'RESOLVED' && !resolutionNotes) return;
    try { await apiClient.request(`/api/assets/service-requests/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status, resolutionNotes }) }); load(); }
    catch (e) { toast.error(describeApiError(e, 'Request failed')); }
  };

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">Customer Assets</h1>
        <p className="text-sm text-muted-foreground">Coolers, freezers, racks and POSM at outlets. Salesmen verify them on visits and raise service requests from the phone.</p>
      </div>

      <Card>
        <CardHeader><CardTitle>Register an asset</CardTitle><CardDescription>New assets start in store; place them at a customer from the list.</CardDescription></CardHeader>
        <CardContent className="grid gap-2 md:grid-cols-6">
          <Input placeholder="Asset code" value={form.assetCode} onChange={(e) => setForm({ ...form, assetCode: e.target.value })} />
          <Input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <select className="h-9 rounded-md border px-2 text-sm" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          <Input placeholder="Serial number" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
          <Input placeholder="Brand" value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />
          <Button onClick={create} disabled={!form.assetCode || !form.name}><Plus className="mr-2 h-4 w-4" />Register</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Refrigerator className="h-5 w-5" />Assets</CardTitle></CardHeader>
        <CardContent>
          {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : (
            <Table>
              <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead>Status</TableHead><TableHead>Customer</TableHead><TableHead>Last check</TableHead><TableHead>Open service</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {assets.map((a) => {
                  const last = a.verifications?.[0];
                  return (
                    <TableRow key={a.id}>
                      <TableCell className="font-mono">{a.assetCode}</TableCell>
                      <TableCell>{a.name}</TableCell>
                      <TableCell>{a.type}</TableCell>
                      <TableCell><Badge variant="outline">{a.status.replace('_', ' ')}</Badge></TableCell>
                      <TableCell>{a.customer?.name || '-'}</TableCell>
                      <TableCell>{last ? `${new Date(last.verifiedAt).toLocaleDateString()} · ${last.condition}${last.purityPercent != null ? ` · purity ${last.purityPercent}%` : ''}` : 'Never'}</TableCell>
                      <TableCell>{a._count?.serviceRequests || 0}</TableCell>
                      <TableCell className="space-x-1 whitespace-nowrap text-right">
                        {NEXT[a.status]?.includes('PLACE') && (
                          <select className="h-8 max-w-40 rounded-md border px-1 text-xs" value={placeFor[a.id] || ''} onChange={(e) => setPlaceFor({ ...placeFor, [a.id]: e.target.value })}>
                            <option value="">Customer…</option>
                            {customers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        )}
                        {(NEXT[a.status] || []).map((action) => <Button key={action} size="sm" variant="outline" onClick={() => move(a, action)}>{action.replace(/_/g, ' ').toLowerCase()}</Button>)}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!assets.length && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No assets registered</TableCell></TableRow>}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Wrench className="h-5 w-5" />Service requests</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Asset</TableHead><TableHead>Customer</TableHead><TableHead>Issue</TableHead><TableHead>Priority</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {requests.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono">{r.requestNumber}</TableCell>
                  <TableCell>{r.asset?.assetCode} {r.asset?.name}</TableCell>
                  <TableCell>{r.customer?.name || '-'}</TableCell>
                  <TableCell className="max-w-64 truncate" title={r.issue}>{r.issue}</TableCell>
                  <TableCell>{r.priority}</TableCell>
                  <TableCell><Badge variant="outline">{r.status.replace('_', ' ')}</Badge></TableCell>
                  <TableCell className="space-x-1 text-right">
                    {r.status === 'OPEN' && <Button size="sm" variant="outline" onClick={() => setRequest(r, 'IN_PROGRESS')}>Start</Button>}
                    {['OPEN', 'IN_PROGRESS'].includes(r.status) && <Button size="sm" onClick={() => setRequest(r, 'RESOLVED')}>Resolve</Button>}
                    {['OPEN', 'IN_PROGRESS'].includes(r.status) && <Button size="sm" variant="ghost" onClick={() => setRequest(r, 'CANCELLED')}>Cancel</Button>}
                  </TableCell>
                </TableRow>
              ))}
              {!requests.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">No service requests</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
