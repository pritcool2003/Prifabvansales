'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/components/providers/auth-provider';
import { Facts, Lines, Panel, RecordHeader, RecordState, aed, day, label, useRecord } from '@/components/record-view';

export default function CustomerViewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth() as any;
  const role = String(user?.role || '').toUpperCase();
  const money = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'SALESMAN'].includes(role);
  const canEdit = ['ADMIN', 'ACCOUNTANT', 'SALESMAN'].includes(role);
  const { data: c, state, message } = useRecord(`/api/customers/${id}`);
  const balance = useRecord(money ? `/api/receivables/customers/${id}/balance` : null);
  const orders = useRecord<any[]>(money ? `/api/orders?customerId=${id}&limit=10` : null);
  const invoices = useRecord<any[]>(money ? `/api/invoices?customerId=${id}&limit=10` : null);
  if (!c) return <RecordState state={state} message={message} noun="Customer" back="/dashboard/customers" />;
  const b = balance.data;
  const limit = Number(c.creditLimit || 0);
  return (
    <div className="space-y-5">
      <RecordHeader back="/dashboard/customers" title={c.name} subtitle={[c.customerCode, c.city].filter(Boolean).join(' · ')} status={c.isBlocked ? <Badge variant="outline" className="border-red-500/30 bg-red-500/15 text-red-300">Blocked</Badge> : c.status}
        actions={<>
          {['ADMIN', 'ACCOUNTANT'].includes(role) && <Button size="sm" variant="outline" onClick={() => router.push(`/dashboard/receivables?customerId=${id}`)}>Receivables</Button>}
          {canEdit && <Button size="sm" onClick={() => router.push(`/dashboard/customers/edit/${id}`)}>Edit</Button>}
        </>} />
      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Details">
          <Facts rows={[['Phone', c.phone], ['Email', c.email], ['Address', c.address || c.officeAddress], ['Type', c.customerType], ['TRN', c.trn], ['Delivery window', c.deliveryWindowFrom ? `${c.deliveryWindowFrom}–${c.deliveryWindowTo || ''} ${c.deliveryDays || ''}` : null],
            ['Position', c.latitude && c.longitude ? `${Number(c.latitude).toFixed(5)}, ${Number(c.longitude).toFixed(5)} (radius ${c.geofenceRadius} m)` : 'Not set: check-in cannot be verified']]} />
        </Panel>
        <Panel title="Credit">
          <Facts rows={[['Credit limit', limit ? aed(limit) : 'None set'], ['Credit days', c.creditDays],
            ...(b ? [['Net balance', <strong key="n">{aed(b.netBalance)}</strong>], ['Open invoices', `${b.openInvoiceCount} · ${aed(b.invoiceOutstanding)}`], ['Unapplied receipts', aed(b.unappliedOnAccount)], ['Unapplied credit notes', aed(b.unappliedCreditNotes)], ['Cheques waiting (PDC)', aed(b.pdcInHand)], ...(limit ? [['Available credit', aed(Math.max(0, limit - Number(b.netBalance)))]] : [])] as [string, any][] : [])]} />
          {balance.state === 'error' && <p className="mt-2 text-xs text-muted-foreground">{balance.message}</p>}
        </Panel>
      </div>
      {money && <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Latest orders"><Lines empty={orders.state === 'loading' ? 'Loading…' : 'No orders yet'} head={['Order', 'Date', 'Status', 'Total']} rows={(orders.data || []).map((o) => [<Link key="o" className="text-primary hover:underline" href={`/dashboard/orders/view/${o.id}`}>{o.orderNumber}</Link>, day(o.orderDate), label(o.status), aed(o.totalAmount)])} /></Panel>
        <Panel title="Latest invoices"><Lines empty={invoices.state === 'loading' ? 'Loading…' : 'No invoices yet'} head={['Invoice', 'Date', 'Status', 'Total']} rows={(invoices.data || []).map((i) => [<Link key="i" className="text-primary hover:underline" href={`/dashboard/invoices/${i.id}`}>{i.invoiceNo}</Link>, day(i.createdAt), label(i.status), aed(i.grandTotal)])} /></Panel>
      </div>}
    </div>
  );
}
