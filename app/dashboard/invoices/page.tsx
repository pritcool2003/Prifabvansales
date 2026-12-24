'use client';

import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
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
  CreditCard,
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

const STATUS_TABS = ['all', 'OPEN', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'] as const;

const getStatusBadgeClass = (status: string) => {
  switch (status) {
    case 'PAID': return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'OPEN': return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'PARTIALLY_PAID': return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'CANCELLED': return 'bg-red-500/15 text-red-300 border-red-500/30';
    default: return 'bg-muted text-muted-foreground border-border';
  }
};

export default function InvoicesPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { formatAmount } = useCurrency();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const isSalesman = user?.role?.toLowerCase() === 'salesman';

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

  const filteredInvoices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return invoices.filter(invoice => {
      if (statusFilter !== 'all' && invoice.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (invoice.invoice_no || '').toLowerCase().includes(q) ||
        (invoice.customer_name || '').toLowerCase().includes(q) ||
        (invoice.order_number || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, searchTerm, statusFilter]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: invoices.length };
    for (const inv of invoices) {
      counts[inv.status] = (counts[inv.status] || 0) + 1;
    }
    return counts;
  }, [invoices]);

  const formatDate = (dateString?: string) => {
    if (!dateString) return '—';
    return new Date(dateString).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold text-foreground tracking-tight">Invoices</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Manage customer tax invoices and payment status</p>
        </div>
        {!isSalesman && (
          <Button
            size="sm"
            className="bg-primary hover:bg-[#0D6B63] text-primary-foreground"
            onClick={() => router.push('/dashboard/orders')}
          >
            <Plus className="h-4 w-4 mr-1.5" />
            Create from Order
          </Button>
        )}
      </div>

      {/* Filters toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
          {STATUS_TABS.map(tab => {
            const active = statusFilter === tab;
            const count = statusCounts[tab] || 0;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-secondary text-foreground border border-border'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60 border border-transparent'
                }`}
              >
                {tab === 'all' ? 'All' : tab.toLowerCase().replace('_', ' ')}
                <span className="ml-1.5 text-[11px] tabular-nums opacity-70">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search invoice #, order #, customer..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9 h-9 bg-card border-border text-sm"
          />
        </div>
      </div>

      {/* Data table */}
      <div className="rounded-lg border border-border bg-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="px-3 py-3 whitespace-nowrap">Invoice #</th>
                <th className="px-3 py-3">Customer</th>
                <th className="px-3 py-3 whitespace-nowrap hidden 2xl:table-cell">Order #</th>
                <th className="px-3 py-3 whitespace-nowrap">Date</th>
                <th className="px-3 py-3 whitespace-nowrap">Status</th>
                <th className="px-3 py-3 text-right whitespace-nowrap hidden 2xl:table-cell">Subtotal</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">VAT (5%)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Total</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading && (
                [...Array(5)].map((_, i) => (
                  <tr key={i}>
                    <td colSpan={9} className="px-3 py-3.5">
                      <div className="h-4 bg-muted rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              )}

              {!loading && filteredInvoices.map((invoice) => (
                <tr
                  key={invoice.id}
                  className="hover:bg-muted/30 transition-colors cursor-pointer"
                  onClick={() => router.push(`/dashboard/invoices/${invoice.id}`)}
                >
                  <td className="px-3 py-3 font-medium text-foreground whitespace-nowrap tabular-nums">
                    {invoice.invoice_no}
                  </td>
                  <td className="px-3 py-3 text-foreground">
                    <div className="max-w-[180px] truncate">{invoice.customer_name}</div>
                  </td>
                  <td className="px-3 py-3 text-muted-foreground whitespace-nowrap tabular-nums hidden 2xl:table-cell">
                    {invoice.order_number || '—'}
                  </td>
                  <td className="px-3 py-3 text-muted-foreground whitespace-nowrap tabular-nums">
                    {formatDate(invoice.created_at)}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    {!isSalesman ? (
                      <Select
                        value={invoice.status}
                        onValueChange={(value) => handleStatusChange(invoice.id, value)}
                      >
                        <SelectTrigger className="h-7 w-[128px] text-xs bg-background border-border">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="OPEN">Open</SelectItem>
                          <SelectItem value="PARTIALLY_PAID">Partially paid</SelectItem>
                          <SelectItem value="PAID">Paid</SelectItem>
                          <SelectItem value="CANCELLED">Cancelled</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : (
                      <Badge variant="outline" className={`font-medium text-[11px] ${getStatusBadgeClass(invoice.status)}`}>
                        {invoice.status.replace('_', ' ')}
                      </Badge>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right text-muted-foreground whitespace-nowrap tabular-nums hidden 2xl:table-cell">
                    {formatAmount(invoice.subtotal)}
                  </td>
                  <td className="px-3 py-3 text-right text-muted-foreground whitespace-nowrap tabular-nums">
                    {formatAmount(invoice.tax_total)}
                  </td>
                  <td className="px-3 py-3 text-right font-medium text-foreground whitespace-nowrap tabular-nums">
                    {formatAmount(invoice.grand_total)}
                  </td>
                  <td className="px-3 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="inline-flex items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        title="View invoice"
                        onClick={() => router.push(`/dashboard/invoices/${invoice.id}`)}
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        title="Print invoice"
                        onClick={() => router.push(`/dashboard/invoices/${invoice.id}/print`)}
                      >
                        <Printer className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        title="Download PDF"
                        onClick={() => window.open(`/api/invoices/${invoice.id}/pdf`, '_blank')}
                      >
                        <FileDown className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        title="Email invoice"
                        onClick={() => emailInvoice(invoice.id)}
                      >
                        <Mail className="h-4 w-4" />
                      </Button>
                      {!isSalesman && invoice.status === 'OPEN' && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-teal-400"
                          title="Record payment"
                          onClick={() => router.push(`/dashboard/collections/add?invoice_id=${invoice.id}`)}
                        >
                          <CreditCard className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {!loading && filteredInvoices.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-14 text-center">
                    <FileText className="h-9 w-9 text-muted-foreground/50 mx-auto mb-3" />
                    <p className="text-sm font-medium text-foreground">No invoices found</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {searchTerm || statusFilter !== 'all'
                        ? 'Try adjusting your search or status filter.'
                        : 'Invoices will appear here when generated from orders.'}
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
