'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api';
import { TargetLinesEditor } from './TargetLinesEditor';
import { useCurrency } from '@/components/providers/currency-provider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Target,
  Plus,
  Search,
  Edit,
  Eye,
  Calendar,
  User,
  DollarSign,
  TrendingUp,
  Award,
  Percent
} from 'lucide-react';

interface SalesTarget {
  id: string;
  salesman_id: string;
  salesman_name: string;
  target_period_month: number;
  target_period_year: number;
  sales_target_amount: number;
  collection_target_amount: number;
  sales_commission_rate_percentage?: number;
  collection_commission_rate_percentage?: number;
  notes?: string;
  actual_sales?: number;
  actual_collections?: number;
  sales_achievement_percentage?: number;
  collection_achievement_percentage?: number;
}

export default function SalesTargetsPage() {
  const router = useRouter();
  const { formatAmount } = useCurrency();
  const [salesTargets, setSalesTargets] = useState<SalesTarget[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [openLines, setOpenLines] = useState<string | null>(null);

  const fetchTargets = async () => {
    try {
      setLoading(true);
      const data = await apiClient.getSalesTargets();
      setSalesTargets(data);
    } catch (error) {
      console.error('Failed to fetch sales targets:', error);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { fetchTargets(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredTargets = salesTargets.filter(target =>
    target.salesman_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    `${target.target_period_month}/${target.target_period_year}`.includes(searchTerm)
  );

  const formatCurrency = (amount: number) => {
    return formatAmount(amount);
  };

  const getMonthName = (month: number) => {
    const months = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    return months[month - 1];
  };

  const getAchievementColor = (percentage?: number) => {
    if (!percentage) return 'bg-muted/50 text-foreground';
    if (percentage >= 100) return 'bg-green-100 text-green-800';
    if (percentage >= 80) return 'bg-yellow-100 text-yellow-800';
    return 'bg-red-100 text-red-800';
  };

  const getAchievementIcon = (percentage?: number) => {
    if (!percentage) return Target;
    if (percentage >= 100) return Award;
    if (percentage >= 80) return TrendingUp;
    return Target;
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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Sales Targets</h1>
          <p className="text-muted-foreground mt-1">Set and track sales performance targets</p>
        </div>
        <Button
          className="flex items-center gap-2"
          onClick={() => router.push('/dashboard/sales-targets/add')}
        >
          <Plus className="h-4 w-4" />
          Set Target
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search sales targets..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredTargets.length} targets
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredTargets.map((target) => {
          const SalesIcon = getAchievementIcon(target.sales_achievement_percentage);
          const CollectionIcon = getAchievementIcon(target.collection_achievement_percentage);

          return (
            <Card key={target.id} className="hover:shadow-lg transition-shadow">
              <CardHeader className="pb-4">
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Target className="h-5 w-5 text-blue-600" />
                      {getMonthName(target.target_period_month)} {target.target_period_year} Target
                    </CardTitle>
                    <CardDescription className="flex items-center gap-4 mt-2">
                      <span className="flex items-center gap-1">
                        <User className="h-3 w-3" />
                        {target.salesman_name}
                      </span>
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {getMonthName(target.target_period_month)} {target.target_period_year}
                      </span>
                    </CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="ghost" size="sm" title="Customer and item targets" onClick={() => setOpenLines(openLines === target.id ? null : target.id)}>
                      <Edit className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Sales Target Section */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <SalesIcon className="h-5 w-5 text-blue-600" />
                      <h3 className="font-semibold text-foreground">Sales Target</h3>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-sm font-medium text-foreground">Target</p>
                        <p className="text-lg font-semibold text-blue-600 flex items-center gap-1 mt-1">
                          <DollarSign className="h-4 w-4" />
                          {formatCurrency(target.sales_target_amount)}
                        </p>
                      </div>
                      <div>
                        <p className="text-sm font-medium text-foreground">Actual</p>
                        <p className="text-lg font-semibold text-green-600 flex items-center gap-1 mt-1">
                          <DollarSign className="h-4 w-4" />
                          {target.actual_sales ? formatCurrency(target.actual_sales) : 'N/A'}
                        </p>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-sm font-medium text-foreground">Achievement</p>
                        <Badge className={getAchievementColor(target.sales_achievement_percentage)}>
                          {target.sales_achievement_percentage ? `${target.sales_achievement_percentage}%` : 'N/A'}
                        </Badge>
                      </div>
                      {target.sales_achievement_percentage && (
                        <div className="w-full bg-muted rounded-full h-2">
                          <div
                            className={`h-2 rounded-full ${target.sales_achievement_percentage >= 100 ? 'bg-green-500' :
                              target.sales_achievement_percentage >= 80 ? 'bg-yellow-500' : 'bg-red-500'
                              }`}
                            style={{ width: `${Math.min(target.sales_achievement_percentage, 100)}%` }}
                          ></div>
                        </div>
                      )}
                    </div>

                    {target.sales_commission_rate_percentage && (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Percent className="h-4 w-4" />
                        Commission: {target.sales_commission_rate_percentage}%
                      </div>
                    )}
                  </div>

                  {/* Collection Target Section */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <CollectionIcon className="h-5 w-5 text-green-600" />
                      <h3 className="font-semibold text-foreground">Collection Target</h3>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-sm font-medium text-foreground">Target</p>
                        <p className="text-lg font-semibold text-blue-600 flex items-center gap-1 mt-1">
                          <DollarSign className="h-4 w-4" />
                          {formatCurrency(target.collection_target_amount)}
                        </p>
                      </div>
                      <div>
                        <p className="text-sm font-medium text-foreground">Actual</p>
                        <p className="text-lg font-semibold text-green-600 flex items-center gap-1 mt-1">
                          <DollarSign className="h-4 w-4" />
                          {target.actual_collections ? formatCurrency(target.actual_collections) : 'N/A'}
                        </p>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-sm font-medium text-foreground">Achievement</p>
                        <Badge className={getAchievementColor(target.collection_achievement_percentage)}>
                          {target.collection_achievement_percentage ? `${target.collection_achievement_percentage}%` : 'N/A'}
                        </Badge>
                      </div>
                      {target.collection_achievement_percentage && (
                        <div className="w-full bg-muted rounded-full h-2">
                          <div
                            className={`h-2 rounded-full ${target.collection_achievement_percentage >= 100 ? 'bg-green-500' :
                              target.collection_achievement_percentage >= 80 ? 'bg-yellow-500' : 'bg-red-500'
                              }`}
                            style={{ width: `${Math.min(target.collection_achievement_percentage, 100)}%` }}
                          ></div>
                        </div>
                      )}
                    </div>

                    {target.collection_commission_rate_percentage && (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Percent className="h-4 w-4" />
                        Commission: {target.collection_commission_rate_percentage}%
                      </div>
                    )}
                  </div>
                </div>

                {target.notes && (
                  <div className="mt-6 pt-4 border-t">
                    <p className="text-sm font-medium text-foreground">Notes</p>
                    <p className="text-sm text-muted-foreground mt-1">{target.notes}</p>
                  </div>
                )}
              </CardContent>
              {openLines === target.id && (
                <CardContent><TargetLinesEditor targetId={target.id} onSaved={fetchTargets} /></CardContent>
              )}
            </Card>
          );
        })}
      </div>

      {filteredTargets.length === 0 && (
        <div className="text-center py-12">
          <Target className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No sales targets found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by setting sales targets for your team.'}
          </p>
          <Button onClick={() => router.push('/dashboard/sales-targets/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Set Target
          </Button>
        </div>
      )}
    </div>
  );
}