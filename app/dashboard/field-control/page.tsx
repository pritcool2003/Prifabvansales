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
  UNVISITED_OUTLET: 'bg-amber-100 text-amber-800', TARGET_LAG: 'bg-purple-100 text-purple-800', LOW_VAN_STOCK: 'bg-orange-100 text-orange-800',
};
const ALERT_TYPES = ['MOCK_LOCATION', 'OUTSIDE_GEOFENCE', 'GEOFENCE_OVERRIDE', 'APPROVAL_CODE_REJECTED', 'UNVISITED_OUTLET', 'TARGET_LAG', 'LOW_VAN_STOCK'];

/** Automatic warning thresholds (unvisited outlets, target lag, low van stock). */
function WarningSettings() {
  const [v, setV] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { apiClient.request('/api/field-warnings/settings').then(setV).catch(() => setV(null)); }, []);
  if (!v) return null;
  const save = async () => {
    setSaving(true);
    try {
      const r = await apiClient.request('/api/field-warnings/settings', { method: 'PUT', body: JSON.stringify({ enabled: Boolean(v.enabled), unvisitedAlertHour: Number(v.unvisitedAlertHour), targetLagPercent: Number(v.targetLagPercent), lowStockUnits: Number(v.lowStockUnits) }) });
      setV(r); toast.success('Warning settings saved');
    } catch (e) { toast.error(describeApiError(e, 'Could not save the settings')); } finally { setSaving(false); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>Automatic warnings</CardTitle><CardDescription>Checked every hour. Each warning appears once in Field alerts below.</CardDescription></CardHeader>
      <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(v.enabled)} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />Warnings on</label>
        <div className="space-y-1"><label htmlFor="wh" className="text-sm">Unvisited outlets after (UAE hour, 0-23)</label><Input id="wh" type="number" min="0" max="23" value={v.unvisitedAlertHour} onChange={(e) => setV({ ...v, unvisitedAlertHour: e.target.value })} /></div>
        <div className="space-y-1"><label htmlFor="wl" className="text-sm">Target lag margin (% points)</label><Input id="wl" type="number" min="0" max="100" value={v.targetLagPercent} onChange={(e) => setV({ ...v, targetLagPercent: e.target.value })} /></div>
        <div className="space-y-1"><label htmlFor="ws" className="text-sm">Low van stock at or below (units)</label><Input id="ws" type="number" min="0" value={v.lowStockUnits} onChange={(e) => setV({ ...v, lowStockUnits: e.target.value })} /></div>
        <div className="md:col-span-4"><Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save warning settings'}</Button></div>
      </CardContent>
    </Card>
  );
}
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
  const [alertType, setAlertType] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, al, contacts, c] = await Promise.all([
        apiClient.request('/api/exception-approvals'),
        apiClient.request(`/api/field-alerts?${new URLSearchParams({ ...(openOnly ? { open: 'true' } : {}), ...(alertType ? { type: alertType } : {}) }).toString()}`),
        apiClient.request('/api/messages/contacts').catch(() => []),
        apiClient.request('/api/customers?limit=1000').catch(() => []),
      ]);
      setApprovals(a); setAlerts(al); setSalesmen(contacts.filter((x: any) => x.role === 'SALESMAN')); setCustomers(asList(c));
    } catch (e) { toast.error(describeApiError(e, 'Failed to load field control')); } finally { setLoading(false); }
  }, [openOnly, alertType]);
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
            <div className="rounded-md border border-teal-500/30 bg-teal-500/10 p-3 text-sm text-foreground" data-testid="issued-code">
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

      <WarningSettings />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2"><ShieldAlert className="h-5 w-5" />Field alerts</CardTitle>
          <div className="flex items-center gap-4">
            <select aria-label="Alert type" className="rounded border bg-background px-2 py-1 text-sm" value={alertType} onChange={(e) => setAlertType(e.target.value)}>
              <option value="">All types</option>{ALERT_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
            </select>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />Open only</label>
          </div>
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
