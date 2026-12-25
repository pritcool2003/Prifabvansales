'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { toast } from '@/lib/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Facts, Lines, Panel, RecordHeader, RecordState, aed, day, label, useRecord } from '@/components/record-view';
import { apiClient } from '@/lib/api';

function ProductName({ id }: { id: string }) { const { data, state } = useRecord(`/api/products/${id}`); return <>{data?.name || (state === 'loading' ? '…' : 'Deleted product')}</>; }

export default function PromotionPage() {
  const { id } = useParams<{ id: string }>();
  const { data: p, state, message, reload } = useRecord(`/api/promotions/${id}`);
  const [busy, setBusy] = useState(false);
  if (!p) return <RecordState state={state} message={message} noun="Promotion" back="/dashboard/promotions" />;
  const r = p.rule || {}; const conf = r.ruleConfig || {};
  const toggle = async () => { setBusy(true); try { await apiClient.request(`/api/promotions/${id}/toggle`, { method: 'PUT' }); toast.success(p.is_active ? 'Promotion switched off' : 'Promotion switched on'); reload(); } catch (e: any) { toast.error(e?.message || 'Could not change it'); } finally { setBusy(false); } };
  return (
    <div className="space-y-5">
      <RecordHeader back="/dashboard/promotions" title={p.name} subtitle={p.description} status={<Badge variant="outline">{p.is_active ? 'On' : 'Off'}</Badge>} actions={<Button size="sm" variant="outline" disabled={busy} onClick={toggle}>{p.is_active ? 'Switch off' : 'Switch on'}</Button>} />
      <Panel title="Rule"><Facts rows={[['Type', label(p.type)], ['From', day(p.start_date)], ['Until', day(p.end_date)], ...(Number(p.value) ? [['Value', String(p.value)] as [string, any]] : []), ['Minimum order', p.min_order_value ? aed(p.min_order_value) : 'None'], ['Applies to', label(p.scope)]]} /></Panel>
      {Array.isArray(conf.tiers) && <Panel title="Steps"><Lines head={[conf.basis === 'AMOUNT' ? 'From amount' : 'From quantity', 'Discount']} rows={conf.tiers.map((t: any) => [conf.basis === 'AMOUNT' ? aed(t.min) : t.min, t.discountPercent != null ? `${t.discountPercent}%` : aed(t.discountAmount)])} /></Panel>}
      {!!r.productIds?.length && <Panel title="Products"><ul className="space-y-1 text-sm">{r.productIds.slice(0, 50).map((x: string) => <li key={x}><ProductName id={x} /></li>)}</ul>{r.productIds.length > 50 && <p className="mt-2 text-xs text-muted-foreground">and {r.productIds.length - 50} more</p>}</Panel>}
      <p className="text-xs text-muted-foreground">To change the rule, switch this promotion off and create a new one, so past orders keep the rule they were priced with.</p>
    </div>
  );
}
