'use client';

import { useState, useEffect, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ShoppingCart, Plus, Search, Pencil, Eye, FileText } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';
import { toast } from 'sonner';

interface Order {
  id: string;
  orderNumber?: string;
  customer_id?: string;
  customer_name?: string;
  salesman_id?: string;
  salesman_name?: string;
  order_date?: string;
  orderDate?: string;
  delivery_date_planned?: string;
  deliveryDatePlanned?: string;
  total_amount?: number | string;
  totalAmount?: number | string;
  status: string;
  payment_status?: string;
  paymentStatus?: string;
  total_discount_amount?: number | string;
  notes?: string;
  customer?: { name?: string };
  customers?: { name?: string };
}

const normalizeOrder = (order: any): Order => {
  const rawStatus = (order?.status || 'pending').toString().toLowerCase();
  const rawPaymentStatus = (order?.payment_status ?? order?.paymentStatus ?? 'unpaid').toString().toLowerCase();
  const customerName = order?.customer_name || order?.customers?.name || order?.customer?.name || 'Unknown customer';
  return {
    ...order,
    order_date: order?.order_date || order?.orderDate || order?.createdAt || '',
    delivery_date_planned: order?.delivery_date_planned || order?.deliveryDatePlanned || undefined,
    total_amount: order?.total_amount ?? order?.totalAmount ?? 0,
    status: rawStatus,
    payment_status: rawPaymentStatus,
    customer_name: customerName,
    customers: order?.customers || { name: customerName },
  };
};

const STATUS_TABS = ['all', 'pending', 'confirmed', 'dispatched', 'delivered', 'cancelled'] as const;

const getStatusBadgeClass = (status: string) => {
  switch (status) {
    case 'delivered': return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'dispatched': return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'confirmed': return 'bg-teal-500/15 text-teal-300 border-teal-500/30';
    case 'pending': return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'cancelled': return 'bg-red-500/15 text-red-300 border-red-500/30';
    default: return 'bg-muted text-muted-foreground border-border';
  }
};

const getPaymentBadgeClass = (status: string) => {
  switch (status) {
    case 'paid': return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'partially_paid': return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'unpaid': return 'bg-red-500/15 text-red-300 border-red-500/30';
    default: return 'bg-muted text-muted-foreground border-border';
  }
};

