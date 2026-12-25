'use client';

/**
 * Licence & modules (2026-12-24): which modules this installation's signed licence includes, and installing a new key from the
 * vendor. Only administrators can see the licence details and install a key.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { CheckCircle2, XCircle, Shield } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';
import { loadModules } from '@/lib/modules';
import { useAuth } from '@/components/providers/auth-provider';

const STATUS_TEXT: Record<string, string> = {
  VALID: 'Valid', GRACE: 'Expired - grace period', EXPIRED: 'Expired', INVALID: 'Not valid', MISSING: 'No licence installed', NOT_CONFIGURED: 'Licensing not set up in this build',
};
const day = (v: string | null) => (v ? new Date(v).toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai', day: '2-digit', month: 'short', year: 'numeric' }) : '-');

export default function LicencePage() {
  const { user } = useAuth() as any;
  const isAdmin = user?.role === 'ADMIN';
  const [info, setInfo] = useState<any>(null);
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    try { setInfo(await apiClient.request(isAdmin ? '/api/licence' : '/api/modules')); } catch (e) { toast.error(describeApiError(e, 'Could not load the licence')); }
  }, [isAdmin]);
  useEffect(() => { load(); }, [load]);
  const install = async () => {
    setSaving(true);
    try {
      const r = await apiClient.request('/api/licence', { method: 'PUT', body: JSON.stringify({ key: key.trim() }) });
      setInfo(r); setKey(''); await loadModules(true);
      toast.success('Licence installed. Reload the page to update the menu.');
    } catch (e) { toast.error(describeApiError(e, 'The licence key was not accepted')); } finally { setSaving(false); }
  };
  if (!info) return <div className="p-6">Loading…</div>;
  const ok = ['VALID', 'NOT_CONFIGURED'].includes(info.status);
  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground flex items-center gap-2"><Shield className="h-7 w-7" />Licence &amp; Modules</h1>
        <p className="text-muted-foreground mt-1">The modules this installation may use. Modules that are off are hidden and refused by the server; their data is kept.</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Status: <span className={ok ? 'text-green-500' : 'text-amber-500'}>{STATUS_TEXT[info.status] || info.status}</span></CardTitle>
          {info.message && <CardDescription>{info.message}</CardDescription>}
        </CardHeader>
        {info.licence && (
          <CardContent className="grid grid-cols-1 gap-2 text-sm md:grid-cols-4">
            <div><div className="text-muted-foreground">Licensed to</div><div className="font-semibold">{info.licence.company}</div></div>
            <div><div className="text-muted-foreground">Company TRN</div><div className="font-semibold">{info.licence.companyTrn || 'Any'}</div></div>
            <div><div className="text-muted-foreground">Licence ID</div><div className="font-semibold">{info.licence.licenceId || '-'}</div></div>
            <div><div className="text-muted-foreground">Valid until</div><div className="font-semibold">{day(info.licence.expiresAt)}</div></div>
          </CardContent>
        )}
      </Card>
      <Card>
        <CardHeader><CardTitle>Modules</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {(info.catalogue || []).map((m: any) => (
            <div key={m.key} className="flex items-start gap-3">
              {info.modules[m.key] ? <CheckCircle2 className="h-5 w-5 text-green-500 mt-0.5" aria-label="On" /> : <XCircle className="h-5 w-5 text-muted-foreground mt-0.5" aria-label="Off" />}
              <div><div className="font-semibold">{m.core ? 'Van sales · always included' : m.label}</div><div className="text-sm text-muted-foreground">{m.description}</div></div>
            </div>
          ))}
        </CardContent>
      </Card>
      {isAdmin && info.status !== 'NOT_CONFIGURED' && (
        <Card>
          <CardHeader><CardTitle>Install a licence key</CardTitle><CardDescription>Paste the key you received from the VanSales vendor. It replaces the current one.</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <Textarea aria-label="Licence key" rows={4} value={key} onChange={(e) => setKey(e.target.value)} placeholder="VSL1.…" />
            <Button onClick={install} disabled={saving || !key.trim()}>{saving ? 'Checking…' : 'Install licence'}</Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
