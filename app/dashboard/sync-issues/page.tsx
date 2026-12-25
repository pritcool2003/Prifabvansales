'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCcw, Search } from 'lucide-react';
import { toast } from '@/lib/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiClient } from '@/lib/api';

export default function SyncIssuesPage() {
  const [issues, setIssues] = useState<any[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('FAILED');
  const [search, setSearch] = useState('');

  const fetchIssues = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (status !== 'ALL') params.set('status', status);
      const response = await apiClient.request(`/api/sync/issues?${params.toString()}`);
      setIssues(response.data || []);
      setSummary(response.summary || {});
    } catch (error: any) {
      toast.error(error?.message || 'Failed to load sync issues');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchIssues();
  }, [status]);

  const resolveIssue = async (id: string) => {
    try {
      await apiClient.request(`/api/sync/issues/${id}/resolve`, {
        method: 'PUT',
        body: JSON.stringify({ notes: 'Resolved from backoffice Sync Issues page' }),
      });
      toast.success('Sync issue marked resolved');
      fetchIssues();
    } catch (error: any) {
      toast.error(error?.message || 'Failed to resolve sync issue');
    }
  };

  const filtered = issues.filter((issue) => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return [
      issue.clientRequestId,
      issue.entityType,
      issue.action,
      issue.errorCode,
      issue.errorMessage,
      issue.user?.name,
      issue.user?.email,
    ].some((value) => String(value || '').toLowerCase().includes(query));
  });

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Sync Issues</h1>
          <p className="text-muted-foreground mt-1">Review failed offline pushes and business conflicts</p>
        </div>
        <Button variant="outline" onClick={fetchIssues}>
          <RefreshCcw className="h-4 w-4 mr-2" />
          Refresh
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Failed</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold">{summary.FAILED || 0}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Resolved</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold">{summary.RESOLVED || 0}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Visible</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold">{filtered.length}</CardContent>
        </Card>
      </div>

      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input className="pl-10" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search request, entity, code, user..." />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="FAILED">Failed</SelectItem>
            <SelectItem value="RESOLVED">Resolved</SelectItem>
            <SelectItem value="ALL">All</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <Card><CardContent className="p-8">Loading...</CardContent></Card>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <CheckCircle2 className="h-12 w-12 text-emerald-500 mb-4" />
            <p className="text-muted-foreground">No sync issues found</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((issue) => (
            <Card key={issue.id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      <span className="font-semibold">{issue.entityType}</span>
                      <Badge variant={issue.status === 'FAILED' ? 'destructive' : 'secondary'}>{issue.status}</Badge>
                      {issue.errorCode && <Badge variant="outline">{issue.errorCode}</Badge>}
                    </div>
                    <p className="text-sm text-muted-foreground">{issue.errorMessage || 'No error message'}</p>
                    <div className="text-xs text-muted-foreground">
                      {issue.clientRequestId} | {issue.action} | {issue.user?.name || issue.user?.email || 'Unknown user'} | {new Date(issue.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  {issue.status === 'FAILED' && (
                    <Button variant="outline" onClick={() => resolveIssue(issue.id)}>
                      Mark Resolved
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
