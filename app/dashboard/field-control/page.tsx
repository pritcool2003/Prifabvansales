'use client';

/**
 * Field control (competitor coverage, 2026-12-24): issue one-time approval codes for field exceptions (credit limit,
 * check-in outside the geofence) and review field integrity alerts (fake GPS, outside geofence, overrides, rejected codes).
 * Codes work on the phone without a connection; the server redeems each code once when the work syncs.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { KeyRound, ShieldAlert, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const ALERT_TONE: Record<string, string> = {
  MOCK_LOCATION: 'bg-red-100 text-red-800', OUTSIDE_GEOFENCE: 'bg-amber-100 text-amber-800',
  GEOFENCE_OVERRIDE: 'bg-blue-100 text-blue-800', APPROVAL_CODE_REJECTED: 'bg-red-100 text-red-800',
};
const asList = (v: any) => (Array.isArray(v) ? v : v?.customers || v?.data || []);

export default function FieldControlPage() {
  const [approvals, setApprovals] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [salesmen, setSalesmen] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ type: 'CREDIT_LIMIT', salesmanId: '', customerId: '', maxAmount: '', reason: '' });
  const [issued, setIssued] = useState<any>(null);
  const [openOnly, setOpenOnly] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, al, contacts, c] = await Promise.all([
        apiClient.request('/api/exception-approvals'),
        apiClient.request(`/api/field-alerts${openOnly ? '?open=true' : ''}`),
        apiClient.request('/api/messages/contacts').catch(() => []),
        apiClient.request('/api/customers?limit=1000').catch(() => []),
      ]);
      setApprovals(a); setAlerts(al); setSalesmen(contacts.filter((x: any) => x.role === 'SALESMAN')); setCustomers(asList(c));
    } catch (e) { toast.error(describeApiError(e, 'Failed to load field control')); } finally { setLoading(false); }
  }, [openOnly]);
  useEffect(() => { load(); }, [load]);

  const issue = async () => {
    try {
      const r = await apiClient.request('/api/exception-approvals', { method: 'POST', body: JSON.stringify({ ...form, maxAmount: form.type === 'CREDIT_LIMIT' ? Number(form.maxAmount) : undefined }) });
      setIssued(r); load();
    } catch (e) { toast.error(describeApiError(e, 'Could not issue the code')); }
  };
  const revoke = async (id: string) => {
    try { await apiClient.request(`/api/exception-approvals/${id}/revoke`, { method: 'POST', body: '{}' }); load(); } catch (e) { toast.error(describeApiError(e, 'Could not revoke')); }
  };
  const ack = async (id: string) => {
    try { await apiClient.request(`/api/field-alerts/${id}/acknowledge`, { method: 'POST', body: '{}' }); load(); } catch (e) { toast.error(describeApiError(e, 'Could not acknowledge')); }
  };

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">Field Control</h1>
        <p className="text-sm text-muted-foreground">One-time approval codes for exceptions, and alerts for fake GPS and out-of-geofence visits.</p>
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5" />Issue an approval code</CardTitle>
          <CardDescription>Valid today (UAE date) for one salesman and one customer, single use. Read the code to the salesman; it works offline on his phone.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 md:grid-cols-6">
            <select className="h-9 rounded-md border px-2 text-sm" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="CREDIT_LIMIT">Exceed credit limit</option><option value="GEOFENCE">Check in outside geofence</option>
            </select>
            <select className="h-9 rounded-md border px-2 text-sm" value={form.salesmanId} onChange={(e) => setForm({ ...form, salesmanId: e.target.value })}>
              <option value="">Salesman…</option>{salesmen.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select className="h-9 rounded-md border px-2 text-sm" value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
              <option value="">Customer…</option>{customers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {form.type === 'CREDIT_LIMIT' ? <Input placeholder="Max excess (AED)" value={form.maxAmount} onChange={(e) => setForm({ ...form, maxAmount: e.target.value })} /> : <span />}
            <Input placeholder="Reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            <Button onClick={issue} disabled={!form.salesmanId || !form.customerId || (form.type === 'CREDIT_LIMIT' && !form.maxAmount)}>Issue code</Button>
          </div>
          {issued && (
            <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm" data-testid="issued-code">
              Code <span className="font-mono text-2xl font-bold tracking-widest">{issued.code}</span> for {issued.salesmanName} at {issued.customerName}
              {issued.maxAmount ? `, up to AED ${Number(issued.maxAmount).toFixed(2)} over the limit` : ''}, valid {issued.validDate}.{issued.existing ? ' (This approval already existed and is still unused.)' : ''}
            </div>
          )}
          {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : (
            <Table>
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Salesman</TableHead><TableHead>Customer</TableHead><TableHead>Max excess</TableHead><TableHead>Code</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {approvals.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>{a.validDate}</TableCell><TableCell>{a.type === 'CREDIT_LIMIT' ? 'Credit limit' : 'Geofence'}</TableCell>
                    <TableCell>{a.salesman?.name}</TableCell><TableCell>{a.customer?.name}</TableCell>
                    <TableCell>{a.maxAmount ? Number(a.maxAmount).toFixed(2) : '-'}</TableCell>
                    <TableCell className="font-mono">{a.code}</TableCell>
                    <TableCell><Badge variant="outline">{a.status}</Badge></TableCell>
                    <TableCell>{a.status === 'ISSUED' && <Button size="sm" variant="ghost" onClick={() => revoke(a.id)}>Revoke</Button>}</TableCell>
                  </TableRow>
                ))}
                {!approvals.length && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No approval codes yet</TableCell></TableRow>}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2"><ShieldAlert className="h-5 w-5" />Field alerts</CardTitle>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />Open only</label>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Type</TableHead><TableHead>Salesman</TableHead><TableHead>Customer</TableHead><TableHead>Distance</TableHead><TableHead>Detail</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {alerts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>{new Date(a.occurredAt).toLocaleString()}</TableCell>
                  <TableCell><span className={`rounded px-2 py-0.5 text-xs font-semibold ${ALERT_TONE[a.type] || ''}`}>{a.type.replace(/_/g, ' ')}</span></TableCell>
                  <TableCell>{a.user?.name}</TableCell><TableCell>{a.customer?.name || '-'}</TableCell>
                  <TableCell>{a.distanceMeters != null ? `${a.distanceMeters} m` : '-'}</TableCell>
                  <TableCell className="max-w-72 truncate" title={a.detail || ''}>{a.detail}</TableCell>
                  <TableCell>{a.acknowledgedAt ? <span className="text-xs text-muted-foreground">Seen by {a.acknowledgedBy?.name}</span> : <Button size="sm" variant="outline" onClick={() => ack(a.id)}>Acknowledge</Button>}</TableCell>
                </TableRow>
              ))}
              {!alerts.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">No alerts</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
