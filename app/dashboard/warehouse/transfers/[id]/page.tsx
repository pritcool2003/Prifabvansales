'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ArrowLeft, AlertTriangle, Info, Truck } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { useConfirm } from '@/components/confirm-dialog';
import { useAuth } from '@/components/providers/auth-provider';
import { canReceiveTransfer, canResolveTransfer, describeApiError, TRANSFER_STATUS_LABELS } from '@/lib/workflow-permissions';
import { LEDGER_MOVEMENT_LABELS, validateReceiptTarget } from '@/lib/transfer-receipt';

/**
 * Warehouse transfer detail (M4.4.4): per-line receipt (cumulative quantities), shortage resolution and receipt history.
 * Every quantity shown is read from the server (`dispatchedQty`, `receivedQty`, `outstandingQty`). The server remains the authority
 * for status changes, stock posting and permissions; nothing here posts stock.
 */
export default function TransferDetailPage() {
  const router = useRouter();
  const params = useParams();
  const id = String(params.id);
  const { user } = useAuth();
  const mayReceive = canReceiveTransfer(user?.role);
  const mayResolve = canResolveTransfer(user?.role);
  const { ask, dialog } = useConfirm();
  const busy = useRef(false); // synchronous re-entry guard: a double click can never send two requests
  const [processing, setProcessing] = useState(false);
  const [transfer, setTransfer] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    // Only the most recently started load may touch the screen: React strict mode (next dev) runs the mount effect twice, and a
    // late first/second response must never reset inputs the user has already started typing in (found by browser run 9).
    const seq = ++loadSeq.current;
    try {
      const t = await apiClient.getWarehouseTransfer(id);
      if (seq !== loadSeq.current) return;
      setTransfer(t);
      setNotFound(false);
      // the inputs always restart from what the server says is already received (cumulative semantics)
      setTargets(Object.fromEntries((t.items || []).map((i: any) => [i.id, String(i.receivedQty)])));
      apiClient.getWarehouseTransferHistory(id).then((h: any) => setHistory(Array.isArray(h) ? h : [])).catch(() => setHistory([]));
    } catch (error: any) {
      if (error?.status === 404) setNotFound(true);
      else toast.error(describeApiError(error, 'Failed to load the transfer'));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  /** One guarded server call: confirmation first, one request, the real state reloaded afterwards whatever the outcome. */
  const run = async (confirmation: Parameters<typeof ask>[0], send: (answer: { values: Record<string, string> }) => Promise<any>, success: string) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const r = await ask(confirmation);
      if (!r) return;
      setProcessing(true);
      try {
        await send(r);
        toast.success(success);
      } catch (error) {
        toast.error(describeApiError(error, 'The server refused the request'));
      } finally {
        setProcessing(false);
        await load();
      }
    } finally {
      busy.current = false;
    }
  };

  if (loading) return <div className="p-6">Loading...</div>;
  if (notFound || !transfer) return <div className="p-6" data-testid="transfer-not-found">Transfer not found</div>;

  const items: any[] = transfer.items || [];
  const open = transfer.status === 'IN_TRANSIT' || transfer.status === 'PARTIALLY_RECEIVED';
  const status = TRANSFER_STATUS_LABELS[transfer.status] || { label: transfer.status, tone: 'bg-muted text-foreground' };
  const itemName = (i: any) => `${i.product?.name || 'Item'}${i.batchNumber ? ` (batch ${i.batchNumber})` : ''}`;
  const errors: Record<string, string | null> = Object.fromEntries(items.map((i) => [i.id, validateReceiptTarget(targets[i.id] ?? '', i.receivedQty, i.dispatchedQty)]));
  const changed = items.filter((i) => !errors[i.id] && Number(targets[i.id]) !== i.receivedQty);
  const invalid = items.some((i) => !!errors[i.id]);
  const missing = items.filter((i) => i.outstandingQty > 0);
  const nobodyReceivedYet = items.every((i) => i.receivedQty === 0);

  const receiveSelected = () => run(
    {
      title: 'Record this receipt?',
      description: `${changed.map((i) => `${itemName(i)}: total received becomes ${targets[i.id]} of ${i.dispatchedQty} dispatched`).join('. ')}. The difference is added to the stock of ${transfer.targetWarehouse?.name}.`,
      confirmLabel: 'Record receipt'
    },
    () => apiClient.receiveWarehouseTransfer(id, changed.map((i) => ({ itemId: i.id, receivedQty: Number(targets[i.id]) }))),
    'Receipt recorded'
  );
  const receiveAll = () => run(
    {
      title: 'Receive everything still outstanding?',
      description: `All ${missing.reduce((s, i) => s + i.outstandingQty, 0)} outstanding unit(s) are recorded as received at ${transfer.targetWarehouse?.name}.`,
      confirmLabel: 'Receive all remaining'
    },
    () => apiClient.receiveWarehouseTransfer(id, items.filter((i) => i.outstandingQty > 0).map((i) => ({ itemId: i.id, receivedQty: i.dispatchedQty }))),
    'Everything received'
  );
  const receiveNothing = () => run(
    {
      title: 'Record that nothing arrived?',
      description: 'No stock is added to the target warehouse and every dispatched unit becomes a shortage. You can then return the units to the source warehouse or write them off. This does not undo anything by itself.',
      confirmLabel: 'Nothing arrived',
      destructive: true
    },
    () => apiClient.receiveWarehouseTransfer(id, items.map((i) => ({ itemId: i.id, receivedQty: 0 }))),
    'Recorded: nothing received'
  );
  const resolve = (action: 'RETURN_TO_SOURCE' | 'WRITE_OFF') => run(
    {
      title: action === 'RETURN_TO_SOURCE' ? 'Return the missing units to the source warehouse?' : 'Write off the missing units?',
      description: action === 'RETURN_TO_SOURCE'
        ? `${missing.map((i) => `${i.outstandingQty} x ${itemName(i)}`).join(', ')} go back into the stock of ${transfer.sourceWarehouse?.name}. The transfer is then closed with variance and cannot be changed.`
        : `${missing.map((i) => `${i.outstandingQty} x ${itemName(i)}`).join(', ')} leave the books as a write-off. This is recorded in the stock ledger only: no financial or general-ledger entry is posted. The transfer is then closed with variance and cannot be changed.`,
      confirmLabel: action === 'RETURN_TO_SOURCE' ? 'Return to source' : 'Write off',
      destructive: action === 'WRITE_OFF',
      fields: [{ name: 'reason', label: 'Reason', required: true, minLength: 5 }]
    },
    (r) => apiClient.resolveWarehouseTransfer(id, action, r.values.reason),
    action === 'RETURN_TO_SOURCE' ? 'Missing units returned to the source warehouse' : 'Missing units written off'
  );

  return (
    <div className="p-6 space-y-6">
      {dialog}
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.push('/dashboard/warehouse')}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Warehouses
        </Button>
        <div className="flex-1">
          <h1 className="text-3xl font-bold text-foreground flex items-center gap-2" data-testid="transfer-title"><Truck className="h-7 w-7" />{transfer.transferNumber || id.slice(0, 8)}</h1>
          <p className="text-muted-foreground mt-1" data-testid="transfer-route">{transfer.sourceWarehouse?.name || '-'} → {transfer.targetWarehouse?.name || '-'}</p>
        </div>
        <Badge className={status.tone} data-testid="transfer-status" data-status={transfer.status}>{status.label}</Badge>
      </div>

      {transfer.status === 'PARTIALLY_RECEIVED' && missing.length > 0 && (
        <div role="alert" data-testid="shortage-banner" className="rounded-md border border-orange-300 bg-orange-50 p-4 text-orange-900 flex gap-3">
          <AlertTriangle className="h-5 w-5 mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Shortage: some dispatched units have not arrived.</p>
            <ul className="text-sm mt-1 list-disc ml-5">
              {missing.map((i) => <li key={i.id} data-testid={`shortage-${i.id}`}>{itemName(i)}: {i.outstandingQty} outstanding</li>)}
            </ul>
            <p className="text-sm mt-1">Receive them when they arrive, or resolve the shortage below.</p>
          </div>
        </div>
      )}
      {transfer.status === 'PARTIALLY_RECEIVED' && missing.length === 0 && (
        <p className="text-sm text-muted-foreground">All lines are complete; refresh to see the final status.</p>
      )}
      {transfer.status === 'CLOSED_WITH_VARIANCE' && (
        <div data-testid="resolution-note" className="rounded-md border border-purple-300 bg-purple-50 p-4 text-purple-900 text-sm">
          <p className="font-semibold">Closed with variance</p>
          <p className="mt-1" data-testid="resolution-text">{transfer.resolution}</p>
          {transfer.resolvedAt && <p className="mt-1">Resolved {new Date(transfer.resolvedAt).toLocaleString()}</p>}
        </div>
      )}

      <Card>
        <CardHeader><CardTitle>Lines</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>Batch</TableHead>
                <TableHead className="text-right">Dispatched</TableHead>
                <TableHead className="text-right">Already received</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                {open && mayReceive && <TableHead className="text-right">Total received after this receipt</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((i) => (
                <TableRow key={i.id} data-testid={`transfer-line-${i.id}`}>
                  <TableCell>{i.product?.name || i.productId}</TableCell>
                  <TableCell>{i.batchNumber || '-'}{i.expiryDate ? ` · exp ${new Date(i.expiryDate).toLocaleDateString('en-GB')}` : ''}</TableCell>
                  <TableCell className="text-right" data-testid={`line-dispatched-${i.id}`}>{i.dispatchedQty}</TableCell>
                  <TableCell className="text-right" data-testid={`line-received-${i.id}`}>{i.receivedQty}</TableCell>
                  <TableCell className="text-right" data-testid={`line-outstanding-${i.id}`}>{i.outstandingQty}</TableCell>
                  {open && mayReceive && (
                    <TableCell className="text-right">
                      <Input
                        type="number" min={i.receivedQty} max={i.dispatchedQty} className="w-28 ml-auto"
                        value={targets[i.id] ?? ''} disabled={processing || i.outstandingQty === 0}
                        onChange={(e) => setTargets((prev) => ({ ...prev, [i.id]: e.target.value }))}
                        data-testid={`receive-input-${i.id}`} aria-label={`Total received for ${itemName(i)}`}
                      />
                      {errors[i.id] && <p className="text-xs text-red-600 mt-1" data-testid={`receive-error-${i.id}`}>{errors[i.id]}</p>}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {items.length === 0 && <p className="text-sm text-muted-foreground py-4">No lines.</p>}
        </CardContent>
      </Card>

      {open && mayReceive && (
        <Card data-testid="receive-panel">
          <CardHeader><CardTitle>Receive at {transfer.targetWarehouse?.name}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground flex gap-2"><Info className="h-4 w-4 mt-0.5 shrink-0" />Enter the <strong>total</strong> received so far for each line (not the new delivery). Only the difference is added to stock; sending the same total again changes nothing.</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={processing || invalid || changed.length === 0} onClick={receiveSelected} data-testid="receive-submit">Record receipt</Button>
              <Button variant="outline" disabled={processing || missing.length === 0} onClick={receiveAll} data-testid="receive-all">Receive all remaining</Button>
              {transfer.status === 'IN_TRANSIT' && nobodyReceivedYet && (
                <Button variant="outline" className="text-red-600" disabled={processing} onClick={receiveNothing} data-testid="receive-zero">Nothing arrived</Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}
      {open && !mayReceive && <p className="text-sm text-muted-foreground" data-testid="no-receive-note">Receiving is done by an administrator, accountant or warehouse staff.</p>}

      {transfer.status === 'PARTIALLY_RECEIVED' && missing.length > 0 && mayResolve && (
        <Card data-testid="resolve-panel">
          <CardHeader><CardTitle>Resolve the shortage</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">Closes the transfer. <strong>Return to source</strong> puts the missing units back into {transfer.sourceWarehouse?.name}. <strong>Write off</strong> removes them from the books in the stock ledger only; no financial or general-ledger entry is posted.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={processing} onClick={() => resolve('RETURN_TO_SOURCE')} data-testid="resolve-return">Return missing units to source</Button>
              <Button variant="outline" className="text-red-600" disabled={processing} onClick={() => resolve('WRITE_OFF')} data-testid="resolve-writeoff">Write off missing units</Button>
            </div>
          </CardContent>
        </Card>
      )}
      {transfer.status === 'PARTIALLY_RECEIVED' && missing.length > 0 && !mayResolve && (
        <p className="text-sm text-muted-foreground" data-testid="no-resolve-note">A shortage is resolved by an administrator or accountant.</p>
      )}

      <Card data-testid="transfer-history">
        <CardHeader><CardTitle>Stock movements</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Movement</TableHead><TableHead>Product</TableHead><TableHead className="text-right">Quantity</TableHead></TableRow></TableHeader>
            <TableBody>
              {history.map((h) => (
                <TableRow key={h.id} data-testid="history-row" data-movement={h.movementType}>
                  <TableCell>{new Date(h.createdAt).toLocaleString()}</TableCell>
                  <TableCell>{LEDGER_MOVEMENT_LABELS[h.movementType] || h.movementType}</TableCell>
                  <TableCell>{h.product?.name || h.productId}{h.batchNumber ? ` (batch ${h.batchNumber})` : ''}</TableCell>
                  <TableCell className="text-right">{h.quantity}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {history.length === 0 && <p className="text-sm text-muted-foreground py-3">No movements yet.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
