'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { useEffect } from 'react';

interface Salesman {
  id: string;
  name: string;
}

export default function SetSalesTargetPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    salesman_id: '',
    target_period_month: '',
    target_period_year: new Date().getFullYear().toString(),
    sales_target_amount: '',
    collection_target_amount: '',
    sales_commission_rate_percentage: '',
    collection_commission_rate_percentage: '',
    notes: ''
  });
  const [salesmen, setSalesmen] = useState<Salesman[]>([]);

  useEffect(() => {
    const fetchSalesmen = async () => {
      try {
        const data = await apiClient.getUsers('SALESMAN');
        setSalesmen(data);
      } catch (error) {
        console.error('Failed to fetch salesmen:', error);
        toast.error('Failed to load salesmen list');
      }
    };
    fetchSalesmen();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      await apiClient.createSalesTarget(formData);
      toast.success('Sales target set successfully');
      router.push('/dashboard/sales-targets');
    } catch (error: any) {
      toast.error(error.message || 'Failed to set sales target');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const months = [
    { value: '1', label: 'January' },
    { value: '2', label: 'February' },
    { value: '3', label: 'March' },
    { value: '4', label: 'April' },
    { value: '5', label: 'May' },
    { value: '6', label: 'June' },
    { value: '7', label: 'July' },
    { value: '8', label: 'August' },
    { value: '9', label: 'September' },
    { value: '10', label: 'October' },
    { value: '11', label: 'November' },
    { value: '12', label: 'December' }
  ];

  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 5 }, (_, i) => currentYear + i);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">Set Sales Target</h1>
          <p className="text-muted-foreground mt-1">Define sales and collection targets</p>
        </div>
      </div>

      <Card className="max-w-4xl">
        <CardHeader>
          <CardTitle>Sales Target Details</CardTitle>
          <CardDescription>Set monthly targets for sales and collections</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-2">
                <Label htmlFor="salesman_id">Salesman *</Label>
                <Select value={formData.salesman_id} onValueChange={(value) => handleChange('salesman_id', value)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select salesman" />
                  </SelectTrigger>
                  <SelectContent>
                    {salesmen.map((salesman) => (
                      <SelectItem key={salesman.id} value={salesman.id}>
                        {salesman.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="target_period_month">Month *</Label>
                <Select value={formData.target_period_month} onValueChange={(value) => handleChange('target_period_month', value)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select month" />
                  </SelectTrigger>
                  <SelectContent>
                    {months.map((month) => (
                      <SelectItem key={month.value} value={month.value}>
                        {month.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="target_period_year">Year *</Label>
                <Select value={formData.target_period_year} onValueChange={(value) => handleChange('target_period_year', value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {years.map((year) => (
                      <SelectItem key={year} value={year.toString()}>
                        {year}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-lg font-semibold">Target Amounts</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="sales_target_amount">Sales Target Amount (AED) *</Label>
                  <Input
                    id="sales_target_amount"
                    type="number"
                    step="0.01"
                    value={formData.sales_target_amount}
                    onChange={(e) => handleChange('sales_target_amount', e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="collection_target_amount">Collection Target Amount (AED) *</Label>
                  <Input
                    id="collection_target_amount"
                    type="number"
                    step="0.01"
                    value={formData.collection_target_amount}
                    onChange={(e) => handleChange('collection_target_amount', e.target.value)}
                    required
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-lg font-semibold">Commission Rates</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="sales_commission_rate_percentage">Sales Commission Rate (%)</Label>
                  <Input
                    id="sales_commission_rate_percentage"
                    type="number"
                    step="0.1"
                    value={formData.sales_commission_rate_percentage}
                    onChange={(e) => handleChange('sales_commission_rate_percentage', e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="collection_commission_rate_percentage">Collection Commission Rate (%)</Label>
                  <Input
                    id="collection_commission_rate_percentage"
                    type="number"
                    step="0.1"
                    value={formData.collection_commission_rate_percentage}
                    onChange={(e) => handleChange('collection_commission_rate_percentage', e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) => handleChange('notes', e.target.value)}
                rows={4}
                placeholder="Additional notes about the target"
              />
            </div>

            <div className="flex gap-4 pt-6">
              <Button type="submit" disabled={loading}>
                <Save className="h-4 w-4 mr-2" />
                {loading ? 'Setting...' : 'Set Target'}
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