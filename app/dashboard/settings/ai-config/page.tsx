'use client';

/**
 * AI configuration (2026-12-24). The provider key is set on the server (AI_API_KEY), never here. Before any AI feature runs, record
 * the UAE PDPL facts: where the provider processes data, the legal basis if outside the UAE, and that the contract excludes
 * training on your data. Each feature is switched on separately.
 */
import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Bot, CheckCircle2, XCircle } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const sel = 'block w-full rounded border bg-background px-3 py-2 text-sm';
const PROVIDER_TEXT: Record<string, string> = { NONE: 'None (AI off)', ANTHROPIC: 'Anthropic Claude API', OPENAI_COMPATIBLE: 'OpenAI-compatible (e.g. Azure OpenAI UAE region, or a model hosted in the UAE)' };

export default function AiConfigPage() {
  const [s, setS] = useState<any>(null);
  const [f, setF] = useState<any>({});
  const [calls, setCalls] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);
  const load = async () => {
    try {
      const r: any = await apiClient.request('/api/settings/ai');
      setS(r);
      setF({ provider: r.provider, model: r.model || '', modelUrl: r.modelUrl || '', dataLocation: r.dataLocation || '', transferBasis: r.transferBasis || '', noTrainingConfirmed: r.noTrainingConfirmed, enabledFeatures: Object.entries(r.features).filter(([, v]: any) => v.enabled).map(([k]) => k) });
      setCalls(await apiClient.request('/api/ai/calls').catch(() => []));
    } catch (e) { toast.error(describeApiError(e, 'Could not load AI settings')); }
  };
  useEffect(() => { load(); }, []);
  const save = async () => {
    setSaving(true);
    try {
      await apiClient.request('/api/settings/ai', { method: 'PUT', body: JSON.stringify({ ...f, model: f.model || null, modelUrl: f.modelUrl || null, dataLocation: f.dataLocation || null, transferBasis: f.transferBasis || null }) });
      toast.success('AI settings saved'); load();
    } catch (e) { toast.error(describeApiError(e, 'Not saved')); } finally { setSaving(false); }
  };
  if (!s) return <div className="p-6">Loading…</div>;
  const toggle = (k: string) => setF({ ...f, enabledFeatures: f.enabledFeatures.includes(k) ? f.enabledFeatures.filter((x: string) => x !== k) : [...f.enabledFeatures, k] });
  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground flex items-center gap-2"><Bot className="h-7 w-7" />AI Configuration</h1>
        <p className="text-muted-foreground mt-1">AI results are always suggestions that a person checks. Every call is logged.</p>
      </div>
      <Card>
        <CardHeader><CardTitle>Provider</CardTitle><CardDescription>API key: {s.hasApiKey ? `set (${s.apiKeySource})` : 'not set - add AI_API_KEY to the server environment'}. The key is never stored in VanSales.</CardDescription></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-1"><label htmlFor="ai-p" className="text-sm">Provider</label><select id="ai-p" className={sel} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })}>{s.providers.map((p: string) => <option key={p} value={p}>{PROVIDER_TEXT[p] || p}</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="ai-m" className="text-sm">Model name</label><Input id="ai-m" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} placeholder="e.g. a vision-capable model" /></div>
          <div className="space-y-1"><label htmlFor="ai-u" className="text-sm">Provider URL {f.provider === 'ANTHROPIC' ? '(optional)' : '(required)'}</label><Input id="ai-u" value={f.modelUrl} onChange={(e) => setF({ ...f, modelUrl: e.target.value })} placeholder="https://…" /></div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>UAE data rules</CardTitle><CardDescription>Required before any AI feature runs (Federal Decree-Law 45 of 2021). Photos and text are sent to the provider; phone numbers, emails, Emirates IDs and IBANs are removed from text first.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1"><label htmlFor="ai-l" className="text-sm">Where the provider processes data</label>
            <select id="ai-l" className={sel} value={f.dataLocation} onChange={(e) => setF({ ...f, dataLocation: e.target.value })}><option value="">Not recorded</option><option value="UAE">In the UAE</option><option value="OUTSIDE_UAE">Outside the UAE</option></select>
          </div>
          {f.dataLocation === 'OUTSIDE_UAE' && <div className="space-y-1"><label htmlFor="ai-b" className="text-sm">Legal basis for processing outside the UAE (PDPL Articles 22 and 23)</label><Textarea id="ai-b" rows={3} value={f.transferBasis} onChange={(e) => setF({ ...f, transferBasis: e.target.value })} placeholder="e.g. destination country approved as adequate by the UAE Data Office; or explicit consent recorded" /></div>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(f.noTrainingConfirmed)} onChange={(e) => setF({ ...f, noTrainingConfirmed: e.target.checked })} />The provider contract says our data is not used to train its models</label>
          {s.confirmedAt && <p className="text-xs text-muted-foreground">Last confirmed {new Date(s.confirmedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Features</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {Object.entries(s.features).map(([k, v]: any) => (
            <div key={k} className="flex items-start gap-3">
              <input type="checkbox" aria-label={v.label} checked={f.enabledFeatures?.includes(k)} onChange={() => toggle(k)} className="mt-1" />
              <div>
                <div className="font-semibold flex items-center gap-2">{v.label} {v.ready ? <CheckCircle2 className="h-4 w-4 text-green-500" aria-label="Ready" /> : <XCircle className="h-4 w-4 text-muted-foreground" aria-label="Not ready" />}</div>
                {!v.ready && <div className="text-xs text-muted-foreground">{v.problems.join(' · ')}</div>}
              </div>
            </div>
          ))}
          <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save AI settings'}</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>AI call log</CardTitle><CardDescription>Latest 500 calls. Images are never stored in the log.</CardDescription></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Feature</TableHead><TableHead>Provider</TableHead><TableHead>Data location</TableHead><TableHead>Status</TableHead><TableHead>Input</TableHead><TableHead>Accepted</TableHead></TableRow></TableHeader>
            <TableBody>
              {calls.map((c) => <TableRow key={c.id}><TableCell>{new Date(c.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}</TableCell><TableCell>{c.feature}</TableCell><TableCell>{c.provider}</TableCell><TableCell>{c.dataLocation || '-'}</TableCell><TableCell>{c.status}{c.error ? ` (${c.error})` : ''}</TableCell><TableCell className="max-w-64 truncate">{c.inputSummary}</TableCell><TableCell>{c.accepted === null ? '-' : c.accepted ? 'Yes' : 'Corrected'}</TableCell></TableRow>)}
              {!calls.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">No AI calls yet</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
