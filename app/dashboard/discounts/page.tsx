'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Percent,
  Plus,
  Search,
  Edit,
  Trash2,
  DollarSign,
  Target,
  Eye
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-dialog';

interface Discount {
  id: string;
  name: string;
  type: 'flat_amount' | 'percentage';
  value: number;
  applicable_level: 'item_level' | 'order_level';
  min_value?: number;
  is_active: boolean;
  description?: string;
}

export default function DiscountsPage() {
  const router = useRouter();
  const { formatAmount } = useCurrency();
  const [discounts, setDiscounts] = useState<Discount[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    fetchDiscounts();
  }, []);

  const fetchDiscounts = async () => {
    try {
      setLoading(true);
      const data = await apiClient.getDiscounts();
      setDiscounts(data);
    } catch (error) {
      console.error('Error fetching discounts:', error);
      toast.error('Failed to load discounts');
    } finally {
      setLoading(false);
    }
  };

  const handleView = (discountId: string) => {
    router.push(`/dashboard/discounts/view/${discountId}`);
  };

  const handleEdit = (discountId: string) => {
    router.push(`/dashboard/discounts/edit/${discountId}`);
  };

  const { ask, dialog } = useConfirm();

  const handleDelete = async (discountId: string) => {
    if (await ask({ title: 'Delete?', description: 'Are you sure you want to delete this discount?', confirmLabel: 'Delete', destructive: true })) {
      try {
        setDiscounts(prev => prev.filter(discount => discount.id !== discountId));
        toast.success('Discount deleted successfully');
      } catch (error) {
        console.error('Error deleting discount:', error);
        toast.error('Failed to delete discount');
      }
    }
  };

  const filteredDiscounts = discounts.filter(discount =>
    discount.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    discount.description?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatCurrency = (amount: number) => {
    return formatAmount(amount);
  };

  const getDiscountValue = (discount: Discount) => {
    return discount.type === 'percentage'
      ? `${discount.value}%`
      : formatCurrency(discount.value);
  };

  const getDiscountTypeIcon = (type: string) => {
    return type === 'percentage' ? Percent : DollarSign;
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <div className="h-4 bg-muted rounded animate-pulse mb-2"></div>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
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
      {dialog}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Discounts</h1>
          <p className="text-muted-foreground mt-1">Manage discount rules and policies</p>
        </div>
        <Button
          className="flex items-center gap-2"
          onClick={() => router.push('/dashboard/discounts/add')}
        >
          <Plus className="h-4 w-4" />
          Create Discount
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search discounts..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredDiscounts.length} discounts
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredDiscounts.map((discount) => {
          const TypeIcon = getDiscountTypeIcon(discount.type);

          return (
            <Card key={discount.id} className="hover:shadow-lg transition-shadow">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${discount.is_active ? 'bg-green-100' : 'bg-muted/50'
                      }`}>
                      <TypeIcon className={`h-5 w-5 ${discount.is_active ? 'text-green-600' : 'text-muted-foreground'
                        }`} />
                    </div>
                    <div>
                      <CardTitle className="text-lg">{discount.name}</CardTitle>
                      <CardDescription className="text-sm">
                        {discount.type === 'percentage' ? 'Percentage' : 'Fixed Amount'}
                      </CardDescription>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" onClick={() => handleView(discount.id)}>
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => handleEdit(discount.id)}>
                      <Edit className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-600 hover:text-red-700"
                      onClick={() => handleDelete(discount.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-foreground">Discount Value</p>
                    <p className="text-2xl font-bold text-green-600">
                      {getDiscountValue(discount)}
                    </p>
                  </div>
                  <Badge
                    variant={discount.is_active ? "default" : "secondary"}
                    className={discount.is_active ? 'bg-green-100 text-green-800' : 'bg-muted/50 text-foreground'}
                  >
                    {discount.is_active ? 'Active' : 'Inactive'}
                  </Badge>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Target className="h-4 w-4" />
                    {discount.applicable_level === 'order_level' ? 'Order Level' : 'Item Level'}
                  </div>

                  {discount.min_value && (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <DollarSign className="h-4 w-4" />
                      Min value: {formatCurrency(discount.min_value)}
                    </div>
                  )}
                </div>

                {discount.description && (
                  <p className="text-sm text-muted-foreground pt-2 border-t">
                    {discount.description}
                  </p>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {filteredDiscounts.length === 0 && (
        <div className="text-center py-12">
          <Percent className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No discounts found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by creating your first discount rule.'}
          </p>
          <Button onClick={() => router.push('/dashboard/discounts/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Create Discount
          </Button>
        </div>
      )}
    </div>
  );
}