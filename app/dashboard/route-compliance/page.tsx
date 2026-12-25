'use client';

/**
 * Planned vs actual route (essential gap, 2026-12-24; RoutePro shows "the actual journey" next to the plan). One salesman, one UAE
 * day: journey-plan stops in plan order with what happened (visited and in which position, skipped with the reason, missed),
 * visits outside the plan, coverage and sequence adherence, and the GPS trail.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, Navigation } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const uaeToday = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10);
const TONE: Record<string, string> = {
  VISITED: 'bg-green-100 text-green-800', SKIPPED: 'bg-amber-100 text-amber-800', MISSED: 'bg-red-100 text-red-800', PENDING: 'bg-slate-100 text-slate-700',
};
const time = (v: string | null) => (v ? new Date(v).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' }) : '-');

function TrackMap({ stops, track }: { stops: any[]; track: any[] }) {
  const pts = [...track.map((t) => [t.lat, t.lng]), ...stops.filter((s) => s.latitude != null).map((s) => [s.latitude, s.longitude])];
  if (!pts.length) return <p className="text-sm text-muted-foreground">No GPS points or store locations for this day.</p>;
  const lats = pts.map((p) => p[0]); const lngs = pts.map((p) => p[1]);
  const [minLa, maxLa, minLo, maxLo] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const W = 640; const H = 360; const pad = 20;
  const span = Math.max(maxLa - minLa, (maxLo - minLo) * Math.cos((minLa * Math.PI) / 180), 0.002);
  const x = (lo: number) => pad + (((lo - minLo) * Math.cos((minLa * Math.PI) / 180)) / span) * (W - 2 * pad);
  const y = (la: number) => H - pad - ((la - minLa) / span) * (H - 2 * pad);
  const planned = stops.filter((s) => s.latitude != null);
  const color: Record<string, string> = { VISITED: '#16a34a', SKIPPED: '#d97706', MISSED: '#dc2626', PENDING: '#64748b' };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-3xl rounded border bg-muted/30" role="img" aria-label="GPS trail and planned stops">
      {planned.length > 1 && <polyline points={planned.map((s) => `${x(s.longitude)},${y(s.latitude)}`).join(' ')} fill="none" stroke="#94a3b8" strokeDasharray="5 4" strokeWidth="1.5" />}
      {track.length > 1 && <polyline points={track.map((t) => `${x(t.lng)},${y(t.lat)}`).join(' ')} fill="none" stroke="#2563eb" strokeWidth="2.5" />}
      {planned.map((s) => (
        <g key={s.customerId}>
          <circle cx={x(s.longitude)} cy={y(s.latitude)} r="9" fill={color[s.status] || '#64748b'} />
          <text x={x(s.longitude)} y={y(s.latitude) + 4} textAnchor="middle" fontSize="10" fill="#fff" fontWeight="700">{s.plannedPosition}</text>
        </g>
      ))}
    </svg>
  );
}

export default function RouteCompliancePage() {
  const [salesmen, setSalesmen] = useState<any[]>([]);
  const [salesmanId, setSalesmanId] = useState('');
  const [date, setDate] = useState(uaeToday());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiClient.request('/api/messages/contacts').then((c: any[]) => {
      const list = (c || []).filter((x) => x.role === 'SALESMAN');
      setSalesmen(list); if (list[0]) setSalesmanId(list[0].id);
    }).catch(() => setSalesmen([]));
  }, []);
  const load = useCallback(async () => {
    if (!salesmanId || !date) return;
    setLoading(true);
    try { setData(await apiClient.request(`/api/route-compliance?salesmanId=${encodeURIComponent(salesmanId)}&date=${date}`)); }
    catch (e) { setData(null); toast.error(describeApiError(e, 'Could not load the route')); } finally { setLoading(false); }
  }, [salesmanId, date]);
  useEffect(() => { load(); }, [load]);
  const s = data?.summary;
  const tiles = useMemo(() => (s ? [
    ['Planned', s.planned], ['Visited', s.visited], ['Skipped (reason given)', s.skipped], [date < uaeToday() ? 'Missed' : 'Not yet visited', date < uaeToday() ? s.missed : s.pending],
    ['Visits outside the plan', s.unplannedVisits], ['Coverage', s.coveragePercent == null ? '-' : `${s.coveragePercent}%`],
    ['In plan order', s.sequencePercent == null ? '-' : `${s.sequencePercent}%`], ['GPS distance', `${s.distanceKm} km`],
  ] : []), [s, date]);

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground flex items-center gap-2"><Navigation className="h-7 w-7" />Planned vs Actual Route</h1>
        <p className="text-muted-foreground mt-1">The journey plan for one salesman and day, next to what actually happened.</p>
      </div>
      <Card>
        <CardContent className="flex flex-wrap items-end gap-4 pt-6">
          <div className="space-y-1"><label htmlFor="rc-s" className="text-sm">Salesman</label>
            <select id="rc-s" className="block rounded border bg-background px-3 py-2 text-sm" value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)}>
              {salesmen.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          <div className="space-y-1"><label htmlFor="rc-d" className="text-sm">Date (UAE)</label><Input id="rc-d" type="date" value={date} max={uaeToday()} onChange={(e) => setDate(e.target.value)} /></div>
          {loading && <Loader2 className="h-5 w-5 animate-spin" />}
        </CardContent>
      </Card>

      {data && (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {tiles.map(([label, val]) => (
              <Card key={String(label)}><CardContent className="pt-4"><div className="text-sm text-muted-foreground">{label}</div><div className="text-2xl font-bold">{val}</div></CardContent></Card>
            ))}
          </div>
          <Card>
            <CardHeader><CardTitle>Stops in plan order</CardTitle><CardDescription>{data.dayOfWeek} · Actual position is the order of check-ins that day.</CardDescription></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>Plan</TableHead><TableHead>Customer</TableHead><TableHead>Status</TableHead><TableHead>Actual</TableHead><TableHead>Check-in</TableHead><TableHead>Minutes</TableHead><TableHead>In store area</TableHead><TableHead>Reason</TableHead></TableRow></TableHeader>
                <TableBody>
                  {data.stops.map((r: any) => (
                    <TableRow key={r.customerId}>
                      <TableCell>{r.plannedPosition}</TableCell>
                      <TableCell>{r.customerName}<div className="text-xs text-muted-foreground">{r.customerCode} · {r.beatPlanName}</div></TableCell>
                      <TableCell><span className={`rounded px-2 py-0.5 text-xs font-semibold ${TONE[r.status]}`}>{r.status}</span></TableCell>
                      <TableCell>{r.actualPosition ?? '-'}</TableCell>
                      <TableCell>{time(r.checkInTime)}</TableCell>
                      <TableCell>{r.durationMinutes ?? '-'}</TableCell>
                      <TableCell>{r.geofenceVerified == null ? '-' : r.geofenceVerified ? 'Yes' : 'No'}{r.mockedLocation ? ' (fake GPS)' : ''}</TableCell>
                      <TableCell>{r.skipReasonLabel ? `${r.skipReasonLabel}${r.skipNote ? `: ${r.skipNote}` : ''}` : '-'}</TableCell>
                    </TableRow>
                  ))}
                  {!data.stops.length && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No journey plan stops for this day</TableCell></TableRow>}
                </TableBody>
              </Table>
              {data.unplanned.length > 0 && (
                <div className="mt-4">
                  <h3 className="font-semibold">Visits outside the plan</h3>
                  <ul className="text-sm">{data.unplanned.map((v: any) => <li key={v.customerId}>#{v.actualPosition} {v.customerName} ({v.customerCode}) at {time(v.checkInTime)}</li>)}</ul>
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>GPS trail</CardTitle><CardDescription>Blue: where the van went ({s.gpsPoints} points, {time(s.firstGpsAt)}–{time(s.lastGpsAt)}). Dashed: the planned order. Circles: planned stops, coloured by status.</CardDescription></CardHeader>
            <CardContent><TrackMap stops={data.stops} track={data.track} /></CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
