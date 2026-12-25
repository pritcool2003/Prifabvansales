'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/components/providers/auth-provider';
import { Facts, Lines, Panel, RecordHeader, RecordState, day, useRecord } from '@/components/record-view';
import { apiClient } from '@/lib/api';

export default function VanTransferPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth() as any;
  const { data: t, state, message, reload } = useRecord(`/api/van-transfers/${id}`);
  const [busy, setBusy] = useState(false);
  if (!t) return <RecordState state={state} message={message} noun="Transfer" back="/dashboard/van-transfers" />;
  const role = String(user?.role || '').toUpperCase();
  const manager = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'].includes(role);
  const act = async (a: 'approve' | 'reject' | 'complete', ok: string) => { setBusy(true); try { await apiClient.request(`/api/van-transfers/${id}/${a}`, { method: 'PUT' }); toast.success(ok); reload(); } catch (e: any) { toast.error(e?.message || 'That did not work'); } finally { setBusy(false); } };
  return (
    <div className="space-y-5">
      <RecordHeader back="/dashboard/van-transfers" title={t.transfer_number} status={t.status} subtitle={`${t.from_salesman_name} → ${t.to_salesman_name}`} actions={<>
        {manager && t.status === 'PENDING' && <><Button size="sm" disabled={busy} onClick={() => act('approve', 'Transfer approved')}>Approve</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => act('reject', 'Transfer rejected')}>Reject</Button></>}
        {(manager || role === 'WAREHOUSE') && t.status === 'APPROVED' && <Button size="sm" disabled={busy} onClick={() => act('complete', 'Transfer completed, van stock moved')}>Complete</Button>}
      </>} />
      <Panel title="Transfer"><Facts rows={[['From van of', t.from_salesman_name], ['To van of', t.to_salesman_name], ['Reason', t.reason], ['Started', day(t.date_initiated)], ['Approved by', t.approved_by_name], ['Completed', day(t.date_completed)]]} /></Panel>
      <Panel title="Items"><Lines head={['Product', 'Code', 'Quantity']} rows={(t.items || []).map((i: any) => [i.product_name, i.product_sku, i.quantity])} /></Panel>
    </div>
  );
}
