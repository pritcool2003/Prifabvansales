'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Truck, Package, User, MapPin, Calendar, FileText } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function DeliveryDetailPage() {
  const router = useRouter();
  const params = useParams();
  const [delivery, setDelivery] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (params.id) {
      fetchDelivery();
    }
  }, [params.id]);

  const fetchDelivery = async () => {
    try {
      const data = await apiClient.request(`/api/deliveries/${params.id}`);
      setDelivery(data);
    } catch (error) {
      toast.error('Failed to load delivery');
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return <div className="p-6">Loading...</div>;
  }

  if (!delivery) {
    return <div className="p-6">Delivery not found</div>;
  }

  const getStatusBadge = (status: string) => {
    const variants: Record<string, any> = {
      PENDING: 'secondary',
      IN_TRANSIT: 'default',
      DELIVERED: 'default',
      FAILED: 'destructive',
    };
    return <Badge variant={variants[status] || 'secondary'}>{status}</Badge>;
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div className="flex-1">
          <h1 className="text-3xl font-bold text-foreground">Delivery Details</h1>
          <p className="text-muted-foreground mt-1">{delivery.invoice.invoiceNumber}</p>
        </div>
        {getStatusBadge(delivery.status)}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        {/* Delivery Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Truck className="h-5 w-5" />
              Delivery Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Status:</span>
              <span className="font-semibold">{delivery.status}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Created:</span>
              <span>{new Date(delivery.createdAt).toLocaleString()}</span>
            </div>
            {delivery.deliveredAt && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Delivered:</span>
                <span>{new Date(delivery.deliveredAt).toLocaleString()}</span>
              </div>
            )}
            {delivery.signedBy && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Signed By:</span>
                <span>{delivery.signedBy}</span>
              </div>
            )}
            {delivery.notes && (
              <div>
                <span className="text-muted-foreground">Notes:</span>
                <p className="mt-1">{delivery.notes}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Customer Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="h-5 w-5" />
              Customer Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Name:</span>
              <span className="font-semibold">{delivery.invoice.customer.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Phone:</span>
              <span>{delivery.invoice.customer.phone || 'N/A'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Email:</span>
              <span>{delivery.invoice.customer.email || 'N/A'}</span>
            </div>
            {delivery.invoice.customer.address && (
              <div>
                <span className="text-muted-foreground">Address:</span>
                <p className="mt-1">{delivery.invoice.customer.address}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Invoice Items */}
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Package className="h-5 w-5" />
              Items to Deliver
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {delivery.invoice.invoiceItems?.map((item: any) => (
                <div key={item.id} className="flex justify-between items-center p-3 bg-muted rounded">
                  <div>
                    <p className="font-semibold">{item.product.name}</p>
                    <p className="text-sm text-muted-foreground">Qty: {item.qty}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold">AED {item.total.toFixed(2)}</p>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 pt-4 border-t flex justify-between items-center">
              <span className="font-bold">Total Amount:</span>
              <span className="text-xl font-bold">AED {delivery.invoice.totalAmount.toFixed(2)}</span>
            </div>
          </CardContent>
        </Card>

        {/* Proof of Delivery */}
        {delivery.proofUrl && (
          <Card className="md:col-span-2">
            <CardHeader>
              <CardTitle>Proof of Delivery</CardTitle>
            </CardHeader>
            <CardContent>
              <img src={delivery.proofUrl} alt="Proof of Delivery" className="max-w-md rounded" />
            </CardContent>
          </Card>
        )}
      </div>

      <div className="flex gap-4">
        {delivery.status === 'PENDING' && (
          <Button onClick={() => router.push(`/dashboard/deliveries/${delivery.id}/complete`)}>
            <Truck className="h-4 w-4 mr-2" />
            Start Delivery
          </Button>
        )}
        {delivery.status === 'IN_TRANSIT' && (
          <Button onClick={() => router.push(`/dashboard/deliveries/${delivery.id}/complete`)}>
            Complete Delivery
          </Button>
        )}
        <Button variant="outline" onClick={() => router.back()}>
          Close
        </Button>
      </div>
    </div>
  );
}