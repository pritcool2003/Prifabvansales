'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { toast } from '@/lib/toast';
import { useConfirm } from '@/components/confirm-dialog';
import { describeApiError } from '@/lib/workflow-permissions';
import {
  DollarSign,
  Plus,
  Search,
  Edit,
  Trash2,
  User,
  Package,
  Calendar
} from 'lucide-react';

interface PricingRule {
  id: string;
  customer_id: string;
  customer_name: string;
  product_id: string;
  product_name: string;
  product_sku: string;
  special_price: number;
  regular_price: number;
  effective_date: string;
  expiry_date?: string | null;
  is_active?: boolean;
  discount_percentage: number;
}

export default function CustomerPricingPage() {
  const router = useRouter();
  const { formatAmount } = useCurrency();
  const [pricingRules, setPricingRules] = useState<PricingRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();

  // Takeover: the edit/delete icons used to do nothing. Rules are now activated/deactivated or deleted through the API.
  const toggleActive = async (pricing: PricingRule) => {
    if (busyId) return;
    setBusyId(pricing.id);
    try {
      await apiClient.request(`/api/customer-pricing/${pricing.id}`, { method: 'PUT', body: JSON.stringify({ isActive: !pricing.is_active }) });
      toast.success(pricing.is_active ? 'Special price deactivated' : 'Special price activated');
      await fetchPricing();
    } catch (error: any) {
      toast.error(describeApiError(error, 'Failed to update the special price'));
    } finally { setBusyId(null); }
  };
  const removeRule = async (pricing: PricingRule) => {
    if (busyId) return;
    const ok = await ask({ title: 'Delete special price?', description: `${pricing.customer_name} / ${pricing.product_name}. Prefer deactivating: a deleted rule is not removed from devices that already have it until their next full sync.`, confirmLabel: 'Delete', destructive: true });
    if (!ok) return;
    setBusyId(pricing.id);
    try {
      await apiClient.deleteCustomerPricing(pricing.id);
      toast.success('Special price deleted');
      await fetchPricing();
    } catch (error: any) {
      toast.error(describeApiError(error, 'Failed to delete the special price'));
    } finally { setBusyId(null); }
  };

  useEffect(() => {
    fetchPricing();
  }, []);

  const fetchPricing = async () => {
    try {
      setLoading(true);
      const data = await apiClient.getCustomerPricing();
      setPricingRules(data);
    } catch (error) {
      console.error('Error fetching customer pricing:', error);
    } finally {
      setLoading(false);
    }
  };

  const filteredPricing = pricingRules.filter(pricing =>
    (pricing.customer_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (pricing.product_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (pricing.product_sku || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatCurrency = (amount: number) => {
    return formatAmount(amount);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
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
      {dialog}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Customer Pricing</h1>
          <p className="text-muted-foreground mt-1">Manage special pricing for customers</p>
        </div>
        <Button
          className="flex items-center gap-2"
          onClick={() => router.push('/dashboard/customer-pricing/add')}
        >
          <Plus className="h-4 w-4" />
          Add Special Price
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search customer pricing..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredPricing.length} pricing rules
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredPricing.map((pricing) => (
          <Card key={pricing.id} className="hover:shadow-lg transition-shadow">
            <CardHeader className="pb-4">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <DollarSign className="h-5 w-5 text-green-600" />
                    Special Pricing Rule
                  </CardTitle>
                  <CardDescription className="flex items-center gap-4 mt-2">
                    <span className="flex items-center gap-1">
                      <User className="h-3 w-3" />
                      {pricing.customer_name}
                    </span>
                    <span className="flex items-center gap-1">
                      <Package className="h-3 w-3" />
                      {pricing.product_name}
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      Effective: {formatDate(pricing.effective_date)}{pricing.expiry_date ? ` – ${formatDate(pricing.expiry_date)}` : ' (no expiry)'}
                    </span>
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={pricing.is_active ? 'default' : 'secondary'}>{pricing.is_active ? 'Active' : 'Inactive'}</Badge>
                  <Button variant="outline" size="sm" disabled={busyId === pricing.id} onClick={() => toggleActive(pricing)}>
                    <Edit className="h-4 w-4 mr-1" />
                    {pricing.is_active ? 'Deactivate' : 'Activate'}
                  </Button>
                  <Button variant="ghost" size="sm" className="text-red-600 hover:text-red-700" disabled={busyId === pricing.id} onClick={() => removeRule(pricing)} aria-label="Delete special price">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">Product SKU</p>
                  <Badge variant="outline" className="mt-1">
                    {pricing.product_sku}
                  </Badge>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Regular Price</p>
                  <p className="text-lg font-semibold text-muted-foreground mt-1 line-through">
                    {formatCurrency(pricing.regular_price)}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Special Price</p>
                  <p className="text-lg font-semibold text-green-600 mt-1">
                    {formatCurrency(pricing.special_price)}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Discount</p>
                  <Badge className="mt-1 bg-green-100 text-green-800">
                    {pricing.discount_percentage}% OFF
                  </Badge>
                </div>
              </div>
              <div className="mt-4 pt-4 border-t">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">
                    Savings per unit: {formatCurrency(pricing.regular_price - pricing.special_price)}
                  </span>
                  <span className="text-muted-foreground">
                    Effective from {formatDate(pricing.effective_date)}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredPricing.length === 0 && (
        <div className="text-center py-12">
          <DollarSign className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No customer pricing found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by setting up special pricing for customers.'}
          </p>
          <Button onClick={() => router.push('/dashboard/customer-pricing/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Add Special Price
          </Button>
        </div>
      )}
    </div>
  );
}