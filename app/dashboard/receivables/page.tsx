'use client';

/**
 * Customer receivables workbench (M4.4). Every figure comes from GET /api/receivables/customers/:id/statement;
 * allocation, reversal and credit-note application are performed by the API. No financial arithmetic lives here.
 */
import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

const aed = (n: any) => `AED ${Number(n || 0).toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ReceivablesPage() {
  const [customers, setCustomers] = useState<any[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [st, setSt] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [reverseReason, setReverseReason] = useState('');
  // what the user typed: key = `${sourceId}:${invoiceId}` -> amount string
  const [alloc, setAlloc] = useState<Record<string, string>>({});

  // deep link from other screens: /dashboard/receivables?customerId=<id>
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('customerId');
    if (id) { setCustomerId(id); load(id); }
  }, []);

  useEffect(() => { apiClient.getCustomers().then(setCustomers).catch(() => toast.error('Failed to load customers')); }, []);

  const load = async (id = customerId) => {
    if (!id) return;
    try { setSt(await apiClient.request(`/api/receivables/customers/${id}/statement`)); setAlloc({}); }
    catch (e: any) { toast.error(e?.message || 'Failed to load statement'); }
  };

  const post = async (url: string, body: any, ok: string) => {
    setBusy(true);
    try { await apiClient.request(url, { method: 'POST', body: JSON.stringify(body) }); toast.success(ok); await load(); }
    catch (e: any) { toast.error(`${e?.code ? e.code + ': ' : ''}${e?.message || 'Request failed'}`); }
    finally { setBusy(false); }
  };

  const reverseReceipt = (r: any) => {
    if (reverseReason.trim().length < 5) return toast.error('Enter a reversal reason first');
    post(`/api/receivables/collections/${r.id}/reverse`, { reason: reverseReason.trim() }, `Receipt ${r.receiptNo} reversed`);
  };

  const allocationsFor = (sourceId: string, targets: { id: string; kind: 'invoice' | 'debit' }[]) =>
    targets
      .map((t) => ({ t, amount: Number(alloc[`${sourceId}:${t.id}`] || 0) }))
      .filter((x) => x.amount > 0)
      .map((x) => (x.t.kind === 'invoice' ? { invoice_id: x.t.id, amount: x.amount } : { debit_note_id: x.t.id, amount: x.amount }));

  const targets = st ? [
    ...st.openInvoices.map((i: any) => ({ id: i.id, kind: 'invoice' as const, label: i.invoiceNo, outstanding: i.outstanding })),
    ...st.openDebits.map((d: any) => ({ id: d.id, kind: 'debit' as const, label: `${d.number} (debit note)`, outstanding: d.outstanding })),
  ] : [];

  // plain function (not a component) so inputs keep focus across re-renders
  const allocInputs = (sourceId: string, only?: 'invoice') => (
    <div className="mt-2 grid gap-1">
      {targets.filter((t) => !only || t.kind === only).map((t) => (
        <div key={t.id} className="flex items-center gap-2 text-sm">
          <span className="w-56">{t.label} <span className="text-muted-foreground">due {aed(t.outstanding)}</span></span>
          <Input className="h-8 w-32" type="number" min="0" step="0.01" placeholder="0.00"
            value={alloc[`${sourceId}:${t.id}`] || ''} onChange={(e) => setAlloc((p) => ({ ...p, [`${sourceId}:${t.id}`]: e.target.value }))} />
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-2xl font-bold">Customer Receivables</h1>
      <div className="max-w-md">
        <Select value={customerId} onValueChange={(v) => { setCustomerId(v); load(v); }}>
          <SelectTrigger data-testid="rcv-customer"><SelectValue placeholder="Select customer" /></SelectTrigger>
          <SelectContent>
            {customers
              .filter((c) => !filter || `${c.customerCode} ${c.name}`.toLowerCase().includes(filter.toLowerCase()))
              .map((c) => <SelectItem key={c.id} value={c.id}>{c.customerCode} · {c.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input className="mt-2" placeholder="Filter by code or name (e.g. UI-C1)" value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="rcv-filter" />
      </div>

      {st && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="rcv-summary">
            {[
              ['Invoices outstanding', st.balance.invoiceOutstanding],
              ['Unapplied receipts', st.balance.unappliedOnAccount],
              ['Unapplied credit notes', st.balance.unappliedCreditNotes],
              ['Debit notes owed', st.balance.debitNotesOutstanding],
              ['Net balance', st.balance.netBalance],
            ].map(([k, v]: any) => (
              <Card key={k}><CardContent className="p-3"><div className="text-xs text-muted-foreground">{k}</div><div className="text-lg font-semibold">{aed(v)}</div></CardContent></Card>
            ))}
          </div>
          <div className="text-sm text-muted-foreground">PDCs in hand (not netted): {aed(st.balance.pdcInHand)}</div>

          <Card>
            <CardHeader><CardTitle>Aging (from invoice date)</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-4 gap-3 text-sm" data-testid="rcv-aging">
              {[['0-30', st.aging.current], ['31-60', st.aging.d31_60], ['61-90', st.aging.d61_90], ['90+', st.aging.over90]].map(([k, v]: any) => (
                <div key={k}><div className="text-xs text-muted-foreground">{k} days</div><div className="font-semibold">{aed(v)}</div></div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Open invoices</CardTitle></CardHeader>
            <CardContent>
              <table className="w-full text-sm"><thead><tr className="text-left"><th>Invoice</th><th>Age</th><th>Total</th><th>Outstanding</th><th>Status</th></tr></thead>
                <tbody>{st.openInvoices.map((i: any) => (
                  <tr key={i.id}><td>{i.invoiceNo}</td><td>{i.ageDays}d</td><td>{aed(i.grandTotal)}</td><td>{aed(i.outstanding)}</td><td>{i.status}</td></tr>
                ))}{!st.openInvoices.length && <tr><td colSpan={5}>None</td></tr>}</tbody></table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>On-account receipts</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {st.unappliedReceipts.map((r: any) => (
                <div key={r.id} className="rounded border p-3" data-testid={`rcv-receipt-${r.receiptNo}`}>
                  <div className="flex items-center justify-between text-sm">
                    <span>{r.receiptNo} · {r.method} · {aed(r.amount)} (unapplied {aed(r.unapplied)})</span>
                    <span className="flex gap-2">
                      <Button size="sm" disabled={busy} onClick={() => {
                        const allocations = allocationsFor(r.id, targets);
                        if (!allocations.length) return toast.error('Enter an amount against at least one invoice or debit note');
                        post(`/api/receivables/collections/${r.id}/apply`, { allocations }, 'Receipt applied');
                      }}>Apply</Button>
                      <Button size="sm" variant="destructive" disabled={busy} onClick={() => reverseReceipt(r)}>Reverse</Button>
                    </span>
                  </div>
                  {allocInputs(r.id)}
                </div>
              ))}
              {!st.unappliedReceipts.length && <div className="text-sm text-muted-foreground">No unapplied receipts</div>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Recent receipts</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {(st.recentReceipts || []).map((r: any) => (
                <div key={r.id} className="flex items-center justify-between rounded border p-2" data-testid={`rcv-recent-${r.receiptNo}`}>
                  <span>{r.receiptNo} · {r.method} · {aed(r.amount)}{r.invoiceNo ? ` · invoice ${r.invoiceNo}` : ' · on account'}{!r.invoiceNo && r.appliedOnAccount > 0 ? ` (applied ${aed(r.appliedOnAccount)})` : ''}</span>
                  <Button size="sm" variant="destructive" disabled={busy} onClick={() => reverseReceipt(r)}>Reverse</Button>
                </div>
              ))}
              {!(st.recentReceipts || []).length && <div className="text-muted-foreground">No receipts</div>}
              <div className="flex items-center gap-2 pt-1">
                <Input className="w-96" placeholder="Reversal reason (required)" value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} data-testid="rcv-reverse-reason" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Credit notes with unapplied balance</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {st.unappliedCredits.map((n: any) => (
                <div key={n.id} className="rounded border p-3" data-testid={`rcv-cn-${n.number}`}>
                  <div className="flex items-center justify-between text-sm">
                    <span>{n.number} · {aed(n.total)} (unapplied {aed(n.unapplied)})</span>
                    <Button size="sm" disabled={busy} onClick={() => {
                      const allocations = allocationsFor(n.id, targets.filter((t) => t.kind === 'invoice'));
                      if (!allocations.length) return toast.error('Enter an amount against at least one invoice');
                      post(`/api/receivables/credit-notes/${n.id}/apply`, { allocations }, 'Credit note applied');
                    }}>Apply to invoices</Button>
                  </div>
                  {allocInputs(n.id, 'invoice')}
                </div>
              ))}
              {!st.unappliedCredits.length && <div className="text-sm text-muted-foreground">No unapplied credit notes</div>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Debit notes owed</CardTitle></CardHeader>
            <CardContent className="text-sm">
              {st.openDebits.map((d: any) => <div key={d.id}>{d.number} · outstanding {aed(d.outstanding)} (collect via “Apply” on an on-account receipt, or Collections → Add)</div>)}
              {!st.openDebits.length && 'None'}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
