'use client';

/**
 * Journey (beat) plan form used by the add and edit pages (takeover: both pages used hard-coded demo customers and the
 * edit page never saved). A plan decides which customers a salesman's mobile app may access, so only office roles
 * (ADMIN, ACCOUNTANT) can save it; the server validates salesman, customers and dates.
 */
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowDown, ArrowUp, Loader2, Save, Search, Trash2 } from 'lucide-react';
import { apiClient } from '@/lib/api';

export const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const DAY_ORDER = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
export interface PlanStop { customerId: string; customerName: string; dayOfWeek: string }
export interface PlanValues { name: string; salesmanId: string; startDate: string; endDate: string; stops: PlanStop[] }

export function JourneyPlanForm({ initial, salesmanLocked, saving, submitLabel, onSubmit }: {
  initial: PlanValues; salesmanLocked?: boolean; saving: boolean; submitLabel: string; onSubmit: (v: PlanValues) => void;
}) {
  const [values, setValues] = useState<PlanValues>(initial);
  const [salesmen, setSalesmen] = useState<{ id: string; name: string }[]>([]);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ id: string; name: string; code?: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setValues(initial); }, [initial]);
  useEffect(() => {
    apiClient.getUsers('SALESMAN').then((r: any) => {
      const list = Array.isArray(r) ? r : r?.users || r?.data || [];
      setSalesmen(list.filter((u: any) => !u.role || u.role === 'SALESMAN').map((u: any) => ({ id: u.id, name: u.name || u.email })));
    }).catch(() => setSalesmen([]));
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const rows = await apiClient.request(`/api/customers?search=${encodeURIComponent(q.trim())}&limit=20`);
        if (!cancelled) setResults((Array.isArray(rows) ? rows : rows?.data || []).map((c: any) => ({ id: c.id, name: c.name, code: c.customerCode })));
      } catch { if (!cancelled) setResults([]); } finally { if (!cancelled) setSearching(false); }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  const addStop = (c: { id: string; name: string }) => {
    // the first weekday this customer is not visited yet; a shop can be on several days
    const day = DAY_ORDER.find((d) => !values.stops.some((s) => s.customerId === c.id && s.dayOfWeek === d));
    if (!day) return;
    setValues((v) => ({ ...v, stops: [...v.stops, { customerId: c.id, customerName: c.name, dayOfWeek: day }] }));
    setQ(''); setResults([]);
  };
  const move = (i: number, d: -1 | 1) => setValues((v) => {
    const stops = [...v.stops]; const j = i + d; if (j < 0 || j >= stops.length) return v;
    [stops[i], stops[j]] = [stops[j], stops[i]]; return { ...v, stops };
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!values.name.trim()) return setError('Plan name is required');
    if (!values.salesmanId) return setError('Choose a salesman');
    if (!values.startDate) return setError('Start date is required');
    if (values.endDate && values.endDate < values.startDate) return setError('End date must not be before the start date');
    setError(null);
    onSubmit({ ...values, name: values.name.trim() });
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      <Card className="max-w-4xl">
        <CardHeader>
          <CardTitle>Plan details</CardTitle>
          <CardDescription>The salesman&apos;s mobile app works with the customers listed in their active plans.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="plan-name">Plan name *</Label>
            <Input id="plan-name" value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} required />
          </div>
          <div className="space-y-2">
            <Label>Salesman *</Label>
            <Select value={values.salesmanId} onValueChange={(v) => setValues({ ...values, salesmanId: v })} disabled={salesmanLocked}>
              <SelectTrigger aria-label="Salesman"><SelectValue placeholder={salesmen.length ? 'Select salesman' : 'No salesmen found'} /></SelectTrigger>
              <SelectContent>{salesmen.map((s) => (<SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>))}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="plan-start">Start date *</Label>
            <Input id="plan-start" type="date" value={values.startDate} onChange={(e) => setValues({ ...values, startDate: e.target.value })} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="plan-end">End date (optional)</Label>
            <Input id="plan-end" type="date" min={values.startDate} value={values.endDate} onChange={(e) => setValues({ ...values, endDate: e.target.value })} />
          </div>
        </CardContent>
      </Card>

      <Card className="max-w-4xl">
        <CardHeader>
          <CardTitle>Customer stops ({values.stops.length})</CardTitle>
          <CardDescription>Search customers to add them; order the stops and choose the visit day.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Search customers by name, code or phone (min. 2 characters)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
          </div>
          {searching && <p className="text-xs text-muted-foreground">Searching…</p>}
          {results.length > 0 && (
            <ul className="max-h-48 overflow-auto rounded-md border">
              {results.map((c) => (
                <li key={c.id}>
                  <button type="button" className="w-full px-3 py-2 text-left hover:bg-muted disabled:opacity-50" disabled={DAY_ORDER.every((d) => values.stops.some((s) => s.customerId === c.id && s.dayOfWeek === d))} onClick={() => addStop(c)}>
                    {c.name} <span className="text-xs text-muted-foreground">{c.code}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {values.stops.length === 0 ? (
            <p className="text-sm text-muted-foreground">No stops yet.</p>
          ) : (
            <ol className="space-y-2">
              {values.stops.map((s, i) => (
                <li key={s.customerId} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                  <span className="w-6 text-right text-sm text-muted-foreground">{i + 1}.</span>
                  <span className="flex-1 min-w-[10rem] font-medium">{s.customerName}</span>
                  <Select value={s.dayOfWeek} onValueChange={(d) => setValues((v) => ({ ...v, stops: v.stops.map((x, k) => (k === i ? { ...x, dayOfWeek: d } : x)) }))}>
                    <SelectTrigger className="w-36" aria-label={`Visit day for ${s.customerName}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{DAYS.map((d) => (<SelectItem key={d} value={d}>{d.charAt(0) + d.slice(1).toLowerCase()}</SelectItem>))}</SelectContent>
                  </Select>
                  <Button type="button" variant="ghost" size="sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up"><ArrowUp className="h-4 w-4" /></Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => move(i, 1)} disabled={i === values.stops.length - 1} aria-label="Move down"><ArrowDown className="h-4 w-4" /></Button>
                  <Button type="button" variant="ghost" size="sm" className="text-red-600" onClick={() => setValues((v) => ({ ...v, stops: v.stops.filter((_, k) => k !== i) }))} aria-label={`Remove ${s.customerName}`}><Trash2 className="h-4 w-4" /></Button>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>

      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button type="submit" disabled={saving}>
        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
        {saving ? 'Saving…' : submitLabel}
      </Button>
    </form>
  );
}
