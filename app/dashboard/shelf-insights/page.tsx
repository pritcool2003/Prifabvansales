'use client';

/** Shelf insights (competitor coverage, 2026-12-24): share of shelf by customer and near-expiry stock found in shelf audits. */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PieChart, CalendarClock, Loader2 } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

export default function ShelfInsightsPage() {
  const [sos, setSos] = useState<any>(null);
  const [expiry, setExpiry] = useState<any[]>([]);
  const [days, setDays] = useState('30');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, b] = await Promise.all([apiClient.request('/api/merchandising/share-of-shelf'), apiClient.request(`/api/merchandising/expiry-risk?days=${encodeURIComponent(days)}`)]);
      setSos(a); setExpiry(b);
    } catch (e) { toast.error(describeApiError(e, 'Failed to load shelf insights')); } finally { setLoading(false); }
  }, [days]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-6 p-6">
      <div><h1 className="text-2xl font-bold">Shelf Insights</h1><p className="text-sm text-muted-foreground">From shelf audits captured on the phone: own facings against competitor facings, and stock close to expiry.</p></div>
      {loading && <Loader2 className="h-5 w-5 animate-spin" />}
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><PieChart className="h-5 w-5" />Share of shelf {sos?.overall != null ? `· overall ${sos.overall}%` : ''}</CardTitle><CardDescription>Lowest share first.</CardDescription></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead>Audits</TableHead><TableHead>Own facings</TableHead><TableHead>Competitor facings</TableHead><TableHead>Share</TableHead><TableHead>Last audit</TableHead></TableRow></TableHeader>
            <TableBody>
              {(sos?.rows || []).map((r: any) => (
                <TableRow key={r.customerId}><TableCell>{r.customerName}</TableCell><TableCell>{r.visits}</TableCell><TableCell>{r.ownFacings}</TableCell><TableCell>{r.competitorFacings}</TableCell>
                  <TableCell className={r.shareOfShelf != null && r.shareOfShelf < 30 ? 'font-semibold text-red-600' : ''}>{r.shareOfShelf != null ? `${r.shareOfShelf}%` : '-'}</TableCell><TableCell>{new Date(r.lastVisit).toLocaleDateString()}</TableCell></TableRow>
              ))}
              {!loading && !(sos?.rows || []).length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No audits with competitor facings yet</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2"><CalendarClock className="h-5 w-5" />Expiry risk</CardTitle>
          <div className="flex items-center gap-2 text-sm">Expiring within <Input className="w-20" value={days} onChange={(e) => setDays(e.target.value)} /> days <Button size="sm" variant="outline" onClick={load}>Apply</Button></div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Product</TableHead><TableHead>Customer</TableHead><TableHead>Stock</TableHead><TableHead>Near expiry</TableHead><TableHead>Expiry date</TableHead><TableHead>Audited</TableHead><TableHead>By</TableHead></TableRow></TableHeader>
            <TableBody>
              {expiry.map((r) => (
                <TableRow key={r.id}><TableCell>{r.product?.name}</TableCell><TableCell>{r.customer?.name}</TableCell><TableCell>{r.stockCount}</TableCell><TableCell>{r.nearExpiryQty ?? '-'}</TableCell>
                  <TableCell>{r.expiryDate ? new Date(r.expiryDate).toLocaleDateString() : '-'}</TableCell><TableCell>{new Date(r.visitDate).toLocaleDateString()}</TableCell><TableCell>{r.salesman}</TableCell></TableRow>
              ))}
              {!loading && !expiry.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Nothing close to expiry</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
