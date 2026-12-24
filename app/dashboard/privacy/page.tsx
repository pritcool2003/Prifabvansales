'use client';

/**
 * Privacy & data (UAE PDPL, 2026-12-24) for administrators: compliance warnings, where data is hosted, retention, privacy
 * notices, people's data requests (export / correct / remove), and the breach register. Product controls, not legal advice.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const req = (path: string, method = 'GET', body?: unknown) => apiClient.request(path, method === 'GET' ? {} : { method, body: JSON.stringify(body ?? {}) });
const day = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai' }) : '-');
const sel = 'block w-full rounded border bg-background px-3 py-2 text-sm';
const RET_FIELDS: [string, string][] = [['locationLogDays', 'GPS trail'], ['messageDays', 'Messages'], ['notificationLogDays', 'SMS / email log'], ['aiLogDays', 'AI call log'], ['fieldAlertDays', 'Field alerts'], ['visitSkipDays', 'Skipped-visit reasons']];
const LOC_FIELDS: [string, string][] = [['hostingCountry', 'Server and database'], ['backupCountry', 'Backups'], ['fileStorageCountry', 'Photos and files'], ['emailSmsProviderCountry', 'Email / SMS / WhatsApp provider']];

export default function PrivacyPage() {
  const [ov, setOv] = useState<any>(null);
  const [loc, setLoc] = useState<any>({});
  const [ret, setRet] = useState<any>({});
  const [notices, setNotices] = useState<any>(null);
  const [requests, setRequests] = useState<any[]>([]);
  const [breaches, setBreaches] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [newReq, setNewReq] = useState({ kind: 'ACCESS', subjectType: 'CUSTOMER', subjectId: '', requesterName: '', notes: '' });
  const [newBreach, setNewBreach] = useState({ title: '', description: '', detectedAt: '', affectedCount: '', riskLevel: 'UNKNOWN', dataCategories: '' });
  const [retResult, setRetResult] = useState<any>(null);
  const [editAud, setEditAud] = useState('SALESMAN');

  const load = useCallback(async () => {
    try {
      const [o, l, r, n, q, b] = await Promise.all([req('/api/privacy/overview'), req('/api/privacy/data-location'), req('/api/privacy/retention'), req('/api/privacy/notices'), req('/api/privacy/requests'), req('/api/privacy/breaches')]);
      setOv(o); setLoc(l); setRet(r); setNotices(n); setRequests(q); setBreaches(b);
    } catch (e) { toast.error(describeApiError(e, 'Could not load privacy settings')); }
  }, []);
  useEffect(() => {
    load();
    apiClient.request('/api/customers?limit=1000').then((c: any) => setCustomers(Array.isArray(c) ? c : c?.customers || c?.data || [])).catch(() => undefined);
    apiClient.request('/api/messages/contacts').then((u: any) => setUsers(u || [])).catch(() => undefined);
  }, [load]);
  const save = async (path: string, body: unknown, ok: string) => { try { await req(path, 'PUT', body); toast.success(ok); load(); } catch (e) { toast.error(describeApiError(e, 'Not saved')); } };
  const download = (name: string, data: unknown) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })); a.download = name; a.click(); URL.revokeObjectURL(a.href); };

  const createRequest = async () => {
    try { await req('/api/privacy/requests', 'POST', newReq); toast.success('Request recorded'); setNewReq({ ...newReq, subjectId: '', requesterName: '', notes: '' }); load(); } catch (e) { toast.error(describeApiError(e, 'Not recorded')); }
  };
  const complete = async (r: any, reject = false) => {
    let notes: string | null = null;
    if (!reject && ['CORRECTION', 'OBJECTION'].includes(r.kind)) { notes = window.prompt('What was corrected or stopped?'); if (!notes) return; }
    if (!reject && r.kind === 'DELETION' && !window.confirm('Remove this person\'s personal details? Tax records (invoices, credit notes, e-invoices) are kept as the law requires. This cannot be undone.')) return;
    try {
      const out: any = await req(`/api/privacy/requests/${r.id}/complete`, 'POST', reject ? { reject: true, reason: window.prompt('Reason for rejecting') || '' } : { notes });
      if (out.export) download(`data-export-${r.subjectType.toLowerCase()}-${r.subjectId}.json`, out.export);
      toast.success(reject ? 'Request rejected' : 'Request completed'); load();
    } catch (e) { toast.error(describeApiError(e, 'Could not complete')); }
  };
  const addBreach = async () => {
    try {
      await req('/api/privacy/breaches', 'POST', { ...newBreach, detectedAt: newBreach.detectedAt ? new Date(newBreach.detectedAt).toISOString() : '', affectedCount: newBreach.affectedCount === '' ? null : Number(newBreach.affectedCount), dataCategories: newBreach.dataCategories.split(',').map((x) => x.trim()).filter(Boolean) });
      toast.success('Incident recorded'); setNewBreach({ title: '', description: '', detectedAt: '', affectedCount: '', riskLevel: 'UNKNOWN', dataCategories: '' }); load();
    } catch (e) { toast.error(describeApiError(e, 'Not recorded')); }
  };
  const breachUpdate = (id: string, body: unknown) => req(`/api/privacy/breaches/${id}`, 'PUT', body).then(() => load()).catch((e) => toast.error(describeApiError(e, 'Not saved')));

  if (!ov) return <div className="p-6">Loading…</div>;
  const subjects = newReq.subjectType === 'CUSTOMER' ? customers.map((c) => ({ id: c.id, label: `${c.name} (${c.customerCode || ''})` })) : newReq.subjectType === 'USER' ? users.map((u) => ({ id: u.id, label: `${u.name} (${u.role})` })) : null;
  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground flex items-center gap-2"><ShieldCheck className="h-7 w-7" />Privacy &amp; Data (UAE)</h1>
        <p className="text-muted-foreground mt-1">Controls for the UAE Personal Data Protection Law (Federal Decree-Law 45 of 2021). Have a lawyer confirm your settings before go-live.</p>
      </div>

      <Card>
        <CardHeader><CardTitle>Status</CardTitle><CardDescription>Notice version {ov.notices.version} · {ov.openRequests} open request(s) · {ov.openBreaches} open incident(s)</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {ov.warnings.length ? ov.warnings.map((w: string) => <p key={w} className="flex items-start gap-2 text-sm text-amber-500"><AlertTriangle className="h-4 w-4 mt-0.5" />{w}</p>) : <p className="text-sm text-green-500">No warnings.</p>}
          <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
            {Object.entries(ov.inventory).map(([k, v]) => <div key={k}><div className="text-muted-foreground">{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</div><div className="font-semibold">{v === null ? '-' : String(v)}</div></div>)}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Where data is stored</CardTitle><CardDescription>2-letter country codes (AE = UAE). Storage outside the UAE needs a legal basis under PDPL Articles 22 and 23.</CardDescription></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {LOC_FIELDS.map(([k, label]) => <div key={k} className="space-y-1"><label htmlFor={`loc-${k}`} className="text-sm">{label}</label><Input id={`loc-${k}`} maxLength={2} value={loc[k] || ''} onChange={(e) => setLoc({ ...loc, [k]: e.target.value.toUpperCase() })} placeholder="AE" /></div>)}
          <div className="space-y-1"><label htmlFor="loc-prov" className="text-sm">Hosting provider</label><Input id="loc-prov" value={loc.hostingProvider || ''} onChange={(e) => setLoc({ ...loc, hostingProvider: e.target.value })} /></div>
          <div className="space-y-1 md:col-span-2"><label htmlFor="loc-basis" className="text-sm">Legal basis for any storage outside the UAE</label><Textarea id="loc-basis" rows={2} value={loc.transferBasis || ''} onChange={(e) => setLoc({ ...loc, transferBasis: e.target.value })} /></div>
          <div><Button onClick={() => save('/api/privacy/data-location', loc, 'Data locations saved')}>Save locations</Button></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Retention</CardTitle><CardDescription>Days to keep personal data that is not a tax record (30 to 3650; empty = keep). Invoices, credit notes and e-invoices are always kept at least 5 years and are never deleted here.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            {RET_FIELDS.map(([k, label]) => <div key={k} className="space-y-1"><label htmlFor={`ret-${k}`} className="text-sm">{label}</label><Input id={`ret-${k}`} type="number" min="30" max="3650" value={ret[k] ?? ''} onChange={(e) => setRet({ ...ret, [k]: e.target.value === '' ? null : Number(e.target.value) })} /></div>)}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ret.enabled !== false} onChange={(e) => setRet({ ...ret, enabled: e.target.checked })} />Delete automatically every 6 hours</label>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => save('/api/privacy/retention', ret, 'Retention saved')}>Save retention</Button>
            <Button variant="outline" onClick={() => req('/api/privacy/retention/run', 'POST', { dryRun: true }).then(setRetResult).catch((e) => toast.error(describeApiError(e, 'Failed')))}>Preview what would be deleted</Button>
            <Button variant="outline" onClick={() => { if (window.confirm('Delete now everything past its retention period? This cannot be undone.')) req('/api/privacy/retention/run', 'POST', { dryRun: false }).then((r) => { setRetResult(r); toast.success('Retention run done'); }).catch((e) => toast.error(describeApiError(e, 'Failed'))); }}>Run now</Button>
          </div>
          {retResult && <ul className="text-sm">{RET_FIELDS.map(([k, label]) => <li key={k}>{label}: {retResult[k]?.deleted ?? retResult[k]?.kept} {retResult[k]?.dryRun ? '(would be deleted)' : retResult[k]?.deleted !== undefined ? 'deleted' : ''}</li>)}</ul>}
        </CardContent>
      </Card>

      {notices && (
        <Card>
          <CardHeader><CardTitle>Privacy notices</CardTitle><CardDescription>Shown at sign-in on the web, the phone and the customer portal. Saving a change raises the version, and everyone accepts the new text at next sign-in. {'{company}'} and {'{contact}'} are filled in automatically.</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1"><label htmlFor="n-mail" className="text-sm">Privacy contact email</label><Input id="n-mail" value={notices.contactEmail || ''} onChange={(e) => setNotices({ ...notices, contactEmail: e.target.value })} /></div>
            <div className="space-y-1"><label htmlFor="n-aud" className="text-sm">Notice for</label>
              <select id="n-aud" className={sel} value={editAud} onChange={(e) => setEditAud(e.target.value)}><option value="SALESMAN">Salesmen (phone)</option><option value="STAFF">Office staff (web)</option><option value="PORTAL">Customer portal</option></select>
            </div>
            <div className="space-y-1"><label htmlFor="n-en" className="text-sm">English</label><Textarea id="n-en" rows={6} value={notices.texts?.[editAud]?.en || ''} onChange={(e) => setNotices({ ...notices, texts: { ...notices.texts, [editAud]: { ...notices.texts[editAud], en: e.target.value } } })} /></div>
            <div className="space-y-1"><label htmlFor="n-ar" className="text-sm">Arabic</label><Textarea id="n-ar" dir="rtl" rows={6} value={notices.texts?.[editAud]?.ar || ''} onChange={(e) => setNotices({ ...notices, texts: { ...notices.texts, [editAud]: { ...notices.texts[editAud], ar: e.target.value } } })} /></div>
            <Button onClick={() => req('/api/privacy/notices', 'PUT', { contactEmail: notices.contactEmail || null, texts: notices.texts }).then(() => { toast.success('Notices saved; version raised'); load(); }).catch((e) => toast.error(describeApiError(e, 'Not saved')))}>Save notices (new version {notices.version + 1})</Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>People&apos;s data requests</CardTitle><CardDescription>Record a request when a person asks to see, correct or delete their data, or objects to its use. Target: answer within 30 days.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
            <select aria-label="Request type" className={sel} value={newReq.kind} onChange={(e) => setNewReq({ ...newReq, kind: e.target.value })}><option value="ACCESS">See / export data</option><option value="CORRECTION">Correct data</option><option value="DELETION">Delete data</option><option value="OBJECTION">Object to use</option></select>
            <select aria-label="Person type" className={sel} value={newReq.subjectType} onChange={(e) => setNewReq({ ...newReq, subjectType: e.target.value, subjectId: '' })}><option value="CUSTOMER">Customer</option><option value="CUSTOMER_CONTACT">Customer contact</option><option value="USER">Staff user</option><option value="PORTAL_USER">Portal user</option></select>
            {subjects ? (
              <select aria-label="Person" className={sel} value={newReq.subjectId} onChange={(e) => setNewReq({ ...newReq, subjectId: e.target.value })}><option value="">Choose…</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
            ) : <Input aria-label="Record ID" placeholder="Record ID" value={newReq.subjectId} onChange={(e) => setNewReq({ ...newReq, subjectId: e.target.value })} />}
            <Input aria-label="Requested by" placeholder="Requested by" value={newReq.requesterName} onChange={(e) => setNewReq({ ...newReq, requesterName: e.target.value })} />
            <Button onClick={createRequest} disabled={!newReq.subjectId}>Record request</Button>
          </div>
          <Table>
            <TableHeader><TableRow><TableHead>Received</TableHead><TableHead>Type</TableHead><TableHead>Person</TableHead><TableHead>Due</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {requests.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{day(r.receivedAt)}</TableCell><TableCell>{r.kind}</TableCell><TableCell>{r.subjectType} · {r.requesterName || r.subjectId.slice(0, 8)}</TableCell>
                  <TableCell className={r.status === 'OPEN' && r.dueAt && new Date(r.dueAt) < new Date() ? 'text-red-500' : ''}>{day(r.dueAt)}</TableCell><TableCell>{r.status}</TableCell>
                  <TableCell>{r.status === 'OPEN' && <div className="flex gap-2"><Button size="sm" onClick={() => complete(r)}>{r.kind === 'ACCESS' ? 'Export' : r.kind === 'DELETION' ? 'Remove data' : 'Complete'}</Button><Button size="sm" variant="outline" onClick={() => complete(r, true)}>Reject</Button></div>}</TableCell>
                </TableRow>
              ))}
              {!requests.length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No requests</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Breach register</CardTitle><CardDescription>Record every personal data breach. The PDPL requires notifying the UAE Data Office and the people affected; ADGM requires notice within 72 hours.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Input aria-label="Incident title" placeholder="Title" value={newBreach.title} onChange={(e) => setNewBreach({ ...newBreach, title: e.target.value })} />
            <Input aria-label="Detected at" type="datetime-local" value={newBreach.detectedAt} onChange={(e) => setNewBreach({ ...newBreach, detectedAt: e.target.value })} />
            <select aria-label="Risk" className={sel} value={newBreach.riskLevel} onChange={(e) => setNewBreach({ ...newBreach, riskLevel: e.target.value })}><option>UNKNOWN</option><option>LOW</option><option>MEDIUM</option><option>HIGH</option></select>
            <Input aria-label="Data affected" placeholder="Data affected (comma separated)" value={newBreach.dataCategories} onChange={(e) => setNewBreach({ ...newBreach, dataCategories: e.target.value })} />
            <Input aria-label="People affected" type="number" min="0" placeholder="People affected" value={newBreach.affectedCount} onChange={(e) => setNewBreach({ ...newBreach, affectedCount: e.target.value })} />
            <Button onClick={addBreach} disabled={!newBreach.title || !newBreach.detectedAt || !newBreach.description}>Record incident</Button>
            <Textarea aria-label="What happened" className="md:col-span-3" rows={2} placeholder="What happened" value={newBreach.description} onChange={(e) => setNewBreach({ ...newBreach, description: e.target.value })} />
          </div>
          <Table>
            <TableHeader><TableRow><TableHead>Detected</TableHead><TableHead>Incident</TableHead><TableHead>Risk</TableHead><TableHead>People</TableHead><TableHead>Data Office told</TableHead><TableHead>People told</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {breaches.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>{day(b.detectedAt)}</TableCell><TableCell>{b.title}</TableCell><TableCell>{b.riskLevel}</TableCell><TableCell>{b.affectedCount ?? '-'}</TableCell>
                  <TableCell>{b.officeNotifiedAt ? day(b.officeNotifiedAt) : <Button size="sm" variant="outline" onClick={() => breachUpdate(b.id, { officeNotifiedAt: new Date().toISOString() })}>Mark done</Button>}</TableCell>
                  <TableCell>{b.subjectsNotifiedAt ? day(b.subjectsNotifiedAt) : <Button size="sm" variant="outline" onClick={() => breachUpdate(b.id, { subjectsNotifiedAt: new Date().toISOString() })}>Mark done</Button>}</TableCell>
                  <TableCell>{b.status === 'CLOSED' ? 'CLOSED' : <Button size="sm" variant="outline" onClick={() => breachUpdate(b.id, { status: 'CLOSED' })}>Close</Button>}</TableCell>
                </TableRow>
              ))}
              {!breaches.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">No incidents recorded</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
