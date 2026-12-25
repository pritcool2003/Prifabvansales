'use client';

/**
 * Demo data (2026-12-24): load a sample data set for testing and training, then keep it as ordinary data or remove exactly
 * what it added. Administrators only; the server refuses loading on a production server and when e-invoices go to a real provider.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Database, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';
import { useAuth } from '@/components/providers/auth-provider';

const REMOVE = 'REMOVE DEMO DATA';
const KEEP = 'KEEP DEMO DATA';
const when = (v?: string | null) => (v ? new Date(v).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
const LABEL: Record<string, string> = {
  warehouses: 'Warehouse', territories: 'Territories', users: 'Users', vans: 'Vans', categories: 'Categories', products: 'Products', customers: 'Customers',
  routes: 'Routes', beatPlans: 'Beat plans', promotions: 'Promotion (slab)', sales: 'Van sales', invoices: 'Invoices', collections: 'Collections', returns: 'Return (pending)',
};

export default function DemoDataPage() {
  const { user } = useAuth() as any;
  const isAdmin = user?.role === 'ADMIN';
  const [st, setSt] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const [loaded, setLoaded] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [confirm, setConfirm] = useState('');
  const [mode, setMode] = useState<'' | 'remove' | 'keep'>('');

  const refresh = useCallback(async () => {
    try { setSt(await apiClient.request('/api/demo-data')); } catch (e) { toast.error(describeApiError(e, 'Could not load the demo data status')); }
  }, []);
  useEffect(() => { if (isAdmin) refresh(); }, [isAdmin, refresh]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try { await fn(); } catch (e) { toast.error(describeApiError(e, 'That did not work')); } finally { setBusy(''); refresh(); }
  };
  const load = () => run('load', async () => {
    const r = await apiClient.request('/api/demo-data/load', { method: 'POST', body: JSON.stringify({}) });
    setLoaded(r); toast.success('Demo data loaded');
  });
  const openRemove = () => run('preview', async () => {
    setPreview(await apiClient.request('/api/demo-data/removal-preview')); setMode('remove'); setConfirm('');
  });
  const doRemove = () => run('remove', async () => {
    const r = await apiClient.request('/api/demo-data/remove', { method: 'POST', body: JSON.stringify({ confirm }) });
    setMode(''); setPreview(null); setLoaded(null); toast.success(`Demo data removed (${r.removed} rows). ${r.numbering}`);
  });
  const doKeep = () => run('keep', async () => {
    await apiClient.request('/api/demo-data/keep', { method: 'POST', body: JSON.stringify({ confirm }) });
    setMode(''); setLoaded(null); toast.success('Demo data kept as ordinary data');
  });

  if (!isAdmin) return <div className="p-6">Only administrators can load or remove demo data.</div>;
  if (!st) return <div className="p-6">Loading…</div>;

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground flex items-center gap-2"><Database className="h-7 w-7" />Demo Data</h1>
        <p className="text-muted-foreground mt-1">Load sample customers, products, stock, routes and sales for testing or training. When you are done, keep it as ordinary data or remove exactly what it added. Your own data is not changed.</p>
      </div>

      {!st.loaded && !st.loading && (
        <Card>
          <CardHeader>
            <CardTitle>Load demo data</CardTitle>
            <CardDescription>
              Adds 1 warehouse, 2 territories, 5 users (supervisor, storekeeper, accountant, 2 salesmen), 2 vans, 8 products, 10 Dubai customers on daily routes,
              opening stock, loaded vans, 4 van sales with invoices, 2 collections, a pending return and a slab promotion. Everything is named &quot;Demo&quot;.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {!st.allowed && (st.reasons || []).map((r: string) => <p key={r} className="flex gap-2 text-sm text-amber-600"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />{r}</p>)}
            {(st.warnings || []).map((r: string) => <p key={r} className="flex gap-2 text-sm text-amber-600"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />{r}</p>)}
            {st.last && <p className="text-sm text-muted-foreground">Last demo data: {st.last.status === 'REMOVED' ? 'removed' : st.last.status === 'KEPT' ? 'kept as ordinary data' : st.last.status.toLowerCase()} on {when(st.last.finishedAt || st.last.loadedAt)}{st.last.error ? ` — ${st.last.error}` : ''}</p>}
            <Button onClick={load} disabled={!st.allowed || Boolean(busy)}>{busy === 'load' ? 'Loading demo data… (about a minute)' : 'Load demo data'}</Button>
          </CardContent>
        </Card>
      )}

      {st.loading && <Card><CardHeader><CardTitle>Demo data is loading…</CardTitle><CardDescription>Refresh this page in a minute.</CardDescription></CardHeader></Card>}

      {loaded && (
        <Card className="border-green-500">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-green-500" />Demo logins</CardTitle>
            <CardDescription>Write the password down now. It is shown only once and is not stored. Salesmen can sign in on the phone app.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>Password for all demo users: <code className="rounded bg-muted px-2 py-1 font-mono text-base">{loaded.password}</code></div>
            <table className="w-full text-left">
              <thead><tr className="text-muted-foreground"><th className="py-1">Role</th><th>Name</th><th>Email</th></tr></thead>
              <tbody>{loaded.logins.map((u: any) => <tr key={u.email}><td className="py-1">{u.role.toLowerCase()}</td><td>{u.name}</td><td className="font-mono">{u.email}</td></tr>)}</tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {st.loaded && (
        <Card>
          <CardHeader>
            <CardTitle>Demo data is loaded</CardTitle>
            <CardDescription>Loaded on {when(st.batch?.loadedAt)} · tag {st.batch?.summary?.tag}. Orders, visits and other work testers do for demo customers counts as demo data too.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {st.batch?.summary?.created && (
              <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
                {Object.entries(st.batch.summary.created).map(([k, v]) => <div key={k}><span className="font-semibold">{String(v)}</span> <span className="text-muted-foreground">{LABEL[k] || k}</span></div>)}
              </div>
            )}
            {st.batch?.summary?.logins && <p className="text-sm text-muted-foreground">Demo users: {st.batch.summary.logins.map((u: any) => u.email).join(', ')}</p>}
            <div className="flex flex-wrap gap-3">
              <Button variant="destructive" onClick={openRemove} disabled={Boolean(busy)}>{busy === 'preview' ? 'Checking…' : 'Remove demo data'}</Button>
              <Button variant="outline" onClick={() => { setMode('keep'); setConfirm(''); }} disabled={Boolean(busy)}>Keep demo data</Button>
            </div>

            {mode === 'remove' && preview && (
              <div className="space-y-3 rounded-md border p-4">
                {preview.blocked ? (
                  <>
                    <p className="flex gap-2 font-semibold text-red-600"><AlertTriangle className="h-5 w-5 shrink-0" />Real documents contain demo data, so it cannot be removed yet.</p>
                    <p className="text-sm">Cancel or correct these documents first:</p>
                    <ul className="list-disc pl-6 text-sm">{preview.blockers.map((b: any) => <li key={`${b.table}-${b.id}`}>{b.table} line in {b.realParentTable} {b.realParentId}</li>)}</ul>
                  </>
                ) : (
                  <>
                    <p className="font-semibold">{preview.totalRows} rows will be deleted:</p>
                    <div className="grid grid-cols-2 gap-1 text-sm md:grid-cols-4">{Object.entries(preview.remove).map(([t, n]) => <div key={t}><span className="font-semibold">{String(n)}</span> <span className="text-muted-foreground">{t.replace(/_/g, ' ')}</span></div>)}</div>
                    {preview.clear.length > 0 && <p className="text-sm">These records stay, with their link to demo data cleared: {preview.clear.map((c: any) => `${c.rows} ${c.table.replace(/_/g, ' ')} (${c.column.replace(/_/g, ' ')})`).join(', ')}.</p>}
                    {preview.erpAlreadyExported > 0 && <p className="flex gap-2 text-sm text-amber-600"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />Your ERP has already taken {preview.erpAlreadyExported} demo export(s). Reverse them in the ERP; their export records are kept here.</p>}
                    <p className="text-sm text-muted-foreground">{preview.numbering} The audit log is kept. This cannot be undone.</p>
                    <label className="block text-sm">Type <b>{REMOVE}</b> to confirm</label>
                    <Input aria-label="Confirmation" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                    <div className="flex gap-3">
                      <Button variant="destructive" onClick={doRemove} disabled={confirm !== REMOVE || Boolean(busy)}>{busy === 'remove' ? 'Removing…' : 'Delete demo data'}</Button>
                      <Button variant="ghost" onClick={() => setMode('')}>Cancel</Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {mode === 'keep' && (
              <div className="space-y-3 rounded-md border p-4">
                <p className="text-sm">The demo records become ordinary data and can then only be changed or deleted one by one. Demo users keep working; change their passwords or delete them in Users if they should not stay.</p>
                <label className="block text-sm">Type <b>{KEEP}</b> to confirm</label>
                <Input aria-label="Confirmation" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                <div className="flex gap-3">
                  <Button onClick={doKeep} disabled={confirm !== KEEP || Boolean(busy)}>{busy === 'keep' ? 'Saving…' : 'Keep demo data'}</Button>
                  <Button variant="ghost" onClick={() => setMode('')}>Cancel</Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
