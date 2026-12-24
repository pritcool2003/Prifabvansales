'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Activity, AlertCircle } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';

type ActivityEvent = {
  id: string;
  type: string;
  message: string;
  time: string;
  amount?: number;
};

const eventTone: Record<string, string> = {
  order: 'bg-emerald-400',
  delivery: 'bg-sky-400',
  collection: 'bg-teal-400',
  alert: 'bg-destructive',
  system: 'bg-slate-400',
};

function relativeTime(value: string) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Recently';

  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) return 'Just now';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

export function RealTimeTickerWidget() {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { formatAmount } = useCurrency();

  const fetchActivity = async () => {
    try {
      setError(null);
      const data = await apiClient.request('/api/dashboard/activity');
      setEvents(Array.isArray(data) ? data : []);
    } catch {
      setError('Activity could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchActivity();
    const interval = window.setInterval(fetchActivity, 60000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <Card className="h-full border-0 bg-[#171A1E]">
      <CardHeader className="pb-3 pt-4 px-5">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <Activity className="h-4 w-4 text-teal-400" />
          Recent Activity
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="space-y-3 px-5 py-4">
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-12 animate-pulse rounded-md bg-muted/60" />
            ))}
          </div>
        ) : error ? (
          <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground">
            <AlertCircle className="h-4 w-4" />
            {error}
          </div>
        ) : events.length === 0 ? (
          <div className="px-5 py-8 text-sm text-muted-foreground">
            No recent activity found.
          </div>
        ) : (
          <div className="divide-y">
            {events.map((event) => (
            <div key={event.id} className="flex items-start gap-3 px-5 py-4 transition-colors hover:bg-muted/50">
              <span className={`mt-1.5 h-2 w-2 rounded-full ${eventTone[event.type] ?? eventTone.system}`} />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm font-medium leading-5">{event.message}</p>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">{relativeTime(event.time)}</p>
                  {event.amount ? <span className="text-xs font-semibold text-emerald-400 tabular-nums">{formatAmount(event.amount)}</span> : null}
                </div>
              </div>
            </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
