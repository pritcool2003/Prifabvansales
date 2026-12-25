'use client';

import { useSubmitGuard } from '@/components/use-submit-guard';
import { describeApiError } from '@/lib/workflow-permissions';
import { EntityPicker, pickedRecord } from '@/components/entity-picker';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save, Plus, Trash2 } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

interface Customer {
  id: string;
  name: string;
}

interface Product {
  id: string;
  name: string;
  sku: string;
  unit_price: number;
}

interface OrderItem {
  product_id: string;
  quantity: number;
  unit_price: number;
  discount: number;
}

export default function AddOrderPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([
    { product_id: '', quantity: 1, unit_price: 0, discount: 0 }
  ]);
  const [formData, setFormData] = useState({
    customer_id: '',
    delivery_date_planned: '',
    status: 'pending',
    payment_status: 'unpaid',
    notes: ''
  });

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('customer_id');
    if (id) setFormData((f) => ({ ...f, customer_id: id }));
  }, []);

  const addOrderItem = () => {
    setOrderItems([...orderItems, { product_id: '', quantity: 1, unit_price: 0, discount: 0 }]);
  };

  const removeOrderItem = (index: number) => {
    if (orderItems.length > 1) {
      setOrderItems(orderItems.filter((_, i) => i !== index));
    }
  };

  const updateOrderItem = (index: number, field: keyof OrderItem, value: string | number) => {
    const updatedItems = [...orderItems];
    updatedItems[index] = { ...updatedItems[index], [field]: value };
    
    // Auto-fill unit price when product is selected
    if (field === 'product_id') {
      const product = pickedRecord('product', String(value));
      if (product) {
        updatedItems[index].unit_price = Number(product.price) || 0;
      }
    }
    
    setOrderItems(updatedItems);
  };

  // Special prices: ask the server what this customer pays whenever the customer or the products change.
  const productKey = orderItems.map((i) => i.product_id).filter(Boolean).join(',');
  useEffect(() => {
    if (!formData.customer_id || !productKey) return;
    let gone = false;
    apiClient.request(`/api/price-quote?customerId=${formData.customer_id}&productIds=${productKey}`).then((r: any) => {
      if (!gone) setOrderItems((rows) => rows.map((i) => (r.prices?.[i.product_id] != null ? { ...i, unit_price: r.prices[i.product_id] } : i)));
    }).catch(() => undefined);
    return () => { gone = true; };
  }, [formData.customer_id, productKey]);

  const calculateTotal = () => {
    return orderItems.reduce((total, item) => {
      const itemTotal = (item.quantity * item.unit_price) - item.discount;
      return total + itemTotal;
    }, 0);
  };

  const guard = useSubmitGuard();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = orderItems.filter(item => item.product_id);
    if (!formData.customer_id) { toast.error('Choose the customer'); return; }
    if (!lines.length) { toast.error('Add at least one product'); return; }
    if (lines.some(l => !Number.isInteger(Number(l.quantity)) || Number(l.quantity) < 1)) { toast.error('Quantity must be a whole number of 1 or more'); return; }
    if (lines.some(l => Number(l.discount) > Number(l.quantity) * Number(l.unit_price))) { toast.error('A discount is larger than its line'); return; }
    setLoading(true);
    try {
      // The server works out the totals; a pending order is confirmed on its own page.
      const order: any = await guard.run((headers) => apiClient.request('/api/orders', { method: 'POST', headers, body: JSON.stringify({
        customer_id: formData.customer_id,
        status: 'PENDING',
        notes: formData.notes.trim() || undefined,
        delivery_date_planned: formData.delivery_date_planned || undefined,
        order_items: lines.map(l => ({ product_id: l.product_id, quantity: Number(l.quantity), unit_price: Number(l.unit_price), discount: Number(l.discount) || 0 })),
      }) }));
      if (!order) return;
      toast.success(`Order ${order.orderNumber || ''} created`);
      router.push(order.id ? `/dashboard/orders/view/${order.id}` : '/dashboard/orders');
    } catch (error: any) {
      toast.error(describeApiError(error, 'Could not create the order'));
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">Create Order</h1>
          <p className="text-muted-foreground mt-1">Create a new customer order</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Order Information</CardTitle>
            <CardDescription>Basic order details</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="customer_id">Customer *</Label>
                <EntityPicker kind="customer" value={formData.customer_id} onChange={(value) => handleChange('customer_id', value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="delivery_date_planned">Planned Delivery Date</Label>
                <Input
                  id="delivery_date_planned"
                  type="date"
                  value={formData.delivery_date_planned}
                  onChange={(e) => handleChange('delivery_date_planned', e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) => handleChange('notes', e.target.value)}
                rows={3}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Order Items</CardTitle>
                <CardDescription>Add products to this order</CardDescription>
              </div>
              <Button type="button" onClick={addOrderItem} size="sm">
                <Plus className="h-4 w-4 mr-2" />
                Add Item
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {orderItems.map((item, index) => (
              <div key={index} className="grid grid-cols-1 md:grid-cols-6 gap-4 p-4 border rounded-lg">
                <div className="md:col-span-2">
                  <Label>Product</Label>
                  <EntityPicker kind="product" value={item.product_id} onChange={(value) => updateOrderItem(index, 'product_id', value)} />
                </div>
                <div>
                  <Label>Quantity</Label>
                  <Input
                    type="number"
                    min="1"
                    value={item.quantity}
                    onChange={(e) => updateOrderItem(index, 'quantity', parseInt(e.target.value) || 1)}
                  />
                </div>
                <div>
                  <Label>Unit Price (AED)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={item.unit_price}
                    onChange={(e) => updateOrderItem(index, 'unit_price', parseFloat(e.target.value) || 0)}
                  />
                </div>
                <div>
                  <Label>Discount (AED)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={item.discount}
                    onChange={(e) => updateOrderItem(index, 'discount', parseFloat(e.target.value) || 0)}
                  />
                </div>
                <div className="flex items-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => removeOrderItem(index)}
                    disabled={orderItems.length === 1}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
            
            <div className="flex justify-end pt-4 border-t">
              <div className="text-right">
                <p className="text-lg font-semibold">
                  Total: AED {calculateTotal().toFixed(2)}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="flex gap-4">
          <Button type="submit" disabled={loading}>
            <Save className="h-4 w-4 mr-2" />
            {loading ? 'Creating...' : 'Create Order'}
          </Button>
          <Button type="button" variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}