'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Tag,
  Plus,
  Search,
  Edit,
  Trash2,
  Calendar,
  Percent,
  Gift,
  Eye
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-dialog';

interface Promotion {
  id: string;
  name: string;
  type: 'percentage_discount' | 'fixed_amount_discount' | 'buy_x_get_y_free' | 'combo_offer' | 'bundle_discount';
  value: number;
  start_date: string;
  end_date: string;
  min_order_value?: number;
  scope: 'all_products' | 'specific_products' | 'specific_categories';
  description?: string;
  is_active: boolean;
}

export default function PromotionsPage() {
  const router = useRouter();
  const { formatAmount } = useCurrency();
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    fetchPromotions();
  }, []);

  const fetchPromotions = async () => {
    try {
      setLoading(true);
      const data = await apiClient.getPromotions();
      setPromotions(data);
    } catch (error) {
      console.error('Error fetching promotions:', error);
      toast.error('Failed to load promotions');
    } finally {
      setLoading(false);
    }
  };

  const handleView = (promotionId: string) => {
    router.push(`/dashboard/promotions/view/${promotionId}`);
  };

  const handleEdit = (promotionId: string) => {
    router.push(`/dashboard/promotions/edit/${promotionId}`);
  };

  const { ask, dialog } = useConfirm();

  const handleDelete = async (promotionId: string) => {
    if (await ask({ title: 'Delete?', description: 'Are you sure you want to delete this promotion?', confirmLabel: 'Delete', destructive: true })) {
      try {
        setPromotions(prev => prev.filter(promotion => promotion.id !== promotionId));
        toast.success('Promotion deleted successfully');
      } catch (error) {
        console.error('Error deleting promotion:', error);
        toast.error('Failed to delete promotion');
      }
    }
  };

  const filteredPromotions = promotions.filter(promotion =>
    promotion.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    promotion.description?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const formatCurrency = (amount: number) => {
    return formatAmount(amount);
  };

  const getPromotionTypeLabel = (type: string) => {
    switch (type) {
      case 'percentage_discount': return 'Percentage Discount';
      case 'fixed_amount_discount': return 'Fixed Amount Discount';
      case 'buy_x_get_y_free': return 'Buy X Get Y Free';
      case 'combo_offer': return 'Combo Offer';
      case 'bundle_discount': return 'Bundle Discount';
      case 'PERCENTAGE': return 'Percentage Discount';
      case 'FIXED': return 'Fixed Amount Discount';
      case 'BOGO': return 'Buy X Get Y Free';
      case 'SLAB': return 'Volume / Slab Discount';
      case 'BUNDLE': return 'Bundle Price';
      default: return type;
    }
  };

  const getPromotionValue = (promotion: Promotion) => {
    const rc = (promotion as any).rule?.ruleConfig;
    const t = String(promotion.type);
    if (t === 'SLAB' && rc?.tiers?.length) {
      return rc.tiers.map((t: any) => `${rc.basis === 'AMOUNT' ? formatCurrency(t.min) : `${t.min} units`}: ${t.discountPercent}%`).join(' · ');
    }
    if (t === 'BUNDLE' && rc?.bundleItems?.length) {
      return `${rc.bundleItems.length} products for ${formatCurrency(rc.bundlePrice)} per set`;
    }
    switch (promotion.type) {
      case 'percentage_discount':
        return `${promotion.value}% OFF`;
      case 'fixed_amount_discount':
        return `${formatCurrency(promotion.value)} OFF`;
      case 'buy_x_get_y_free':
        return `Buy ${promotion.value} Get 1 Free`;
      default:
        return promotion.value.toString();
    }
  };

  const isPromotionActive = (promotion: Promotion) => {
    const now = new Date();
    const startDate = new Date(promotion.start_date);
    const endDate = new Date(promotion.end_date);
    return promotion.is_active && now >= startDate && now <= endDate;
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="space-y-4">
          {[...Array(4)].map((_, i) => (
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
          <h1 className="text-3xl font-bold text-foreground">Promotions</h1>
          <p className="text-muted-foreground mt-1">Create and manage promotional offers</p>
        </div>
        <Button
          className="flex items-center gap-2"
          onClick={() => router.push('/dashboard/promotions/add')}
        >
          <Plus className="h-4 w-4" />
          Create Promotion
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search promotions..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredPromotions.length} promotions
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredPromotions.map((promotion) => (
          <Card key={promotion.id} className="hover:shadow-lg transition-shadow">
            <CardHeader className="pb-4">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Gift className="h-5 w-5 text-orange-600" />
                    {promotion.name}
                    {isPromotionActive(promotion) && (
                      <Badge className="bg-green-100 text-green-800 ml-2">Active</Badge>
                    )}
                  </CardTitle>
                  <CardDescription className="flex items-center gap-4 mt-2">
                    <span className="flex items-center gap-1">
                      <Tag className="h-3 w-3" />
                      {getPromotionTypeLabel(promotion.type)}
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {formatDate(promotion.start_date)} - {formatDate(promotion.end_date)}
                    </span>
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => handleView(promotion.id)}>
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => handleEdit(promotion.id)}>
                    <Edit className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-600 hover:text-red-700"
                    onClick={() => handleDelete(promotion.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">Discount Value</p>
                  <p className="text-lg font-semibold text-orange-600 flex items-center gap-1 mt-1">
                    <Percent className="h-4 w-4" />
                    {getPromotionValue(promotion)}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Scope</p>
                  <Badge variant="outline" className="mt-1 capitalize">
                    {promotion.scope.replace('_', ' ')}
                  </Badge>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Min Order Value</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    {promotion.min_order_value ? formatCurrency(promotion.min_order_value) : 'No minimum'}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Status</p>
                  <Badge
                    variant={isPromotionActive(promotion) ? "default" : "secondary"}
                    className={`mt-1 ${isPromotionActive(promotion) ? 'bg-green-100 text-green-800' : 'bg-muted/50 text-foreground'}`}
                  >
                    {isPromotionActive(promotion) ? 'Active' : 'Inactive'}
                  </Badge>
                </div>
              </div>
              {promotion.description && (
                <div className="mt-4 pt-4 border-t">
                  <p className="text-sm font-medium text-foreground">Description</p>
                  <p className="text-sm text-muted-foreground mt-1">{promotion.description}</p>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredPromotions.length === 0 && (
        <div className="text-center py-12">
          <Tag className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No promotions found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by creating your first promotion.'}
          </p>
          <Button onClick={() => router.push('/dashboard/promotions/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Create Promotion
          </Button>
        </div>
      )}
    </div>
  );
}