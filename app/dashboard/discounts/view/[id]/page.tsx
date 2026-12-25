'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { toast } from '@/lib/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Facts, Panel, RecordHeader, RecordState, aed, label, useRecord } from '@/components/record-view';
import { apiClient } from '@/lib/api';

export default function DiscountPage() {
  const { id } = useParams<{ id: string }>();
  const { data: d, state, message, reload } = useRecord(`/api/discounts/${id}`);
  const [busy, setBusy] = useState(false);
  if (!d) return <RecordState state={state} message={message} noun="Discount" back="/dashboard/discounts" />;
  const toggle = async () => { setBusy(true); try { await apiClient.request(`/api/discounts/${id}/toggle`, { method: 'PUT' }); toast.success(d.is_active ? 'Discount switched off' : 'Discount switched on'); reload(); } catch (e: any) { toast.error(e?.message || 'Could not change it'); } finally { setBusy(false); } };
  return (
    <div className="space-y-5">
      <RecordHeader back="/dashboard/discounts" title={d.name} subtitle={d.description} status={<Badge variant="outline">{d.is_active ? 'On' : 'Off'}</Badge>} actions={<Button size="sm" variant="outline" disabled={busy} onClick={toggle}>{d.is_active ? 'Switch off' : 'Switch on'}</Button>} />
      <Panel title="Discount"><Facts rows={[['Type', label(d.type)], ['Value', /PERCENT/i.test(d.type) ? `${d.value}%` : aed(d.value)], ['Applies to', label(d.applicable_level)], ['Minimum value', d.min_value ? aed(d.min_value) : 'None']]} /></Panel>
    </div>
  );
}
