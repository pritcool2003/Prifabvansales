'use client';

/**
 * Return authorisation thresholds (essential gap, 2026-12-24; SalesWorx "return authorization thresholds"). Returns that reference
 * an invoice and are within BOTH limits are approved automatically; larger ones wait for a supervisor. Empty = every return waits.
 */
import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';
import { useAuth } from '@/components/providers/auth-provider';

export function ReturnLimits() {
  const { user } = useAuth() as any;
  const canEdit = ['ADMIN', 'ACCOUNTANT'].includes(user?.role);
  const [value, setValue] = useState('');
  const [units, setUnits] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    apiClient.request('/api/return-authorization').then((r: any) => {
      setValue(r.autoApproveMaxValue == null ? '' : String(r.autoApproveMaxValue));
      setUnits(r.autoApproveMaxUnits == null ? '' : String(r.autoApproveMaxUnits));
      setLoaded(true);
    }).catch(() => setLoaded(false));
  }, []);
  if (!loaded) return null;
  const save = async () => {
    setSaving(true);
    try {
      await apiClient.request('/api/return-authorization', { method: 'PUT', body: JSON.stringify({ autoApproveMaxValue: value === '' ? null : Number(value), autoApproveMaxUnits: units === '' ? null : Number(units) }) });
      toast.success('Return limits saved');
    } catch (e) { toast.error(describeApiError(e, 'Could not save the limits')); } finally { setSaving(false); }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Automatic approval limits</CardTitle>
        <CardDescription>Returns against an invoice that are within both limits are approved at once. Anything larger, or without an invoice, waits for a supervisor. Leave both empty to approve every return by hand.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-4">
        <div className="space-y-1"><label htmlFor="rl-v" className="text-sm">Up to value (AED incl. VAT)</label><Input id="rl-v" type="number" min="0" step="0.01" value={value} disabled={!canEdit} onChange={(e) => setValue(e.target.value)} /></div>
        <div className="space-y-1"><label htmlFor="rl-u" className="text-sm">Up to units</label><Input id="rl-u" type="number" min="0" step="1" value={units} disabled={!canEdit} onChange={(e) => setUnits(e.target.value)} /></div>
        {canEdit && <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save limits'}</Button>}
      </CardContent>
    </Card>
  );
}
