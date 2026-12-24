'use client';

import { useEffect, useState } from 'react';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { AlertCircle, Navigation, Truck } from 'lucide-react';
import { apiClient } from '@/lib/api';

type FleetVan = {
  id: string;
  plateNumber: string;
  model?: string | null;
  salesmanName: string;
  status: 'ON_DUTY' | 'OFF_DUTY' | 'OFFLINE' | 'UNASSIGNED' | string;
  latitude?: number | null;
  longitude?: number | null;
  speed?: number | null;
  batteryLevel?: number | null;
  lastSeenAt?: string | null;
};

const statusTone: Record<string, string> = {
  ON_DUTY: 'bg-primary',
  OFF_DUTY: 'bg-amber-500',
  OFFLINE: 'bg-slate-500',
  UNASSIGNED: 'bg-slate-400',
};

export function LiveMapWidget() {
  const [vans, setVans] = useState<FleetVan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchFleet = async () => {
    try {
      setError(null);
      const data = await apiClient.request('/api/dashboard/fleet-status');
      setVans(Array.isArray(data) ? data : []);
    } catch {
      setError('Fleet status could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchFleet();
    const interval = window.setInterval(fetchFleet, 60000);
    return () => window.clearInterval(interval);
  }, []);

  const locatedVans = vans.filter((van) => van.latitude !== null && van.latitude !== undefined && van.longitude !== null && van.longitude !== undefined);
  const latitudes = locatedVans.map((van) => Number(van.latitude));
  const longitudes = locatedVans.map((van) => Number(van.longitude));
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const minLng = Math.min(...longitudes);
  const maxLng = Math.max(...longitudes);

  const markerPosition = (van: FleetVan) => {
    if (!locatedVans.length || van.latitude === null || van.latitude === undefined || van.longitude === null || van.longitude === undefined) {
      return { top: '50%', left: '50%' };
    }

    const latRange = Math.max(maxLat - minLat, 0.01);
    const lngRange = Math.max(maxLng - minLng, 0.01);
    const top = 85 - ((Number(van.latitude) - minLat) / latRange) * 70;
    const left = 15 + ((Number(van.longitude) - minLng) / lngRange) * 70;
    return { top: `${top}%`, left: `${left}%` };
  };

  return (
    <Card className="relative flex-1 min-h-[420px] overflow-hidden border-0 bg-card">
      <CardHeader className="absolute left-0 top-0 z-10 w-full border-b border-border bg-card/95 backdrop-blur py-3.5 px-5">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <Navigation className="h-4 w-4 text-teal-400" />
          Fleet Tracking
          <Badge variant="outline" className="ml-auto gap-2 border-border bg-muted/50 text-xs font-medium tabular-nums">
            <span className={`h-2 w-2 rounded-full ${locatedVans.length ? 'bg-emerald-400' : 'bg-slate-500'}`} />
            {locatedVans.length} located
          </Badge>
        </CardTitle>
      </CardHeader>

      <div className="absolute inset-0 h-full w-full bg-background">
        <div
          className="absolute inset-0 opacity-70"
          style={{ backgroundImage: 'radial-gradient(hsl(var(--border)) 1px, transparent 1px)', backgroundSize: '22px 22px' }}
        />
        <div className="absolute inset-x-0 top-[58%] h-px bg-border" />
        <div className="absolute inset-y-0 left-[46%] w-px bg-border" />

        {loading ? (
          <div className="absolute inset-0 flex items-center justify-center pt-14">
            <div className="h-14 w-14 animate-pulse rounded-full bg-muted" />
          </div>
        ) : error ? (
          <div className="absolute inset-0 flex items-center justify-center pt-14">
            <div className="flex items-center gap-2 rounded-md border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
              <AlertCircle className="h-4 w-4" />
              {error}
            </div>
          </div>
        ) : locatedVans.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center pt-14">
            <div className="max-w-xs rounded-md border border-border bg-card px-4 py-3 text-center text-sm text-muted-foreground">
              No van locations have been received yet.
            </div>
          </div>
        ) : (
          locatedVans.map((van) => (
            <div
              key={van.id}
              className="absolute flex flex-col items-center transition-all duration-700 ease-linear"
              style={markerPosition(van)}
            >
              <div className="group relative">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full border-2 border-card shadow-md ${statusTone[van.status] ?? statusTone.OFFLINE}`}
                >
                  <Truck className="h-4 w-4 text-white" />
                </div>
                {van.status === 'ON_DUTY' && <div className="absolute inset-0 -z-10 rounded-full bg-primary/20" />}

                <div className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
                  <p className="font-semibold">{van.plateNumber} ({van.salesmanName})</p>
                  <p className="text-muted-foreground">
                    {van.status.replace('_', ' ').toLowerCase()}
                    {van.speed !== null && van.speed !== undefined ? ` - ${Number(van.speed).toFixed(0)} km/h` : ''}
                  </p>
                </div>
              </div>
            </div>
          ))
        )}

        <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-25" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d="M0,0 L100,0 L100,100 L0,100 Z" fill="none" />
          <path d="M0,20 Q30,25 50,40 T100,30" stroke="#475569" strokeWidth="0.5" fill="none" />
        </svg>
      </div>
    </Card>
  );
}
