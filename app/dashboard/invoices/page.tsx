'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  FileText,
  Plus,
  Search,
  Eye,
  Printer,
  FileDown,
  Mail,
  Calendar,
  User,
  DollarSign,
  CreditCard
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';
import { useCurrency } from '@/components/providers/currency-provider';
import { useAuth } from '@/components/providers/auth-provider';

interface Invoice {
  id: string;
  invoice_no: string;
  order_id: string;
  customer_name: string;
  order_number: string;
  subtotal: number;
  tax_total: number;
  grand_total: number;
  status: 'OPEN' | 'PAID' | 'CANCELLED';
  created_at: string;
}

const normalizeInvoice = (inv: any): Invoice => ({
  ...inv,
  invoice_no: inv?.invoice_no || inv?.invoiceNo || '',
  order_id: inv?.order_id || inv?.orderId || '',
  customer_name: inv?.customer_name || inv?.order?.customer?.name || 'Unknown customer',
  order_number: inv?.order_number || inv?.order?.orderNumber || '',
  subtotal: Number(inv?.subtotal ?? 0),
  tax_total: Number(inv?.tax_total ?? inv?.taxTotal ?? 0),
  grand_total: Number(inv?.grand_total ?? inv?.grandTotal ?? 0),
  status: inv?.status || 'OPEN',
  created_at: inv?.created_at || inv?.createdAt || '',
});

