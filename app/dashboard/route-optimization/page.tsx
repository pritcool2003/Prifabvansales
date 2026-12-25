'use client';

/**
 * Route optimisation (2026-12-26): the shops of a real route, their present order and a shorter one. It used to start at an invented depot,
 * with an invented speed, fuel price and "efficiency score". Time and fuel are shown only from figures the user types.
 */
import { useEffect, useMemo, useState } from 'react';
import { Navigation, Route as RouteIcon } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';
import { describeApiError } from '@/lib/workflow-permissions';
import { distanceKm, routeKm, shortestOrder, Stop } from '@/lib/route-optimization';

const MAX_STOPS = 150;

export default function RouteOptimizationPage() {
  const [routes, setRoutes] = useState<any[]>([]);
  const [routeId, setRouteId] = useState('');
  const [stops, setStops] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [speed, setSpeed] = useState(''); const [minutes, setMinutes] = useState(''); const [cost, setCost] = useState('');
  const { formatAmount } = useCurrency();

  useEffect(() => { apiClient.request('/api/routes').then((r) => setRoutes(Array.isArray(r) ? r : [])).catch((e) => setError(describeApiError(e, 'Could not load the routes'))); }, []);

  const choose = async (id: string) => {
    setRouteId(id); setStops(null); setError('');
    try { setStops(await apiClient.request(`/api/routes/${id}/plan`)); } catch (e) { setError(describeApiError(e, 'Could not load the route')); }
  };

  const { located, missing, better, now, then } = useMemo(() => {
    const all = (stops || []).map((s: any) => ({ id: s.customerId, name: s.customer?.name || s.customer_name, address: s.customer?.address || null, latitude: s.customer?.latitude == null ? NaN : Number(s.customer.latitude), longitude: s.customer?.longitude == null ? NaN : Number(s.customer.longitude) })) as Stop[];
    const ok = all.filter((s) => Number.isFinite(s.latitude) && Number.isFinite(s.longitude));
    const next = ok.length <= MAX_STOPS ? shortestOrder(ok) : ok;
    return { located: ok, missing: all.filter((s) => !ok.includes(s)), better: next, now: routeKm(ok), then: routeKm(next) };
  }, [stops]);

  const extras = (km: number) => {
    const out: string[] = []; const v = Number(speed); const m = Number(minutes); const c = Number(cost);
    if (v > 0) { const t = Math.round((km / v) * 60 + (m > 0 ? m * located.length : 0)); out.push(`${Math.floor(t / 60)} h ${t % 60} min`); }
    if (c > 0) out.push(formatAmount(km * c));
    return out.join(' · ');
  };
  const was = new Map(located.map((s, i) => [s.id, i + 1]));

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground">Route Optimization</h1>
        <p className="text-muted-foreground mt-1">Choose a route to see a shorter visiting order. Distances are straight lines between shops; roads are longer.</p>
      </div>
      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-2">
            <Label>Route</Label>
            <Select value={routeId} onValueChange={choose}>
              <SelectTrigger aria-label="Route"><SelectValue placeholder="Choose a route" /></SelectTrigger>
              <SelectContent>{routes.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2"><Label htmlFor="speed">Average speed (km/h, optional)</Label><Input id="speed" type="number" min="1" value={speed} onChange={(e) => setSpeed(e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="minutes">Minutes per visit (optional)</Label><Input id="minutes" type="number" min="0" value={minutes} onChange={(e) => setMinutes(e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="cost">Fuel cost per km (AED, optional)</Label><Input id="cost" type="number" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} /></div>
        </CardContent>
      </Card>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {routeId && !stops && !error && <p className="text-sm text-muted-foreground">Loading...</p>}
      {stops && located.length < 2 && <p className="text-sm text-muted-foreground">This route needs at least two customers with a GPS position. Set the position on the customer page.</p>}
      {stops && located.length > MAX_STOPS && <p className="text-sm text-muted-foreground">This route has more than 150 stops. Split it to get a suggestion.</p>}
      {stops && located.length >= 2 && located.length <= MAX_STOPS && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card><CardHeader><CardDescription>Present order</CardDescription><CardTitle className="tabular-nums">{now.toFixed(1)} km</CardTitle><p className="text-sm text-muted-foreground">{extras(now)}</p></CardHeader></Card>
            <Card><CardHeader><CardDescription>Suggested order</CardDescription><CardTitle className="tabular-nums">{then.toFixed(1)} km</CardTitle><p className="text-sm text-muted-foreground">{extras(then)}</p></CardHeader></Card>
            <Card><CardHeader><CardDescription>Shorter by</CardDescription><CardTitle className="tabular-nums">{(now - then).toFixed(1)} km</CardTitle><p className="text-sm text-muted-foreground">{now - then < 0.05 ? 'The present order is already good.' : ''}</p></CardHeader></Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Navigation className="h-5 w-5" />Suggested order</CardTitle>
              <CardDescription>It starts at the present first shop. To use it, change the order of the stops on the route page.</CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="divide-y divide-border">
                {better.map((s, i) => (
                  <li key={s.id} className="flex items-center gap-4 py-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold tabular-nums">{i + 1}</span>
                    <div className="min-w-0 flex-1"><div className="font-medium">{s.name}</div><div className="truncate text-sm text-muted-foreground">{s.address || 'No address'}</div></div>
                    <div className="text-right text-sm text-muted-foreground tabular-nums"><div>{i ? `${distanceKm(better[i - 1], s).toFixed(1)} km` : 'Start'}</div><div>{`Now stop ${was.get(s.id)}`}</div></div>
                  </li>
                ))}
              </ol>
              <Button asChild variant="outline" className="mt-4"><a href={`/dashboard/routes/${routeId}`}><RouteIcon className="mr-2 h-4 w-4" />Open the route</a></Button>
            </CardContent>
          </Card>
        </>
      )}
      {stops && missing.length > 0 && <p className="text-sm text-muted-foreground">Left out, no GPS position: {missing.map((s) => s.name).join(', ')}</p>}
    </div>
  );
}
