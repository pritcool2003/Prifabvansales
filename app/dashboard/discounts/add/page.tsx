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
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';

export default function CreateDiscountPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    type: 'percentage',
    value: '',
    applicable_level: 'order_level',
    min_value: '',
    description: '',
    is_active: true
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const value = Number(formData.value);
    const minValue = formData.min_value === '' ? null : Number(formData.min_value);
    if (!formData.name.trim()) { toast.error('Name is required'); return; }
    if (!Number.isFinite(value) || value <= 0 || (formData.type === 'percentage' && value > 100)) { toast.error('Enter a valid discount value'); return; }
    if (minValue !== null && (!Number.isFinite(minValue) || minValue < 0)) { toast.error('Enter a valid minimum value'); return; }
    setLoading(true);

    try {
      // Takeover: this used to show success without calling the API.
      await apiClient.createDiscount({
        name: formData.name.trim(),
        type: formData.type,
        value,
        applicableLevel: formData.applicable_level,
        minValue,
        description: formData.description.trim() || null,
      });
      toast.success('Discount created successfully');
      router.push('/dashboard/discounts');
    } catch (error: any) {
      toast.error(error.message || 'Failed to create discount');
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
          <h1 className="text-3xl font-bold text-foreground">Create Discount</h1>
          <p className="text-muted-foreground mt-1">Set up a new discount rule</p>
        </div>
      </div>

      <Card className="max-w-4xl">
        <CardHeader>
          <CardTitle>Discount Details</CardTitle>
          <CardDescription>Configure your discount rule</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="name">Discount Name *</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => handleChange('name', e.target.value)}
                  required
                  placeholder="e.g., Bulk Order Discount"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="type">Discount Type *</Label>
                <Select value={formData.type} onValueChange={(value) => handleChange('type', value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percentage">Percentage</SelectItem>
                    <SelectItem value="flat_amount">Fixed Amount</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="value">
                  {formData.type === 'percentage' ? 'Percentage (%)' : 'Amount (AED)'} *
                </Label>
                <Input
                  id="value"
                  type="number"
                  step={formData.type === 'percentage' ? '1' : '0.01'}
                  value={formData.value}
                  onChange={(e) => handleChange('value', e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="applicable_level">Applicable Level *</Label>
                <Select value={formData.applicable_level} onValueChange={(value) => handleChange('applicable_level', value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="order_level">Order Level</SelectItem>
                    <SelectItem value="item_level">Item Level</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="min_value">Minimum Order Value (AED)</Label>
                <Input
                  id="min_value"
                  type="number"
                  step="0.01"
                  value={formData.min_value}
                  onChange={(e) => handleChange('min_value', e.target.value)}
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
                placeholder="Describe the discount rule"
              />
            </div>

            <div className="flex gap-4 pt-6">
              <Button type="submit" disabled={loading}>
                <Save className="h-4 w-4 mr-2" />
                {loading ? 'Creating...' : 'Create Discount'}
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