export default function InvoicesPage() {
  const router = useRouter();
  const emailInvoice = async (id: string) => {
    const to = window.prompt('Send to (leave empty to use the customer email)') ?? null;
    if (to === null) return;
    try {
      const r: any = await apiClient.request(`/api/invoices/${id}/email`, { method: 'POST', body: JSON.stringify(to.trim() ? { to: to.trim() } : {}) });
      if (r.status === 'SENT') toast.success(`Invoice emailed to ${r.recipient}`);
      else if (r.status === 'SKIPPED') toast.warning(`Not sent: ${r.error}`);
      else toast.error(`Email failed: ${r.error}`);
    } catch (e: any) { toast.error(e?.message || 'Email failed'); }
  };
  const { user } = useAuth();
  const { formatAmount } = useCurrency();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  useEffect(() => {
    fetchInvoices();
  }, []);

  const fetchInvoices = async () => {
    try {
      const data = await apiClient.getInvoices();
      const list = Array.isArray(data) ? data : (Array.isArray(data?.invoices) ? data.invoices : []);
      setInvoices(list.map(normalizeInvoice));
    } catch (error: any) {
      toast.error(error.message || 'Failed to load invoices');
    } finally {
      setLoading(false);
    }
  };

  const handleStatusChange = async (invoiceId: string, newStatus: string) => {
    try {
      await apiClient.updateInvoiceStatus(invoiceId, newStatus);
      setInvoices(prev => prev.map(inv =>
        inv.id === invoiceId ? { ...inv, status: newStatus as any } : inv
      ));
      toast.success('Invoice status updated');
    } catch (error: any) {
      toast.error(error.message || 'Failed to update status');
    }
  };

  const filteredInvoices = invoices.filter(invoice => {
    const q = searchTerm.toLowerCase();
    const matchesSearch = (invoice.invoice_no || '').toLowerCase().includes(q) ||
      (invoice.customer_name || '').toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'all' || invoice.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'PAID': return 'bg-green-100 text-green-800';
      case 'OPEN': return 'bg-yellow-100 text-yellow-800';
      case 'CANCELLED': return 'bg-red-100 text-red-800';
      default: return 'bg-muted/50 text-foreground';
    }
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
          <h1 className="text-3xl font-bold text-slate-100">Invoices</h1>
          <p className="text-slate-400 mt-1">Manage customer invoices and payments</p>
        </div>
        {user?.role !== 'salesman' && (
          <Button
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white"
            onClick={() => router.push('/dashboard/orders')}
          >
            <Plus className="h-4 w-4" />
            Create from Order
          </Button>
        )}
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400 h-4 w-4" />
          <Input
            placeholder="Search invoices..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10 bg-slate-900/50 border-slate-800 text-slate-100 placeholder:text-slate-500 focus:ring-blue-500/20"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40 bg-slate-900/50 border-slate-800 text-slate-100">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="bg-slate-900 border-slate-800 text-slate-100">
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="OPEN">Open</SelectItem>
            <SelectItem value="PAID">Paid</SelectItem>
            <SelectItem value="CANCELLED">Cancelled</SelectItem>
          </SelectContent>
        </Select>
        <Badge variant="secondary" className="text-sm bg-slate-800 text-slate-300">
          {filteredInvoices.length} invoices
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredInvoices.map((invoice) => (
          <Card key={invoice.id} className="glass-card hover:shadow-lg transition-all duration-200 border-slate-800/50">
            <CardHeader className="pb-4">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2 text-slate-100">
                    <FileText className="h-5 w-5 text-blue-500" />
                    {invoice.invoice_no}
                  </CardTitle>
                  <CardDescription className="flex items-center gap-4 mt-2 text-slate-400">
                    <span className="flex items-center gap-1">
                      <User className="h-3 w-3" />
                      {invoice.customer_name}
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {formatDate(invoice.created_at)}
                    </span>
                    <span className="text-xs text-slate-500">
                      Order: {invoice.order_number}
                    </span>
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => router.push(`/dashboard/invoices/${invoice.id}`)}
                    className="text-slate-400 hover:text-blue-400 hover:bg-blue-500/10"
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => router.push(`/dashboard/invoices/${invoice.id}/print`)}
                    className="text-slate-400 hover:text-blue-400 hover:bg-blue-500/10"
                  >
                    <Printer className="h-4 w-4" />
                  </Button>
                  {/* competitor coverage: tax invoice PDF and email to the customer */}
                  <Button variant="ghost" size="sm" title="Download PDF" onClick={() => window.open(`/api/invoices/${invoice.id}/pdf`, '_blank')} className="text-slate-400 hover:text-blue-400 hover:bg-blue-500/10">
                    <FileDown className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" title="Email invoice" onClick={() => emailInvoice(invoice.id)} className="text-slate-400 hover:text-blue-400 hover:bg-blue-500/10">
                    <Mail className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <p className="text-sm font-medium text-slate-400">Status</p>
                  {user?.role !== 'salesman' ? (
                    <Select
                      value={invoice.status}
                      onValueChange={(value) => handleStatusChange(invoice.id, value)}
                    >
                      <SelectTrigger className="mt-1 bg-slate-900/50 border-slate-800 text-slate-100">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-slate-900 border-slate-800 text-slate-100">
                        <SelectItem value="OPEN">Open</SelectItem>
                        <SelectItem value="PAID">Paid</SelectItem>
                        <SelectItem value="CANCELLED">Cancelled</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : (
                    <Badge className={`mt-1 ${getStatusColor(invoice.status)}`}>
                      {invoice.status}
                    </Badge>
                  )}
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-400">Subtotal</p>
                  <p className="text-lg font-semibold text-blue-400 flex items-center gap-1 mt-1">
                    <DollarSign className="h-4 w-4" />
                    {formatAmount(invoice.subtotal)}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-400">Tax (5%)</p>
                  <p className="text-sm text-slate-300 mt-1">
                    {formatAmount(invoice.tax_total)}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-400">Grand Total</p>
                  <p className="text-lg font-semibold text-green-400 flex items-center gap-1 mt-1">
                    <DollarSign className="h-4 w-4" />
                    {formatAmount(invoice.grand_total)}
                  </p>
                </div>
              </div>

              {user?.role !== 'salesman' && invoice.status === 'OPEN' && (
                <div className="flex gap-2 mt-4 pt-4 border-t border-slate-800/50">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => router.push(`/dashboard/collections/add?invoice_id=${invoice.id}`)}
                    className="border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white"
                  >
                    <CreditCard className="h-4 w-4 mr-1" />
                    Record Payment
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => router.push(`/dashboard/deliveries/add?invoice_id=${invoice.id}`)}
                    className="border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white"
                  >
                    Schedule Delivery
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredInvoices.length === 0 && (
        <div className="text-center py-12">
          <FileText className="h-12 w-12 text-slate-600 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-slate-200 mb-2">No invoices found</h3>
          <p className="text-slate-400 mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Invoices will appear here when generated from orders.'}
          </p>
        </div>
      )}
    </div>
  );
}