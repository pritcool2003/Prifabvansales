'use client';

/**
 * Supervisor queue for offline sales that exceeded the van's stock (M4 inventory conflict policy).
 * A conflict is never applied automatically: reject it, or approve an override with a mandatory reason (audited).
 */
import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function StockConflictsPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [status, setStatus] = useState('PENDING');
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = async (s = status) => {
    try { setRows(await apiClient.request(`/api/inventory/stock-conflicts?status=${s}`)); }
    catch (e: any) { toast.error(e?.message || 'Failed to load conflicts'); }
  };
  useEffect(() => { load(); }, []);

  const act = async (id: string, action: 'override' | 'reject') => {
    setBusy(true);
    try {
      await apiClient.request(`/api/inventory/stock-conflicts/${id}/${action}`, { method: 'POST', body: JSON.stringify({ reason: reasons[id] || '' }) });
      toast.success(action === 'override' ? 'Override approved: sale posted' : 'Conflict rejected');
      await load();
    } catch (e: any) { toast.error(`${e?.code ? e.code + ': ' : ''}${e?.message || 'Request failed'}`); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-2xl font-bold">Offline stock conflicts</h1>
      <p className="text-sm text-muted-foreground">Sales captured offline that the van stock could not cover. Nothing is posted until a supervisor decides.</p>
      <div className="flex gap-2">
        {['PENDING', 'APPROVED_OVERRIDE', 'REJECTED'].map((s) => (
          <Button key={s} size="sm" variant={s === status ? 'default' : 'outline'} onClick={() => { setStatus(s); load(s); }}>{s.replace('_', ' ')}</Button>
        ))}
      </div>
      {rows.map((r) => (
        <Card key={r.id} data-testid={`conflict-${r.clientRequestId}`}>
          <CardHeader><CardTitle className="text-base">{r.clientRequestId}</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>Salesman {r.salesmanId} · product {r.details?.productId} · van had <b>{r.details?.available}</b>, sold offline <b>{r.details?.requested}</b></div>
            <div className="text-muted-foreground">Raised {new Date(r.createdAt).toLocaleString()} · status {r.status}{r.resolutionReason ? ` · reason: ${r.resolutionReason}` : ''}{r.resultingOrderId ? ` · order ${r.resultingOrderId}` : ''}</div>
            {r.status === 'PENDING' && (
              <div className="flex flex-wrap items-center gap-2">
                <Input className="w-96" placeholder="Reason (required, min 10 characters)" value={reasons[r.id] || ''} data-testid="conflict-reason"
                  onChange={(e) => setReasons((p) => ({ ...p, [r.id]: e.target.value }))} />
                <Button size="sm" disabled={busy} onClick={() => act(r.id, 'override')}>Approve override</Button>
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => act(r.id, 'reject')}>Reject</Button>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
      {!rows.length && <div className="text-sm text-muted-foreground">No {status.toLowerCase().replace('_', ' ')} conflicts</div>}
    </div>
  );
}
