'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/components/providers/auth-provider';
import { Facts, Lines, Panel, RecordHeader, RecordState, aed, day, useRecord } from '@/components/record-view';
import { apiClient } from '@/lib/api';

export default function DebitNotePage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth() as any;
  const { data: n, state, message, reload } = useRecord(`/api/debit-notes/${id}`);
  const [busy, setBusy] = useState(false);
  if (!n) return <RecordState state={state} message={message} noun="Debit note" back="/dashboard/debit-notes" />;
  const set = async (status: string) => { setBusy(true); try { await apiClient.request(`/api/debit-notes/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) }); toast.success(`Debit note ${status.toLowerCase()}`); reload(); } catch (e: any) { toast.error(e?.message || 'Could not change the status'); } finally { setBusy(false); } };
  const office = ['ADMIN', 'ACCOUNTANT'].includes(String(user?.role || '').toUpperCase());
  return (
    <div className="space-y-5">
      <RecordHeader back="/dashboard/debit-notes" title={n.debit_note_number} status={n.status} subtitle={n.customer_name} actions={office && n.status === 'Pending Approval' && <><Button size="sm" disabled={busy} onClick={() => set('Approved')}>Approve</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => set('Rejected')}>Reject</Button></>} />
      <Panel title="Debit note"><Facts rows={[['Customer', <Link key="c" className="text-primary hover:underline" href={`/dashboard/customers/view/${n.customer_id}`}>{n.customer_name}</Link>], ['Original invoice', n.original_invoice_id && <Link key="i" className="text-primary hover:underline" href={`/dashboard/invoices/${n.original_invoice_id}`}>{n.original_invoice_no}</Link>], ['Reason', n.reason], ['Issued', day(n.date_issued)], ['Approved by', n.approved_by], ['Total with VAT', <strong key="t">{aed(n.amount)}</strong>]]} /></Panel>
      <Panel title="Lines"><Lines head={['Product', 'Quantity', 'Unit price', 'VAT', 'Total']} rows={(n.lines || []).map((l: any) => [l.product?.name || l.description, l.qty, aed(l.unitPrice), aed(l.vatAmount), aed(l.lineTotalIncVat)])} /></Panel>
    </div>
  );
}
