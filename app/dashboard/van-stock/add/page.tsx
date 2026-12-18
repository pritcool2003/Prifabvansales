'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { apiClient } from '@/lib/api';

interface StockItem {
  product_id: string;
  quantity: number;
}

interface User {
  id: string;
  name: string;
}

interface Product {
  id: string;
  name: string;
  sku: string;
}

export default function UpdateVanStockPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [salesmen, setSalesmen] = useState<User[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [stockItems, setStockItems] = useState<StockItem[]>([
    { product_id: '', quantity: 0 }
  ]);
  const [formData, setFormData] = useState({
    salesman_id: '',
    notes: ''
  });

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [salesmenData, productsData] = await Promise.all([
          apiClient.getUsers('SALESMAN'),
          apiClient.getProducts()
        ]);
        setSalesmen(salesmenData);
        setProducts(productsData);
      } catch (error) {
        console.error('Error fetching data:', error);
        toast.error('Failed to load form data');
      }
    };
    fetchData();
  }, []);

  const addStockItem = () => {
    setStockItems([...stockItems, { product_id: '', quantity: 0 }]);
  };

  const removeStockItem = (index: number) => {
    if (stockItems.length > 1) {
      setStockItems(stockItems.filter((_, i) => i !== index));
    }
  };

  const updateStockItem = (index: number, field: keyof StockItem, value: string | number) => {
    const updatedItems = [...stockItems];
    updatedItems[index] = { ...updatedItems[index], [field]: value };
    setStockItems(updatedItems);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.salesman_id) {
      toast.error('Please select a salesman');
      return;
    }

    setLoading(true);

    try {
      // Update stock for each item
      await Promise.all(stockItems.map(item => {
        if (!item.product_id) return Promise.resolve();
        return apiClient.updateVanStock({
          salesman_id: formData.salesman_id,
          product_id: item.product_id,
          quantity: item.quantity
        });
      }));

      toast.success('Van stock updated successfully');
      router.push('/dashboard/van-stock');
    } catch (error: any) {
      toast.error(error.message || 'Failed to update van stock');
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
          <h1 className="text-3xl font-bold text-foreground">Update Van Stock</h1>
          <p className="text-muted-foreground mt-1">Update inventory levels in sales van</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Stock Update Information</CardTitle>
            <CardDescription>Select salesman and update stock levels</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="salesman_id">Salesman *</Label>
                <Select value={formData.salesman_id} onValueChange={(value) => handleChange('salesman_id', value)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a salesman" />
                  </SelectTrigger>
                  <SelectContent>
                    {salesmen.map(salesman => (
                      <SelectItem key={salesman.id} value={salesman.id}>
                        {salesman.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Stock Items</CardTitle>
                <CardDescription>Update product quantities in van</CardDescription>
              </div>
              <Button type="button" onClick={addStockItem} size="sm">
                <Plus className="h-4 w-4 mr-2" />
                Add Item
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {stockItems.map((item, index) => (
              <div key={index} className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 border rounded-lg">
                <div className="md:col-span-1">
                  <Label>Product</Label>
                  <Select
                    value={item.product_id}
                    onValueChange={(value) => updateStockItem(index, 'product_id', value)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select product" />
                    </SelectTrigger>
                    <SelectContent>
                      {products.map(product => (
                        <SelectItem key={product.id} value={product.id}>
                          {product.name} ({product.sku})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>New Quantity</Label>
                  <Input
                    type="number"
                    min="0"
                    value={item.quantity}
                    onChange={(e) => updateStockItem(index, 'quantity', parseInt(e.target.value) || 0)}
                  />
                </div>
                <div className="flex items-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => removeStockItem(index)}
                    disabled={stockItems.length === 1}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="flex gap-4">
          <Button type="submit" disabled={loading}>
            <Save className="h-4 w-4 mr-2" />
            {loading ? 'Updating...' : 'Update Stock'}
          </Button>
          <Button type="button" variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}