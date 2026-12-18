'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Plus, Search, ShoppingBag, Loader2 } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';
import { describeApiError } from '@/lib/workflow-permissions';

interface PurchaseOrder {
  id: string;
  po_number: string;
  supplier_name: string | null;
  order_date: string;
  expected_delivery_date: string | null;
  total_amount: number;
  status: string;
  items_count: number;
  grn_count: number;
  notes?: string | null;
}

const STATUS_TONE: Record<string, string> = {
  PENDING: 'bg-amber-100 text-amber-800',
  APPROVED: 'bg-blue-100 text-blue-800',
  RECEIVED: 'bg-green-100 text-green-800',
  CANCELLED: 'bg-zinc-200 text-zinc-800',
};

// Takeover: this page used to render hard-coded demo purchase orders (with dead view/edit links). It now lists the real
// purchase orders from GET /api/purchase-orders. Receiving goods is done through GRNs (Warehouse).
export default function PurchaseOrdersPage() {
  const router = useRouter();
  const { formatAmount } = useCurrency();
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    apiClient.request('/api/purchase-orders?limit=500')
      .then((rows: any) => setOrders(Array.isArray(rows) ? rows : []))
      .catch((e: any) => setError(describeApiError(e, 'Failed to load purchase orders')))
      .finally(() => setLoading(false));
  }, []);

  const q = searchTerm.trim().toLowerCase();
  const filtered = orders.filter((o) => !q || o.po_number.toLowerCase().includes(q) || (o.supplier_name || '').toLowerCase().includes(q));

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Purchase Orders</h1>
          <p className="text-muted-foreground mt-1">Orders placed with suppliers. Goods are received against them with a GRN.</p>
        </div>
        <Button onClick={() => router.push('/dashboard/purchase-orders/add')}>
          <Plus className="h-4 w-4 mr-2" />
          New Purchase Order
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2"><ShoppingBag className="h-5 w-5" /> {filtered.length} purchase orders</CardTitle>
              <CardDescription>Most recent first</CardDescription>
            </div>
            <div className="relative w-72">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search PO number or supplier" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} aria-label="Search purchase orders" />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : error ? (
            <p className="text-destructive">{error}</p>
          ) : filtered.length === 0 ? (
            <p className="text-muted-foreground py-8 text-center">{orders.length ? 'No purchase orders match your search.' : 'No purchase orders yet.'}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>PO Number</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Expected</TableHead>
                  <TableHead className="text-right">Items</TableHead>
                  <TableHead className="text-right">GRNs</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell className="font-medium">{o.po_number}</TableCell>
                    <TableCell>{o.supplier_name || '—'}</TableCell>
                    <TableCell>{o.order_date}</TableCell>
                    <TableCell>{o.expected_delivery_date || '—'}</TableCell>
                    <TableCell className="text-right">{o.items_count}</TableCell>
                    <TableCell className="text-right">{o.grn_count}</TableCell>
                    <TableCell className="text-right">{formatAmount(o.total_amount)}</TableCell>
                    <TableCell><Badge className={STATUS_TONE[o.status] || ''} variant="outline">{o.status}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
