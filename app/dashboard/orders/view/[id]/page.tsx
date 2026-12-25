'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useConfirm } from '@/components/confirm-dialog';
import { useAuth } from '@/components/providers/auth-provider';
import { Facts, Lines, Panel, RecordHeader, RecordState, aed, day, label, useRecord } from '@/components/record-view';
import { apiClient } from '@/lib/api';

export default function OrderViewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth() as any;
  const { data: o, state, message, reload } = useRecord(`/api/orders/${id}`);
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [planned, setPlanned] = useState<string | null>(null);
  if (!o) return <RecordState state={state} message={message} noun="Order" back="/dashboard/orders" />;

  const isOffice = ['ADMIN', 'ACCOUNTANT'].includes(String(user?.role || '').toUpperCase());
  const run = async (fn: () => Promise<any>, ok: string) => { setBusy(true); try { await fn(); toast.success(ok); await reload(); } catch (e: any) { toast.error(e?.message || 'That did not work'); } finally { setBusy(false); } };
  const put = (body: any) => apiClient.request(`/api/orders/${id}`, { method: 'PUT', body: JSON.stringify(body) });
  const cancel = async () => {
    if (await ask({ title: `Cancel order ${o.orderNumber}?`, description: 'Reserved or van stock goes back. This cannot be undone.', confirmLabel: 'Cancel order', destructive: true })) run(() => put({ status: 'CANCELLED', reason: 'Cancelled by the office' }), 'Order cancelled');
  };
  const invoice = async () => {
    setBusy(true);
    try { const inv = await apiClient.createInvoiceFromOrder(id); toast.success('Invoice created'); router.push(`/dashboard/invoices/${inv.id}`); }
    catch (e: any) { toast.error(e?.message || 'Could not create the invoice'); } finally { setBusy(false); }
  };
  const items = o.items || o.orderItems || [];
  const invoices = (o.invoices || []).filter((i: any) => !i.deletedAt);
  const live = invoices.some((i: any) => i.status !== 'CANCELLED');

  return (
    <div className="space-y-5">
      {dialog}
      <RecordHeader back="/dashboard/orders" title={o.orderNumber} status={o.status} subtitle={`${label(o.orderType)} · ${day(o.orderDate)}`} actions={<>
        {isOffice && o.status === 'PENDING' && <Button size="sm" disabled={busy} onClick={() => run(() => put({ status: 'CONFIRMED' }), 'Order confirmed')}>Confirm</Button>}
        {isOffice && !live && ['CONFIRMED', 'DISPATCHED', 'DELIVERED'].includes(o.status) && <Button size="sm" disabled={busy} onClick={invoice}>Create invoice</Button>}
        {['PENDING', 'CONFIRMED'].includes(o.status) && !live && <Button size="sm" variant="outline" disabled={busy} onClick={cancel}>Cancel order</Button>}
      </>} />
      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Order">
          <Facts rows={[
            ['Customer', <Link key="c" className="text-primary underline-offset-2 hover:underline" href={`/dashboard/customers/view/${o.customerId}`}>{o.customer?.name}</Link>],
            ['Salesman', o.salesman?.name], ['Payment', label(o.paymentStatus)], ['Notes', o.notes],
            ['Planned delivery', <span key="d" className="flex flex-wrap items-center gap-2">{planned === null ? <>{day(o.deliveryDatePlanned)}{!['CANCELLED', 'DELIVERED'].includes(o.status) && <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setPlanned(o.deliveryDatePlanned?.slice(0, 10) || '')}>Change</Button>}</>
              : <><Input type="date" aria-label="Planned delivery date" className="h-8 w-40" value={planned} onChange={(e) => setPlanned(e.target.value)} /><Button size="sm" className="h-8" disabled={!planned || busy} onClick={() => run(() => put({ delivery_date_planned: planned }), 'Date saved').then(() => setPlanned(null))}>Save</Button><Button size="sm" variant="ghost" className="h-8" onClick={() => setPlanned(null)}>Cancel</Button></>}</span>],
          ]} />
        </Panel>
        <Panel title="Invoices">
          {invoices.length ? <Lines head={['Invoice', 'Status', 'Total']} rows={invoices.map((i: any) => [<Link key="i" className="text-primary hover:underline" href={`/dashboard/invoices/${i.id}`}>{i.invoiceNo}</Link>, label(i.status), aed(i.grandTotal)])} /> : <p className="text-sm text-muted-foreground">Not invoiced yet.</p>}
        </Panel>
      </div>
      <Panel title="Items">
        <Lines head={['Product', 'Quantity', 'Unit price', 'Line total']} rows={items.map((i: any) => [<span key="p"><span className="font-medium">{i.product?.name || 'Product'}</span><span className="block text-xs text-muted-foreground">{i.product?.itemCode}</span></span>, i.quantity, aed(i.unitPrice), aed(i.totalPrice)])} />
        <div className="mt-3 flex flex-col items-end gap-1 border-t border-border pt-3 text-sm">
          {Number(o.totalDiscountAmount) > 0 && <div className="flex gap-6"><span className="text-muted-foreground">Discount</span><span className="tabular-nums">{aed(o.totalDiscountAmount)}</span></div>}
          <div className="flex gap-6 font-semibold"><span>Total</span><span className="tabular-nums">{aed(o.totalAmount)}</span></div>
        </div>
      </Panel>
    </div>
  );
}
