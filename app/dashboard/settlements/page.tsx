'use client';

import { useEffect, useState } from 'react';
import { CheckCircle, RefreshCcw, Search, XCircle } from 'lucide-react';
import { toast } from '@/lib/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiClient } from '@/lib/api';
import { useConfirm } from '@/components/confirm-dialog';

export default function SettlementsPage() {
  const [settlements, setSettlements] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('SUBMITTED');
  const [search, setSearch] = useState('');

  const fetchSettlements = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (status !== 'ALL') params.set('status', status);
      const response = await apiClient.request(`/api/settlements?${params.toString()}`);
      setSettlements(Array.isArray(response) ? response : response.data || []);
    } catch (error: any) {
      toast.error(error?.message || 'Failed to load settlements');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettlements();
  }, [status]);

  const approve = async (id: string) => {
    try {
      await apiClient.request(`/api/settlements/${id}/approve`, { method: 'POST' });
      toast.success('Settlement approved');
      fetchSettlements();
    } catch (error: any) {
      toast.error(error?.message || 'Failed to approve settlement');
    }
  };

  const { ask, dialog } = useConfirm();

  const reject = async (id: string) => {
    const r = await ask({ title: 'Reject settlement', confirmLabel: 'Reject', destructive: true, fields: [{ name: 'reason', label: 'Rejection reason', required: true, minLength: 3 }] });
    if (!r) return;
    const reason = r.values.reason;
    try {
      await apiClient.request(`/api/settlements/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      toast.success('Settlement rejected');
      fetchSettlements();
    } catch (error: any) {
      toast.error(error?.message || 'Failed to reject settlement');
    }
  };

  const filtered = settlements.filter((settlement) => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return [
      settlement.settlementNo,
      settlement.salesman?.name,
      settlement.salesman?.email,
      settlement.status,
    ].some((value) => String(value || '').toLowerCase().includes(query));
  });

  const statusVariant = (value: string) => {
    if (value === 'APPROVED') return 'default';
    if (value === 'REJECTED') return 'destructive';
    if (value === 'SUBMITTED') return 'secondary';
    return 'outline';
  };

  return (
    <div className="p-6 space-y-6">
      {dialog}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Settlements</h1>
          <p className="text-muted-foreground mt-1">Finance review for end-of-day cash and stock variance</p>
        </div>
        <Button variant="outline" onClick={fetchSettlements}>
          <RefreshCcw className="h-4 w-4 mr-2" />
          Refresh
        </Button>
      </div>

      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input className="pl-10" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search settlement or salesman..." />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="SUBMITTED">Submitted</SelectItem>
            <SelectItem value="DRAFT">Draft</SelectItem>
            <SelectItem value="APPROVED">Approved</SelectItem>
            <SelectItem value="REJECTED">Rejected</SelectItem>
            <SelectItem value="ALL">All</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <Card><CardContent className="p-8">Loading...</CardContent></Card>
      ) : filtered.length === 0 ? (
        <Card><CardContent className="p-8 text-muted-foreground">No settlements found</CardContent></Card>
      ) : (
        <div className="grid gap-4">
          {filtered.map((settlement) => (
            <Card key={settlement.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <CardTitle>{settlement.settlementNo}</CardTitle>
                    <p className="text-sm text-muted-foreground mt-1">
                      {settlement.salesman?.name || settlement.salesman?.email || 'Unknown salesman'} | {new Date(settlement.businessDate).toLocaleDateString()}
                    </p>
                  </div>
                  <Badge variant={statusVariant(settlement.status) as any}>{settlement.status}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 md:grid-cols-5">
                  <Metric label="Expected Cash" value={settlement.expectedCash} />
                  <Metric label="Actual Cash" value={settlement.actualCountedCash} />
                  <Metric label="Variance" value={settlement.cashShortageExcess} />
                  <Metric label="Cheque" value={settlement.totalChequeCollections} />
                  <Metric label="Digital" value={settlement.totalDigitalCollections} />
                  <Metric label="Vouchers" value={settlement.totalVoucherCollections} />
                </div>
                {settlement.notes && <p className="text-sm text-muted-foreground whitespace-pre-wrap">{settlement.notes}</p>}
                {settlement.status === 'SUBMITTED' && (
                  <div className="flex justify-end gap-2">
                    <Button variant="destructive" onClick={() => reject(settlement.id)}>
                      <XCircle className="h-4 w-4 mr-2" />
                      Reject
                    </Button>
                    <Button onClick={() => approve(settlement.id)}>
                      <CheckCircle className="h-4 w-4 mr-2" />
                      Approve
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: any }) {
  return (
    <div className="rounded-md border bg-muted/30 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold">AED {Number(value || 0).toFixed(2)}</p>
    </div>
  );
}
