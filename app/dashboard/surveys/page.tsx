'use client';

/**
 * Surveys and audits (competitor coverage, 2026-12-24): build survey templates, switch them on/off, and read results.
 * Salesmen fill surveys in during outlet visits on the phone, also offline.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, Plus, Trash2, BarChart3, ClipboardList } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const KINDS = ['TEXT', 'NUMBER', 'YES_NO', 'SINGLE_CHOICE', 'MULTI_CHOICE', 'RATING', 'PHOTO'] as const;
type Draft = { kind: string; prompt: string; options: string; required: boolean; minValue: string; maxValue: string };
const emptyQuestion = (): Draft => ({ kind: 'YES_NO', prompt: '', options: '', required: false, minValue: '', maxValue: '' });

export default function SurveysPage() {
  const [surveys, setSurveys] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [customerGroup, setCustomerGroup] = useState('');
  const [questions, setQuestions] = useState<Draft[]>([emptyQuestion()]);
  const [results, setResults] = useState<any>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setSurveys(await apiClient.request('/api/surveys')); } catch (e) { toast.error(describeApiError(e, 'Request failed')); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      await apiClient.request('/api/surveys', {
        method: 'POST',
        body: JSON.stringify({
          title, description, customerGroup: customerGroup || null,
          questions: questions.map((q) => ({
            kind: q.kind, prompt: q.prompt, required: q.required,
            options: q.options.split(',').map((o) => o.trim()).filter(Boolean),
            minValue: q.minValue === '' ? null : Number(q.minValue), maxValue: q.maxValue === '' ? null : Number(q.maxValue),
          })),
        }),
      });
      toast.success('Survey created');
      setCreating(false); setTitle(''); setDescription(''); setCustomerGroup(''); setQuestions([emptyQuestion()]);
      load();
    } catch (e) { toast.error(describeApiError(e, 'Request failed')); } finally { setSaving(false); }
  };

  const toggle = async (s: any) => {
    try { await apiClient.request(`/api/surveys/${s.id}`, { method: 'PUT', body: JSON.stringify({ isActive: !s.isActive }) }); load(); }
    catch (e) { toast.error(describeApiError(e, 'Request failed')); }
  };
  const openResults = async (s: any) => {
    try { setResults(await apiClient.request(`/api/surveys/${s.id}/results`)); } catch (e) { toast.error(describeApiError(e, 'Request failed')); }
  };
  const setQ = (i: number, patch: Partial<Draft>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Surveys &amp; Audits</h1>
          <p className="text-sm text-muted-foreground">Templates salesmen fill in during outlet visits (works offline). Questions are frozen once responses exist.</p>
        </div>
        <Button onClick={() => setCreating((c) => !c)}><Plus className="mr-2 h-4 w-4" />New survey</Button>
      </div>

      {creating && (
        <Card>
          <CardHeader><CardTitle>New survey</CardTitle><CardDescription>Choice options are comma-separated. Leave customer group empty for every customer.</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 md:grid-cols-3">
              <Input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
              <Input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
              <Input placeholder="Customer group (optional)" value={customerGroup} onChange={(e) => setCustomerGroup(e.target.value)} />
            </div>
            {questions.map((q, i) => (
              <div key={i} className="grid items-center gap-2 rounded-md border p-3 md:grid-cols-12">
                <span className="text-sm font-semibold md:col-span-1">Q{i + 1}</span>
                <select className="h-9 rounded-md border px-2 text-sm md:col-span-2" value={q.kind} onChange={(e) => setQ(i, { kind: e.target.value })}>
                  {KINDS.map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}
                </select>
                <Input className="md:col-span-4" placeholder="Question" value={q.prompt} onChange={(e) => setQ(i, { prompt: e.target.value })} />
                {(q.kind === 'SINGLE_CHOICE' || q.kind === 'MULTI_CHOICE') && <Input className="md:col-span-3" placeholder="Options, comma separated" value={q.options} onChange={(e) => setQ(i, { options: e.target.value })} />}
                {q.kind === 'NUMBER' && (<>
                  <Input className="md:col-span-1" placeholder="Min" value={q.minValue} onChange={(e) => setQ(i, { minValue: e.target.value })} />
                  <Input className="md:col-span-2" placeholder="Max" value={q.maxValue} onChange={(e) => setQ(i, { maxValue: e.target.value })} />
                </>)}
                {!['SINGLE_CHOICE', 'MULTI_CHOICE', 'NUMBER'].includes(q.kind) && <span className="md:col-span-3" />}
                <label className="flex items-center gap-1 text-sm md:col-span-1"><input type="checkbox" checked={q.required} onChange={(e) => setQ(i, { required: e.target.checked })} />Required</label>
                <Button variant="ghost" size="sm" className="md:col-span-1" onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))} disabled={questions.length === 1}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setQuestions((qs) => [...qs, emptyQuestion()])}><Plus className="mr-2 h-4 w-4" />Add question</Button>
              <Button onClick={save} disabled={saving || !title.trim()}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save survey</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><ClipboardList className="h-5 w-5" />Surveys</CardTitle></CardHeader>
        <CardContent>
          {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : (
            <Table>
              <TableHeader><TableRow><TableHead>Title</TableHead><TableHead>Questions</TableHead><TableHead>Customer group</TableHead><TableHead>Responses</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {surveys.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">{s.title}</TableCell>
                    <TableCell>{s.questions?.length ?? 0}</TableCell>
                    <TableCell>{s.customerGroup || 'All customers'}</TableCell>
                    <TableCell>{s._count?.responses ?? 0}</TableCell>
                    <TableCell><Badge variant={s.isActive ? 'default' : 'secondary'}>{s.isActive ? 'Active' : 'Inactive'}</Badge></TableCell>
                    <TableCell className="space-x-2 text-right">
                      <Button size="sm" variant="outline" onClick={() => openResults(s)}><BarChart3 className="mr-1 h-4 w-4" />Results</Button>
                      <Button size="sm" variant="ghost" onClick={() => toggle(s)}>{s.isActive ? 'Deactivate' : 'Activate'}</Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!surveys.length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No surveys yet</TableCell></TableRow>}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {results && (
        <Card>
          <CardHeader><CardTitle>{results.survey.title}: {results.totalResponses} responses</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {results.questions.map((q: any) => (
              <div key={q.questionId} className="rounded-md border p-3 text-sm">
                <div className="font-medium">{q.prompt} <span className="text-muted-foreground">({q.answered} answered)</span></div>
                {q.average !== undefined && <div>Average {q.average ?? '-'} · min {q.min ?? '-'} · max {q.max ?? '-'}</div>}
                {q.yes !== undefined && <div>Yes {q.yes} · No {q.no}</div>}
                {q.counts && <div>{Object.entries(q.counts).map(([o, c]) => `${o}: ${c}`).join(' · ')}</div>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
