'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save, Loader2 } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

interface Category {
  id: string;
  name: string;
}

const NO_CATEGORY = '__none__';

// Takeover: this page used to show a hard-coded demo product and report "updated" without calling the API.
// It now loads the product from GET /api/products/:id and saves with PUT /api/products/:id. Stock is read-only here:
// it changes only through the stock ledger (opening balance, goods receipt, transfers, adjustments, sales).
export function ProductForm({ productId }: { productId?: string }) {
  const router = useRouter();

  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(Boolean(productId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [stock, setStock] = useState<number>(0);
  const [formData, setFormData] = useState({
    itemCode: '',
    name: '',
    sku: '',
    barcode: '',
    categoryId: NO_CATEGORY,
    price: '',
    cost: '',
    vatClass: 'STANDARD5',
    minStockLevel: '0',
    description: '',
    imageUrl: '',
    status: 'active',
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [cats, product] = await Promise.all([apiClient.getCategories().catch(() => []), productId ? apiClient.getProduct(productId) : null]);
        if (cancelled) return;
        setCategories(Array.isArray(cats) ? cats : []);
        if (!product) return;
        setStock(Number(product.stockQuantity ?? 0));
        setFormData({
          itemCode: product.itemCode ?? '',
          name: product.name ?? '',
          sku: product.sku ?? '',
          barcode: product.barcode ?? '',
          categoryId: product.categoryId ?? NO_CATEGORY,
          price: product.price != null ? String(product.price) : '0',
          cost: product.cost != null ? String(product.cost) : '0',
          vatClass: product.vatClass === 'STANDARD5' && product.vatPercentage != null && Number(product.vatPercentage) === 0 ? 'ZERO' : product.vatClass || 'STANDARD5',
          minStockLevel: String(product.minStockLevel ?? 0),
          description: product.description ?? '',
          imageUrl: product.imageUrl ?? '',
          status: product.status ?? 'active',
        });
      } catch (error: any) {
        if (!cancelled) setLoadError(error?.message || 'Failed to load product');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [productId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const price = Number(formData.price);
    const cost = Number(formData.cost || 0);
    if (!formData.name.trim()) { toast.error('Product name is required'); return; }
    if (!Number.isFinite(price) || price < 0) { toast.error('Enter a valid price'); return; }
    if (!Number.isFinite(cost) || cost < 0) { toast.error('Enter a valid cost'); return; }
    setSaving(true);
    try {
      const body = {
        itemCode: formData.itemCode.trim() || null,
        name: formData.name.trim(),
        sku: formData.sku.trim() || null,
        barcode: formData.barcode.trim() || null,
        categoryId: formData.categoryId === NO_CATEGORY ? null : formData.categoryId,
        price,
        cost,
        vatClass: formData.vatClass,
        minStockLevel: parseInt(formData.minStockLevel || '0', 10) || 0,
        description: formData.description.trim() || null,
        imageUrl: formData.imageUrl.trim() || null,
        status: formData.status,
      };
      if (productId) await apiClient.updateProduct(productId, body); else await apiClient.createProduct(body);
      toast.success(productId ? 'Product updated' : 'Product added');
      router.push('/dashboard/products');
    } catch (error: any) {
      toast.error(error?.message || 'Failed to save the product');
    } finally {
      setSaving(false);
    }
  };

  const set = (field: keyof typeof formData, value: any) => setFormData((prev) => ({ ...prev, [field]: value }));

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="p-6 space-y-4">
        <Button variant="ghost" onClick={() => router.push('/dashboard/products')}>
          <ArrowLeft className="h-4 w-4 mr-2" /> Back to products
        </Button>
        <Card><CardContent className="pt-6 text-destructive">{loadError}</CardContent></Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">{productId ? 'Edit product' : 'Add product'}</h1>
          <p className="text-muted-foreground mt-1">{productId ? 'Price changes are recorded in the audit log.' : 'Stock is added afterwards with a goods receipt or an opening balance.'}</p>
        </div>
      </div>

      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle>Product Information</CardTitle>
          {productId && <CardDescription>Current stock: <strong>{stock}</strong> (changes only through opening balance, goods receipts, transfers and adjustments)</CardDescription>}
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name">Product Name *</Label>
                <Input id="name" value={formData.name} onChange={(e) => set('name', e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="itemCode">Item Code</Label>
                <Input id="itemCode" value={formData.itemCode} onChange={(e) => set('itemCode', e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sku">SKU</Label>
                <Input id="sku" value={formData.sku} onChange={(e) => set('sku', e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="barcode">Barcode</Label>
                <Input id="barcode" value={formData.barcode} onChange={(e) => set('barcode', e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="categoryId">Category</Label>
                <Select value={formData.categoryId} onValueChange={(v) => set('categoryId', v)}>
                  <SelectTrigger id="categoryId"><SelectValue placeholder="Select category" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_CATEGORY}>No category</SelectItem>
                    {categories.map((c) => (<SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="status">Status</Label>
                <Select value={formData.status} onValueChange={(v) => set('status', v)}>
                  <SelectTrigger id="status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="price">Base Price (excl. VAT) *</Label>
                <Input id="price" type="number" step="0.01" min="0" value={formData.price} onChange={(e) => set('price', e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="cost">Cost</Label>
                <Input id="cost" type="number" step="0.01" min="0" value={formData.cost} onChange={(e) => set('cost', e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="vatClass">VAT</Label>
                <Select value={formData.vatClass} onValueChange={(v) => set('vatClass', v)}>
                  <SelectTrigger id="vatClass"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="STANDARD5">Standard 5%</SelectItem>
                    <SelectItem value="ZERO">Zero-rated 0%</SelectItem>
                    <SelectItem value="EXEMPT">Exempt</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="minStockLevel">Minimum Stock Level</Label>
                <Input id="minStockLevel" type="number" min="0" step="1" value={formData.minStockLevel} onChange={(e) => set('minStockLevel', e.target.value)} />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="imageUrl">Image URL</Label>
                <Input id="imageUrl" value={formData.imageUrl} onChange={(e) => set('imageUrl', e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Textarea id="description" rows={4} value={formData.description} onChange={(e) => set('description', e.target.value)} />
            </div>

            <div className="flex gap-4 pt-2">
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                {saving ? 'Saving...' : 'Save'}
              </Button>
              <Button type="button" variant="outline" onClick={() => router.back()} disabled={saving}>Cancel</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
