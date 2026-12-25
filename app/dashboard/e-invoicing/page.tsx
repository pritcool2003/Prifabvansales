'use client';

/**
 * UAE e-invoicing (Peppol PINT AE) — takeover 2026-12-18. Readiness, document log, batch preparation and XML download.
 * Documents are prepared from posted invoices and approved credit notes; transmission happens through the configured ASP.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, RefreshCw, Send, FileDown, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const TONE: Record<string, string> = {
  TRANSMITTED: 'bg-green-100 text-green-800', READY: 'bg-blue-100 text-blue-800', NOT_REQUIRED: 'bg-zinc-100 text-zinc-700',
  INVALID: 'bg-red-100 text-red-800', REJECTED: 'bg-red-100 text-red-800', ERROR: 'bg-amber-100 text-amber-800', SENDING: 'bg-indigo-100 text-indigo-800',
};

export default function EInvoicingPage() {
  const [readiness, setReadiness] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, l] = await Promise.all([apiClient.request('/api/einvoicing/readiness'), apiClient.request('/api/einvoicing/logs?limit=200')]);
      setReadiness(r); setLogs(Array.isArray(l) ? l : []);
    } catch (e: any) { toast.error(describeApiError(e, 'Failed to load e-invoicing')); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const processPending = async () => {
    setBusy('batch');
    try {
      const r = await apiClient.request('/api/einvoicing/process-pending', { method: 'POST', body: JSON.stringify({}) });
      toast.success(`Processed: ${Object.entries(r || {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing pending'}`);
      await load();
    } catch (e: any) { toast.error(describeApiError(e, 'Batch failed')); } finally { setBusy(null); }
  };
  const transmit = async (id: string) => {
    setBusy(id);
    try { const r = await apiClient.request(`/api/einvoicing/logs/${id}/transmit`, { method: 'POST', body: JSON.stringify({}) }); toast.success(`Status: ${r.status}`); await load(); }
    catch (e: any) { toast.error(describeApiError(e, 'Transmission failed')); } finally { setBusy(null); }
  };
  const download = async (id: string) => {
    try {
      const res = await fetch(`/api/einvoicing/logs/${id}/xml`, { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `einvoice-${id}.xml`; a.click(); URL.revokeObjectURL(a.href);
    } catch (e: any) { toast.error(e?.message || 'Download failed'); }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">E-Invoicing (UAE)</h1>
          <p className="text-muted-foreground mt-1">Peppol PINT AE documents for tax invoices and credit notes to VAT-registered buyers</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={load} disabled={loading}><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
          <Button onClick={processPending} disabled={busy === 'batch'}>{busy === 'batch' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}Prepare pending documents</Button>
        </div>
      </div>

      <ArchiveExport />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">{readiness?.ready ? <CheckCircle2 className="h-5 w-5 text-green-600" /> : <AlertTriangle className="h-5 w-5 text-amber-600" />}Readiness</CardTitle>
          <CardDescription>Service provider mode: <strong>{readiness?.aspMode || '…'}</strong></CardDescription>
        </CardHeader>
        <CardContent>
          {readiness?.problems?.length ? <ul className="list-disc pl-5 text-sm space-y-1" style={{ color: 'var(--vs-warning-text)' }}>{readiness.problems.map((p: string) => <li key={p}>{p}</li>)}</ul> : <p className="text-sm" style={{ color: 'var(--vs-success-text)' }}>Company data and service provider are configured.</p>}
          <div className="mt-3 flex flex-wrap gap-2">{Object.entries(readiness?.counts || {}).map(([k, v]) => <Badge key={k} variant="outline" className={TONE[k] || ''}>{k}: {String(v)}</Badge>)}</div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Documents</CardTitle><CardDescription>Most recent first. INVALID entries list what to correct; fix the data and prepare again.</CardDescription></CardHeader>
        <CardContent>
          {loading ? <div className="flex justify-center p-8"><Loader2 className="h-6 w-6 animate-spin" /></div> : logs.length === 0 ? <p className="text-muted-foreground text-center py-8">No e-invoicing documents yet.</p> : (
            <Table>
              <TableHeader><TableRow><TableHead>Created</TableHead><TableHead>Type</TableHead><TableHead>Status</TableHead><TableHead>Details</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {logs.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell>{new Date(l.createdAt).toLocaleString()}</TableCell>
                    <TableCell>{l.documentType === 'CREDIT_NOTE' ? 'Credit note' : 'Invoice'}</TableCell>
                    <TableCell><Badge variant="outline" className={TONE[l.status] || ''}>{l.status}</Badge></TableCell>
                    <TableCell className="text-sm text-muted-foreground max-w-md">
                      {l.validationErrors ? l.validationErrors.map((e: any) => e.message).join('; ') : l.transmissionId ? `Provider ID ${l.transmissionId}` : ''}
                    </TableCell>
                    <TableCell className="text-right space-x-2">
                      {['READY', 'ERROR'].includes(l.status) && readiness?.aspMode !== 'none' && <Button size="sm" variant="outline" disabled={busy === l.id} onClick={() => transmit(l.id)}>Transmit</Button>}
                      {!['INVALID', 'NOT_REQUIRED'].includes(l.status) && <Button size="sm" variant="ghost" onClick={() => download(l.id)} aria-label="Download XML"><FileDown className="h-4 w-4" /></Button>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** Tax-record archive (2026-12-24): all PINT AE files of a date range with an index, as one ZIP (keep at least 5 years). */
function ArchiveExport() {
  const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10);
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/einvoicing/archive?from=${from}&to=${to}`, { credentials: 'include' });
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || `Export failed (${res.status})`); }
      const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = `einvoice-archive-${from}-to-${to}.zip`; a.click(); URL.revokeObjectURL(a.href);
    } catch (e: any) { toast.error(e?.message || 'Export failed'); } finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>Archive export</CardTitle><CardDescription>Every e-invoice and credit note file in a date range, with an index, as one ZIP. Tax rules require keeping them at least 5 years and giving them to the FTA on request.</CardDescription></CardHeader>
      <CardContent className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><label htmlFor="ar-f" className="text-sm">From</label><input id="ar-f" type="date" className="block rounded border bg-background px-3 py-2 text-sm" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><label htmlFor="ar-t" className="text-sm">To</label><input id="ar-t" type="date" className="block rounded border bg-background px-3 py-2 text-sm" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <Button variant="outline" onClick={run} disabled={busy}>{busy ? 'Preparing…' : 'Download ZIP'}</Button>
      </CardContent>
    </Card>
  );
}
