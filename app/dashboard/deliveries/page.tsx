'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Package, Search, Truck, CheckCircle, Clock, XCircle, Upload } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

interface Delivery {
  id: string;
  invoiceId: string;
  status: string;
  deliveredAt: string | null;
  signedBy: string | null;
  proofUrl: string | null;
  notes: string | null;
  createdAt: string;
  invoice?: {
    invoiceNumber: string;
    customer: {
      name: string;
    };
    totalAmount: number;
  };
}

export default function DeliveriesPage() {
  const router = useRouter();
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  useEffect(() => {
    fetchDeliveries();
  }, []);

  const fetchDeliveries = async () => {
    try {
      const data = await apiClient.getDeliveries();
      setDeliveries(data);
    } catch (error: any) {
      console.error('Error fetching deliveries:', error);
      toast.error(error.message || 'Failed to load deliveries');
    } finally {
      setLoading(false);
    }
  };

  const updateDeliveryStatus = async (id: string, status: string) => {
    try {
      await apiClient.updateDelivery(id, {
        status,
        deliveredAt: status === 'DELIVERED' ? new Date() : null
      });
      toast.success('Delivery status updated');
      fetchDeliveries();
    } catch (error) {
      toast.error('Failed to update delivery status');
    }
  };

  const filteredDeliveries = deliveries.filter(delivery => {
    const matchesSearch = delivery.invoice?.invoiceNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
      delivery.invoice?.customer.name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'ALL' || delivery.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const getStatusBadge = (status: string) => {
    const variants: Record<string, { variant: any; icon: any; label: string }> = {
      PENDING: { variant: 'secondary', icon: Clock, label: 'Pending' },
      IN_TRANSIT: { variant: 'default', icon: Truck, label: 'In Transit' },
      DELIVERED: { variant: 'default', icon: CheckCircle, label: 'Delivered' },
      FAILED: { variant: 'destructive', icon: XCircle, label: 'Failed' },
    };
    const config = variants[status] || variants.PENDING;
    const Icon = config.icon;
    return (
      <Badge variant={config.variant} className="flex items-center gap-1">
        <Icon className="h-3 w-3" />
        {config.label}
      </Badge>
    );
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <div className="h-4 bg-muted rounded animate-pulse mb-2"></div>
              </CardHeader>
              <CardContent>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
              </CardContent>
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
          <h1 className="text-3xl font-bold text-foreground">Deliveries</h1>
          <p className="text-muted-foreground mt-1">Manage delivery operations</p>
        </div>
        <Button onClick={() => router.push('/dashboard/deliveries/assign')}>
          <Package className="h-4 w-4 mr-2" />
          Assign Delivery
        </Button>
      </div>

      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search by invoice number or customer..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Status</SelectItem>
            <SelectItem value="PENDING">Pending</SelectItem>
            <SelectItem value="IN_TRANSIT">In Transit</SelectItem>
            <SelectItem value="DELIVERED">Delivered</SelectItem>
            <SelectItem value="FAILED">Failed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredDeliveries.map((delivery) => (
          <Card key={delivery.id} className="hover:shadow-lg transition-shadow">
            <CardHeader>
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg">{delivery.invoice?.invoiceNumber}</CardTitle>
                  <p className="text-sm text-muted-foreground mt-1">{delivery.invoice?.customer.name}</p>
                </div>
                {getStatusBadge(delivery.status)}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Amount:</span>
                <span className="font-semibold">AED {delivery.invoice?.totalAmount.toFixed(2)}</span>
              </div>

              {delivery.deliveredAt && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Delivered:</span>
                  <span>{new Date(delivery.deliveredAt).toLocaleDateString()}</span>
                </div>
              )}

              {delivery.signedBy && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Signed By:</span>
                  <span>{delivery.signedBy}</span>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                {delivery.status === 'PENDING' && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1"
                    onClick={() => updateDeliveryStatus(delivery.id, 'IN_TRANSIT')}
                  >
                    <Truck className="h-3 w-3 mr-1" />
                    Dispatch
                  </Button>
                )}
                {delivery.status === 'IN_TRANSIT' && (
                  <Button
                    size="sm"
                    className="flex-1"
                    onClick={() => router.push(`/dashboard/deliveries/${delivery.id}/complete`)}
                  >
                    <CheckCircle className="h-3 w-3 mr-1" />
                    Complete
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => router.push(`/dashboard/deliveries/${delivery.id}`)}
                >
                  View
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredDeliveries.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Package className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-muted-foreground">No deliveries found</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}