'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Package, Search, Truck, Plus, RefreshCw } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function VanStockPage() {
  const router = useRouter();
  const [stocks, setStocks] = useState<any[]>([]);
  const [salesmen, setSalesmen] = useState<any[]>([]);
  const [selectedSalesman, setSelectedSalesman] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      const [stockData, usersData] = await Promise.all([
        apiClient.request('/api/van-stock'),
        apiClient.request('/api/users?role=SALESMAN').catch(() => []) // a salesman sees only his own van
      ]);
      setStocks(stockData);
      setSalesmen(usersData);
    } catch (error) {
      console.error('Error fetching data:', error);
      toast.error('Failed to load van stock data');
    } finally {
      setLoading(false);
    }
  };

  const filteredStocks = stocks.filter(stock => {
    const matchesSearch = stock.product.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      stock.product.itemCode?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesSalesman = selectedSalesman === 'ALL' || stock.salesmanId === selectedSalesman;
    return matchesSearch && matchesSalesman;
  });

  if (loading) return <div className="p-6">Loading...</div>;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Van Stock Management</h1>
          <p className="text-muted-foreground mt-1">Monitor and manage stock in vans</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => router.push('/dashboard/van-stock/load-requests')}>
            <Truck className="h-4 w-4 mr-2" />
            Load Requests
          </Button>
          <Button onClick={() => router.push('/dashboard/van-stock/load-requests/add')}>
            <Plus className="h-4 w-4 mr-2" />
            New Load Request
          </Button>
        </div>
      </div>

      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search products..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Select value={selectedSalesman} onValueChange={setSelectedSalesman}>
          <SelectTrigger className="w-64">
            <SelectValue placeholder="Filter by Salesman" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Salesmen</SelectItem>
            {salesmen.map(s => (
              <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {filteredStocks.map((stock) => (
          <Card key={stock.id} className="hover:shadow-md transition-shadow">
            <CardHeader className="pb-2">
              <div className="flex justify-between items-start">
                <CardTitle className="text-base font-medium line-clamp-1" title={stock.product.name}>
                  {stock.product.name}
                </CardTitle>
                <Package className="h-4 w-4 text-muted-foreground" />
              </div>
              <p className="text-xs text-muted-foreground">{stock.product.itemCode}</p>
            </CardHeader>
            <CardContent>
              <div className="flex justify-between items-end">
                <div>
                  <p className="text-2xl font-bold">{stock.quantity}</p>
                  <p className="text-xs text-muted-foreground">Current Stock</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-medium">{stock.salesman.name}</p>
                  <p className="text-xs text-muted-foreground">Salesman</p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredStocks.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Package className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-muted-foreground">No stock found matching criteria</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}