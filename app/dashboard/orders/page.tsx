'use client';

import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ShoppingCart, Plus, Search, CreditCard as Edit, Eye, Calendar, User, DollarSign, FileText } from 'lucide-react';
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

export default function OrdersPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { formatAmount } = useCurrency();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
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

  const handleView = (orderId: string) => {
    router.push(`/dashboard/orders/view/${orderId}`);
  };

  const handleEdit = (orderId: string) => {
    router.push(`/dashboard/orders/edit/${orderId}`);
  };

  const filteredOrders = orders.filter(order => {
    const q = searchTerm.toLowerCase();
    const customerName = (order.customers?.name || order.customer?.name || order.customer_name || '').toLowerCase();
    const orderNum = (order.orderNumber || '').toLowerCase();
    return customerName.includes(q) || orderNum.includes(q) || (order.id || '').toLowerCase().includes(q);
  });

  const formatCurrency = (amount: number) => {
    return formatAmount(amount);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'delivered': return 'bg-green-100 text-green-800';
      case 'dispatched': return 'bg-blue-100 text-blue-800';
      case 'confirmed': return 'bg-yellow-100 text-yellow-800';
      case 'pending': return 'bg-orange-100 text-orange-800';
      case 'cancelled': return 'bg-red-100 text-red-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  const getPaymentStatusColor = (status: string) => {
    switch (status) {
      case 'paid': return 'bg-green-100 text-green-800';
      case 'partially_paid': return 'bg-yellow-100 text-yellow-800';
      case 'unpaid': return 'bg-red-100 text-red-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <div className="h-4 bg-muted rounded animate-pulse mb-2"></div>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
              </CardHeader>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-slate-100">Orders</h1>
          <p className="text-slate-400 mt-1">Track and manage customer orders</p>
        </div>
        <Button
          className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white"
          onClick={() => router.push('/dashboard/orders/add')}
        >
          <Plus className="h-4 w-4" />
          Create Order
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400 h-4 w-4" />
          <Input
            placeholder="Search orders..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10 bg-slate-900/50 border-slate-800 text-slate-100 placeholder:text-slate-500 focus:ring-blue-500/20"
          />
        </div>
        <Badge variant="secondary" className="text-sm bg-slate-800 text-slate-300">
          {filteredOrders.length} orders
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredOrders.map((order) => (
          <Card key={order.id} className="glass-card hover:shadow-lg transition-all duration-200 border-slate-800/50">
            <CardHeader className="pb-4">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg text-slate-100">{order.orderNumber || `Order #${order.id.slice(-8)}`}</CardTitle>
                  <CardDescription className="flex items-center gap-4 mt-2 text-slate-400">
                    <span className="flex items-center gap-1">
                      <User className="h-3 w-3" />
                      {order.customers?.name || order.customer?.name || order.customer_name || 'Unknown customer'}
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {order.order_date ? formatDate(order.order_date) : '—'}
                    </span>
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => handleView(order.id)} className="text-slate-400 hover:text-blue-400 hover:bg-blue-500/10">
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => handleEdit(order.id)} className="text-slate-400 hover:text-blue-400 hover:bg-blue-500/10">
                    <Edit className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={async () => {
                      try {
                        const invoice = await apiClient.createInvoiceFromOrder(order.id);
                        toast.success(`Invoice ${invoice.invoice_no || invoice.invoiceNo || ''} created`);
                        router.push(`/dashboard/invoices/${invoice.id}`);
                      } catch (error: any) {
                        toast.error(error.message || 'Failed to create invoice');
                      }
                    }}
                    className="text-slate-400 hover:text-green-400 hover:bg-green-500/10"
                  >
                    <FileText className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <p className="text-sm font-medium text-slate-400">Order Status</p>
                  <Badge className={`mt-1 capitalize ${getStatusColor(order.status)}`}>
                    {order.status}
                  </Badge>
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-400">Payment Status</p>
                  <Badge className={`mt-1 capitalize ${getPaymentStatusColor(order.payment_status || 'unpaid')}`}>
                    {(order.payment_status || 'unpaid').replace('_', ' ')}
                  </Badge>
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-400">Total Amount</p>
                  <p className="text-lg font-semibold text-green-400 flex items-center gap-1 mt-1">
                    <DollarSign className="h-4 w-4" />
                    {formatCurrency(Number(order.total_amount))}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-400">Delivery Date</p>
                  <p className="text-sm text-slate-300 mt-1">
                    {order.delivery_date_planned ? formatDate(order.delivery_date_planned) : 'Not set'}
                  </p>
                </div>
              </div>
              {order.notes && (
                <div className="mt-4 pt-4 border-t border-slate-800/50">
                  <p className="text-sm font-medium text-slate-400">Notes</p>
                  <p className="text-sm text-slate-300 mt-1">{order.notes}</p>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredOrders.length === 0 && (
        <div className="text-center py-12">
          <ShoppingCart className="h-12 w-12 text-slate-600 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-slate-200 mb-2">No orders found</h3>
          <p className="text-slate-400 mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by creating your first order.'}
          </p>
          <Button onClick={() => router.push('/dashboard/orders/add')} className="bg-blue-600 hover:bg-blue-700">
            <Plus className="h-4 w-4 mr-2" />
            Create Order
          </Button>
        </div>
      )}
    </div>
  );
}
