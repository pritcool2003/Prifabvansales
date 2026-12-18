'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ArrowLeft, Save } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';

export default function CreatePromotionPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    type: 'percentage_discount',
    value: '',
    start_date: '',
    end_date: '',
    min_order_value: '',
    scope: 'all_products',
    description: '',
    is_active: true
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const value = Number(formData.value);
    const minOrderValue = formData.min_order_value === '' ? null : Number(formData.min_order_value);
    if (!formData.name.trim()) { toast.error('Name is required'); return; }
    if (!Number.isFinite(value) || value <= 0) { toast.error('Enter a valid promotion value'); return; }
    if (!formData.start_date || !formData.end_date || formData.end_date < formData.start_date) { toast.error('Enter a start date and an end date on or after it'); return; }
    if (minOrderValue !== null && (!Number.isFinite(minOrderValue) || minOrderValue < 0)) { toast.error('Enter a valid minimum order value'); return; }
    setLoading(true);

    try {
      // Takeover: this used to show success without calling the API.
      await apiClient.createPromotion({
        name: formData.name.trim(),
        type: formData.type,
        value,
        startDate: formData.start_date,
        endDate: formData.end_date,
        minOrderValue,
        scope: formData.scope,
        description: formData.description.trim() || null,
      });
      toast.success('Promotion created successfully');
      router.push('/dashboard/promotions');
    } catch (error: any) {
      toast.error(error.message || 'Failed to create promotion');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (field: string, value: string | boolean) => {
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
          <h1 className="text-3xl font-bold text-foreground">Create Promotion</h1>
          <p className="text-muted-foreground mt-1">Set up a new promotional offer</p>
        </div>
      </div>

      <Card className="max-w-4xl">
        <CardHeader>
          <CardTitle>Promotion Details</CardTitle>
          <CardDescription>Configure your promotional offer</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="name">Promotion Name *</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => handleChange('name', e.target.value)}
                  required
                  placeholder="e.g., Summer Sale 2024"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="type">Promotion Type *</Label>
                <Select value={formData.type} onValueChange={(value) => handleChange('type', value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percentage_discount">Percentage Discount</SelectItem>
                    <SelectItem value="fixed_amount_discount">Fixed Amount Discount</SelectItem>
                    <SelectItem value="buy_x_get_y_free">Buy X Get Y Free</SelectItem>
                    <SelectItem value="combo_offer">Combo Offer</SelectItem>
                    <SelectItem value="bundle_discount">Bundle Discount</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="value">
                  {formData.type === 'percentage_discount' ? 'Discount Percentage' :
                   formData.type === 'fixed_amount_discount' ? 'Discount Amount (₹)' :
                   formData.type === 'buy_x_get_y_free' ? 'Buy Quantity' : 'Value'} *
                </Label>
                <Input
                  id="value"
                  type="number"
                  step={formData.type === 'percentage_discount' ? '1' : '0.01'}
                  value={formData.value}
                  onChange={(e) => handleChange('value', e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="scope">Scope *</Label>
                <Select value={formData.scope} onValueChange={(value) => handleChange('scope', value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all_products">All Products</SelectItem>
                    <SelectItem value="specific_products">Specific Products</SelectItem>
                    <SelectItem value="specific_categories">Specific Categories</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="start_date">Start Date *</Label>
                <Input
                  id="start_date"
                  type="date"
                  value={formData.start_date}
                  onChange={(e) => handleChange('start_date', e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="end_date">End Date *</Label>
                <Input
                  id="end_date"
                  type="date"
                  value={formData.end_date}
                  onChange={(e) => handleChange('end_date', e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="min_order_value">Minimum Order Value (₹)</Label>
                <Input
                  id="min_order_value"
                  type="number"
                  step="0.01"
                  value={formData.min_order_value}
                  onChange={(e) => handleChange('min_order_value', e.target.value)}
                />
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="is_active"
                  checked={formData.is_active}
                  onCheckedChange={(checked) => handleChange('is_active', checked)}
                />
                <Label htmlFor="is_active">Active</Label>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                value={formData.description}
                onChange={(e) => handleChange('description', e.target.value)}
                rows={4}
                placeholder="Describe the promotion details"
              />
            </div>

            <div className="flex gap-4 pt-6">
              <Button type="submit" disabled={loading}>
                <Save className="h-4 w-4 mr-2" />
                {loading ? 'Creating...' : 'Create Promotion'}
              </Button>
              <Button type="button" variant="outline" onClick={() => router.back()}>
                Cancel
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}