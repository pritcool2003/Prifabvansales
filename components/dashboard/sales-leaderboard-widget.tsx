'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AlertCircle, Trophy } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';

type Leader = {
  id: string;
  name: string;
  sales: number;
  target: number | null;
  progress: number | null;
};

export function SalesLeaderboardWidget() {
  const [leaders, setLeaders] = useState<Leader[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { formatAmount } = useCurrency();

  const fetchLeaders = async () => {
    try {
      setError(null);
      const data = await apiClient.request('/api/dashboard/top-performers');
      setLeaders(Array.isArray(data) ? data : []);
    } catch {
      setError('Top performers could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLeaders();
    const interval = window.setInterval(fetchLeaders, 60000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <Card className="h-full border-0 bg-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <Trophy className="h-4 w-4 text-amber-400" />
          Top Performers
        </CardTitle>
        <CardDescription>Current month sales against active targets.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loading ? (
          [0, 1, 2].map((item) => (
            <div key={item} className="space-y-2">
              <div className="h-7 animate-pulse rounded-md bg-muted/60" />
              <div className="h-2 animate-pulse rounded-full bg-muted/60" />
            </div>
          ))
        ) : error ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <AlertCircle className="h-4 w-4" />
            {error}
          </div>
        ) : leaders.length === 0 ? (
          <div className="py-6 text-sm text-muted-foreground">
            No salesman sales found for this month.
          </div>
        ) : (
          leaders.map((leader, index) => {
            const progress = Math.min(leader.progress || 0, 100);

            return (
            <div key={leader.id} className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold">
                    {index + 1}
                  </div>
                  <span className="truncate text-sm font-medium">{leader.name}</span>
                </div>
                <span className="text-sm font-semibold tabular-nums">{formatAmount(leader.sales)}</span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
              </div>
              <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
                <span>{leader.target ? `${(leader.progress || 0).toFixed(0)}% of target` : 'No target set'}</span>
                {leader.target ? <span>Goal: {formatAmount(leader.target)}</span> : null}
              </div>
            </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
