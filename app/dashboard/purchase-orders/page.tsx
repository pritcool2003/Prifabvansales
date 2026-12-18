'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  ShoppingBag,
  Plus,
  Search,
  Edit,
  Eye,
  Calendar,
  Building,
  DollarSign,
  Package,
  CheckCircle,
  Clock,
  AlertTriangle
} from 'lucide-react';
import { toast } from 'sonner';

interface PurchaseOrder {
  id: string;
  po_number: string;
  supplier_id: string;
  supplier_name: string;
  order_date: string;
  expected_delivery_date: string;
  total_amount: number;
  status: 'Draft' | 'Sent' | 'Confirmed' | 'Partially Received' | 'Received' | 'Cancelled';
  payment_status: 'Pending' | 'Paid' | 'Overdue';
  items_count: number;
  notes?: string;
  created_by: string;
}

export default function PurchaseOrdersPage() {
  const router = useRouter();
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    // Mock data for purchase orders
    setTimeout(() => {
      setPurchaseOrders([
        {
          id: '1',
          po_number: 'PO-2024-001',
          supplier_id: 'sup-1',
          supplier_name: 'Al Ghurair Foods LLC',
          order_date: '2024-01-15',
          expected_delivery_date: '2024-01-20',
          total_amount: 25000,
          status: 'Received',
          payment_status: 'Paid',
          items_count: 15,
          notes: 'Regular monthly stock replenishment',
          created_by: 'Admin User'
        },
        {
          id: '2',
          po_number: 'PO-2024-002',
          supplier_id: 'sup-2',
          supplier_name: 'Unilever Gulf FZE',
          order_date: '2024-01-16',
          expected_delivery_date: '2024-01-22',
          total_amount: 45000,
          status: 'Confirmed',
          payment_status: 'Pending',
          items_count: 25,
          notes: 'New product launch items',
          created_by: 'Purchase Manager'
        },
        {
          id: '3',
          po_number: 'PO-2024-003',
          supplier_id: 'sup-1',
          supplier_name: 'Al Ghurair Foods LLC',
          order_date: '2024-01-17',
          expected_delivery_date: '2024-01-25',
          total_amount: 18000,
          status: 'Sent',
          payment_status: 'Pending',
          items_count: 12,
          created_by: 'Admin User'
        }
      ]);
      setLoading(false);
    }, 1000);
  }, []);

  const filteredOrders = purchaseOrders.filter(order =>
    order.po_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
    order.supplier_name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-AE', {
      style: 'currency',
      currency: 'AED'
    }).format(amount);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-AE', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'Received': return 'bg-green-100 text-green-800';
      case 'Confirmed': return 'bg-blue-100 text-blue-800';
      case 'Partially Received': return 'bg-yellow-100 text-yellow-800';
      case 'Sent': return 'bg-purple-100 text-purple-800';
      case 'Draft': return 'bg-muted/50 text-foreground';
      case 'Cancelled': return 'bg-red-100 text-red-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  const getPaymentStatusColor = (status: string) => {
    switch (status) {
      case 'Paid': return 'bg-green-100 text-green-800';
      case 'Pending': return 'bg-yellow-100 text-yellow-800';
      case 'Overdue': return 'bg-red-100 text-red-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Received': return CheckCircle;
      case 'Confirmed': return CheckCircle;
      case 'Partially Received': return Package;
      case 'Sent': return Clock;
      case 'Draft': return Edit;
      case 'Cancelled': return AlertTriangle;
      default: return Clock;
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
          <h1 className="text-3xl font-bold text-foreground">Purchase Orders</h1>
          <p className="text-muted-foreground mt-1">Manage supplier purchase orders</p>
        </div>
        <Button
          className="flex items-center gap-2"
          onClick={() => router.push('/dashboard/purchase-orders/add')}
        >
          <Plus className="h-4 w-4" />
          Create PO
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search purchase orders..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredOrders.length} orders
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredOrders.map((order) => {
          const StatusIcon = getStatusIcon(order.status);

          return (
            <Card key={order.id} className="hover:shadow-lg transition-shadow">
              <CardHeader className="pb-4">
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <ShoppingBag className="h-5 w-5 text-blue-600" />
                      {order.po_number}
                    </CardTitle>
                    <CardDescription className="flex items-center gap-4 mt-2">
                      <span className="flex items-center gap-1">
                        <Building className="h-3 w-3" />
                        {order.supplier_name}
                      </span>
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {formatDate(order.order_date)}
                      </span>
                      <span className="flex items-center gap-1">
                        <Package className="h-3 w-3" />
                        {order.items_count} items
                      </span>
                    </CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/purchase-orders/${order.id}`)}>
                      <Eye className="h-4 w-4" />
                    </Button>
                    {order.status === 'Draft' && (
                      <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/purchase-orders/edit/${order.id}`)}>
                        <Edit className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <p className="text-sm font-medium text-foreground">Order Status</p>
                    <Badge className={`mt-1 flex items-center gap-1 w-fit ${getStatusColor(order.status)}`}>
                      <StatusIcon className="h-3 w-3" />
                      {order.status}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Payment Status</p>
                    <Badge className={`mt-1 ${getPaymentStatusColor(order.payment_status)}`}>
                      {order.payment_status}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Total Amount</p>
                    <p className="text-lg font-semibold text-green-600 flex items-center gap-1 mt-1">
                      <DollarSign className="h-4 w-4" />
                      {formatCurrency(order.total_amount)}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Expected Delivery</p>
                    <p className="text-sm text-muted-foreground mt-1">
                      {formatDate(order.expected_delivery_date)}
                    </p>
                  </div>
                </div>

                {order.notes && (
                  <div className="mt-4 pt-4 border-t">
                    <p className="text-sm font-medium text-foreground">Notes</p>
                    <p className="text-sm text-muted-foreground mt-1">{order.notes}</p>
                  </div>
                )}

                <div className="mt-4 pt-4 border-t">
                  <div className="flex items-center justify-between">
                    <p className="text-sm text-muted-foreground">Created by: {order.created_by}</p>
                    <div className="flex gap-2">
                      {order.status === 'Draft' && (
                        <Button variant="outline" size="sm" onClick={() => toast.success(`${order.po_number} sent to supplier!`)}>
                          Send to Supplier
                        </Button>
                      )}
                      {order.status === 'Confirmed' && (
                        <Button variant="outline" size="sm" onClick={() => toast.success(`Items received for ${order.po_number}!`)}>
                          Receive Items
                        </Button>
                      )}
                      {order.status === 'Received' && order.payment_status === 'Pending' && (
                        <Button variant="outline" size="sm" onClick={() => toast.success(`Payment recorded for ${order.po_number}!`)}>
                          Record Payment
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {filteredOrders.length === 0 && (
        <div className="text-center py-12">
          <ShoppingBag className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No purchase orders found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by creating your first purchase order.'}
          </p>
          <Button onClick={() => router.push('/dashboard/purchase-orders/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Create PO
          </Button>
        </div>
      )}
    </div>
  );
}