export default function OrdersPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { formatAmount } = useCurrency();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('search') || '');

  useEffect(() => {
    fetchOrders();
  }, []);

  useEffect(() => {
    setSearchTerm(searchParams.get('search') || '');
  }, [searchParams]);

  const fetchOrders = async () => {
    try {
      const data = await apiClient.getOrders();
      const list = Array.isArray(data) ? data : (Array.isArray(data?.orders) ? data.orders : []);
      setOrders(list.map(normalizeOrder));
    } catch (error) {
      console.error('Error fetching orders:', error);
    } finally {
      setLoading(false);
    }
  };

  const filteredOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return orders.filter(order => {
      if (statusFilter !== 'all' && order.status !== statusFilter) return false;
      if (!q) return true;
      const customerName = (order.customers?.name || order.customer?.name || order.customer_name || '').toLowerCase();
      const orderNum = (order.orderNumber || '').toLowerCase();
      return customerName.includes(q) || orderNum.includes(q) || (order.id || '').toLowerCase().includes(q);
    });
  }, [orders, searchTerm, statusFilter]);

  const formatDate = (dateString?: string) => {
    if (!dateString) return '—';
    return new Date(dateString).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: orders.length };
    for (const o of orders) {
      counts[o.status] = (counts[o.status] || 0) + 1;
    }
    return counts;
  }, [orders]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold text-foreground tracking-tight">Orders</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Track and manage customer orders</p>
        </div>
        <Button
          size="sm"
          className="bg-primary hover:bg-[#0D6B63] text-primary-foreground"
          onClick={() => router.push('/dashboard/orders/add')}
        >
          <Plus className="h-4 w-4 mr-1.5" />
          New Order
        </Button>
      </div>

      {/* Filters toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
          {STATUS_TABS.map(tab => {
            const active = statusFilter === tab;
            const count = statusCounts[tab] || 0;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-secondary text-foreground border border-border'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60 border border-transparent'
                }`}
              >
                {tab}
                <span className="ml-1.5 text-[11px] tabular-nums opacity-70">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search order # or customer..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9 h-9 bg-card border-border text-sm"
          />
        </div>
      </div>

      {/* Data table */}
      <div className="rounded-lg border border-border bg-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-3 whitespace-nowrap">Order #</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3 whitespace-nowrap">Date</th>
                <th className="px-4 py-3 whitespace-nowrap">Status</th>
                <th className="px-4 py-3 whitespace-nowrap">Payment</th>
                <th className="px-4 py-3 whitespace-nowrap">Delivery</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Total</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading && (
                [...Array(5)].map((_, i) => (
                  <tr key={i}>
                    <td colSpan={8} className="px-4 py-3.5">
                      <div className="h-4 bg-muted rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              )}

              {!loading && filteredOrders.map((order) => {
                const displayNumber = order.orderNumber || order.id.slice(-8);
                const customerName = order.customers?.name || order.customer?.name || order.customer_name || 'Unknown customer';
                const paymentStatus = order.payment_status || 'unpaid';
                return (
                  <tr
                    key={order.id}
                    className="hover:bg-muted/30 transition-colors cursor-pointer"
                    onClick={() => router.push(`/dashboard/orders/view/${order.id}`)}
                  >
                    <td className="px-4 py-3 font-medium text-foreground whitespace-nowrap tabular-nums">
                      {displayNumber}
                    </td>
                    <td className="px-4 py-3 text-foreground">
                      <div className="max-w-[240px] truncate">{customerName}</div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground whitespace-nowrap tabular-nums">
                      {formatDate(order.order_date)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Badge variant="outline" className={`capitalize font-medium text-[11px] ${getStatusBadgeClass(order.status)}`}>
                        {order.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Badge variant="outline" className={`capitalize font-medium text-[11px] ${getPaymentBadgeClass(paymentStatus)}`}>
                        {paymentStatus.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground whitespace-nowrap tabular-nums">
                      {formatDate(order.delivery_date_planned)}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-foreground whitespace-nowrap tabular-nums">
                      {formatAmount(Number(order.total_amount))}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-foreground"
                          title="View order"
                          onClick={() => router.push(`/dashboard/orders/view/${order.id}`)}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-foreground"
                          title="Edit order"
                          onClick={() => router.push(`/dashboard/orders/edit/${order.id}`)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-teal-400"
                          title="Create invoice"
                          onClick={async () => {
                            try {
                              const invoice = await apiClient.createInvoiceFromOrder(order.id);
                              toast.success(`Invoice ${invoice.invoice_no || invoice.invoiceNo || ''} created`);
                              router.push(`/dashboard/invoices/${invoice.id}`);
                            } catch (error: any) {
                              toast.error(error.message || 'Failed to create invoice');
                            }
                          }}
                        >
                          <FileText className="h-4 w-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {!loading && filteredOrders.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-14 text-center">
                    <ShoppingCart className="h-9 w-9 text-muted-foreground/50 mx-auto mb-3" />
                    <p className="text-sm font-medium text-foreground">No orders found</p>
                    <p className="text-xs text-muted-foreground mt-1 mb-4">
                      {searchTerm || statusFilter !== 'all'
                        ? 'Try adjusting your search or status filter.'
                        : 'Get started by creating your first order.'}
                    </p>
                    {!searchTerm && statusFilter === 'all' && (
                      <Button size="sm" onClick={() => router.push('/dashboard/orders/add')}>
                        <Plus className="h-4 w-4 mr-1.5" />
                        New Order
                      </Button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
