'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Banknote, Search, Plus, CreditCard, Calendar, FileText } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function CollectionsPage() {
  const router = useRouter();
  const [collections, setCollections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [methodFilter, setMethodFilter] = useState('ALL');

  useEffect(() => {
    fetchCollections();
  }, []);

  const fetchCollections = async () => {
    try {
      const data = await apiClient.request('/api/collections');
      setCollections(data);
    } catch (error) {
      console.error('Error fetching collections:', error);
      toast.error('Failed to load collections');
    } finally {
      setLoading(false);
    }
  };

  const filteredCollections = collections.filter(col => {
    const matchesSearch = col.receiptNo.toLowerCase().includes(searchTerm.toLowerCase()) ||
      col.customer.name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesMethod = methodFilter === 'ALL' || col.method === methodFilter;
    return matchesSearch && matchesMethod;
  });

  const getMethodBadge = (method: string) => {
    const variants: Record<string, { variant: any; icon: any; label: string }> = {
      CASH: { variant: 'default', icon: Banknote, label: 'Cash' },
      CHEQUE: { variant: 'secondary', icon: FileText, label: 'Cheque' },
      CARD: { variant: 'outline', icon: CreditCard, label: 'Card' },
      BANK_TRANSFER: { variant: 'outline', icon: Banknote, label: 'Transfer' },
    };
    const config = variants[method] || variants.CASH;
    const Icon = config.icon;
    return (
      <Badge variant={config.variant} className="flex items-center gap-1">
        <Icon className="h-3 w-3" />
        {config.label}
      </Badge>
    );
  };

  if (loading) {
    return <div className="p-6">Loading...</div>;
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Collections</h1>
          <p className="text-muted-foreground mt-1">Manage payments and receipts</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => router.push('/dashboard/collections/pdc')}>
            <Calendar className="h-4 w-4 mr-2" />
            PDC Tracker
          </Button>
          <Button onClick={() => router.push('/dashboard/collections/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Record Collection
          </Button>
        </div>
      </div>

      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search by receipt number or customer..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Select value={methodFilter} onValueChange={setMethodFilter}>
          <SelectTrigger className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Methods</SelectItem>
            <SelectItem value="CASH">Cash</SelectItem>
            <SelectItem value="CHEQUE">Cheque</SelectItem>
            <SelectItem value="CARD">Card</SelectItem>
            <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredCollections.map((col) => (
          <Card key={col.id} className="hover:shadow-lg transition-shadow">
            <CardHeader>
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg">{col.receiptNo}</CardTitle>
                  <p className="text-sm text-muted-foreground mt-1">{col.customer.name}</p>
                </div>
                {getMethodBadge(col.method)}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Amount:</span>
                <span className="font-semibold text-lg">AED {Number(col.amount).toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Date:</span>
                <span>{new Date(col.collectedAt).toLocaleDateString()}</span>
              </div>
              {col.invoice && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Invoice:</span>
                  <span>{col.invoice.invoiceNo}</span>
                </div>
              )}
              {col.refNo && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Ref No:</span>
                  <span>{col.refNo}</span>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredCollections.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Banknote className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-muted-foreground">No collections found</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}