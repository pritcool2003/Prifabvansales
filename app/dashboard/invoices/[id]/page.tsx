'use client';

import { useConfirm } from '@/components/confirm-dialog';
import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  FileText,
  ArrowLeft,
  Printer,
  Calendar,
  User,
  DollarSign,
  Package,
  CreditCard,
  Truck,
  QrCode
} from 'lucide-react';

import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useCurrency } from '@/components/providers/currency-provider';
import { useAuth } from '@/components/providers/auth-provider';

interface InvoiceDetail {
  id: string;
  invoice_no: string;
  order_id: string;
  order_number: string;
  customer_name: string;
  customer_address: string;
  customer_phone: string;
  customer_email: string;
  subtotal: number;
  tax_total: number;
  grand_total: number;
  status: 'OPEN' | 'PAID' | 'CANCELLED';
  created_at: string;
  items: Array<{
    id: string;
    product_name: string;
    sku: string;
    qty: number;
    price: number;
    discount: number;
    tax: number;
    total: number;
  }>;
  eInvoiceLog?: {
    uuid: string;
    hash: string;
    status: string;
  };
}

const normalizeInvoiceDetail = (inv: any): InvoiceDetail => ({
  id: inv?.id || '',
  invoice_no: inv?.invoice_no || inv?.invoiceNo || '',
  order_id: inv?.order_id || inv?.orderId || '',
  order_number: inv?.order_number || inv?.order?.orderNumber || '',
  customer_name: inv?.customer_name || inv?.order?.customer?.name || 'Unknown customer',
  customer_address: inv?.customer_address || inv?.order?.customer?.address || '',
  customer_phone: inv?.customer_phone || inv?.order?.customer?.phone || '',
  customer_email: inv?.customer_email || inv?.order?.customer?.email || '',
  subtotal: Number(inv?.subtotal ?? 0),
  tax_total: Number(inv?.tax_total ?? inv?.taxTotal ?? 0),
  grand_total: Number(inv?.grand_total ?? inv?.grandTotal ?? 0),
  status: inv?.status || 'OPEN',
  created_at: inv?.created_at || inv?.createdAt || '',
  items: Array.isArray(inv?.items)
    ? inv.items.map((item: any) => ({
        id: item?.id || `${item?.productId || item?.sku || Math.random()}`,
        product_name: item?.product_name || item?.product?.name || 'Item',
        sku: item?.sku || item?.product?.sku || item?.product?.itemCode || '—',
        qty: Number(item?.qty ?? item?.quantity ?? 0),
        price: Number(item?.price ?? item?.unitPrice ?? 0),
        discount: Number(item?.discount ?? 0),
        tax: Number(item?.tax ?? item?.taxAmount ?? 0),
        total: Number(item?.total ?? item?.lineTotal ?? 0),
      }))
    : [],
  eInvoiceLog: inv?.eInvoiceLog || (inv?.uuid ? { uuid: inv.uuid, hash: inv.hash || '', status: inv.submissionStatus || 'GENERATED' } : undefined),
});

export default function InvoiceDetailPage() {
  const { ask, dialog } = useConfirm();
  const router = useRouter();
  const params = useParams();
  const { user } = useAuth();
  const { formatAmount } = useCurrency();
  const invoiceId = params.id as string;

  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchInvoice();
  }, [invoiceId]);

  const fetchInvoice = async () => {
    try {
      const data = await apiClient.getInvoice(invoiceId);
      setInvoice(normalizeInvoiceDetail(data));
    } catch (error: any) {
      toast.error(error.message || 'Failed to load invoice');
      router.push('/dashboard/invoices');
    } finally {
      setLoading(false);
    }
  };

  const handleStatusChange = async (newStatus: string) => {
    if (!invoice) return;

    try {
      await apiClient.updateInvoiceStatus(invoice.id, newStatus);
      setInvoice(prev => prev ? { ...prev, status: newStatus as any } : null);
      toast.success('Invoice status updated');
    } catch (error: any) {
      toast.error(error.message || 'Failed to update status');
    }
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-GB', {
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
        <Card>
          <CardHeader>
            <div className="h-6 bg-muted rounded animate-pulse mb-2"></div>
            <div className="h-4 bg-muted rounded animate-pulse"></div>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="h-4 bg-muted rounded animate-pulse"></div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="text-center py-12">
            <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-2">Invoice not found</h3>
            <Button onClick={() => router.push('/dashboard/invoices')}>
              Back to Invoices
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {dialog}
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">{invoice.invoice_no}</h1>
          <p className="text-muted-foreground mt-1">Invoice details and management</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          {/* Invoice Header */}
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-xl flex items-center gap-2">
                    <FileText className="h-6 w-6 text-blue-600" />
                    {invoice.invoice_no}
                  </CardTitle>
                  <CardDescription className="flex items-center gap-4 mt-2">
                    <span className="flex items-center gap-1">
                      <User className="h-3 w-3" />
                      {invoice.customer_name}
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {invoice.created_at ? formatDate(invoice.created_at) : '—'}
                    </span>
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() => router.push(`/dashboard/invoices/${invoice.id}/print`)}
                  >
                    <Printer className="h-4 w-4 mr-2" />
                    Print
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">Customer Details</p>
                  <div className="mt-2 text-sm text-muted-foreground">
                    <p>{invoice.customer_name}</p>
                    <p>{invoice.customer_address}</p>
                    <p>{invoice.customer_phone}</p>
                    <p>{invoice.customer_email}</p>
                  </div>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Order Reference</p>
                  <p className="text-sm text-muted-foreground mt-2">{invoice.order_number}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Invoice Items */}
          <Card>
            <CardHeader>
              <CardTitle>Invoice Items</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="border rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="text-left p-3">Product</th>
                      <th className="text-right p-3">Qty</th>
                      <th className="text-right p-3">Price</th>
                      <th className="text-right p-3">Tax</th>
                      <th className="text-right p-3">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.items.map((item) => (
                      <tr key={item.id} className="border-t">
                        <td className="p-3">
                          <div>
                            <p className="font-medium">{item.product_name}</p>
                            <p className="text-xs text-muted-foreground">SKU: {item.sku}</p>
                          </div>
                        </td>
                        <td className="text-right p-3">{item.qty}</td>
                        <td className="text-right p-3">{formatAmount(item.price)}</td>
                        <td className="text-right p-3">{formatAmount(item.tax)}</td>
                        <td className="text-right p-3 font-medium">{formatAmount(item.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-muted">
                    <tr className="border-t">
                      <td colSpan={4} className="p-3 font-medium">Subtotal</td>
                      <td className="text-right p-3 font-medium">{formatAmount(invoice.subtotal)}</td>
                    </tr>
                    <tr>
                      <td colSpan={4} className="p-3 font-medium">Tax (5%)</td>
                      <td className="text-right p-3 font-medium">{formatAmount(invoice.tax_total)}</td>
                    </tr>
                    <tr className="border-t">
                      <td colSpan={4} className="p-3 font-bold">Grand Total</td>
                      <td className="text-right p-3 font-bold text-lg">{formatAmount(invoice.grand_total)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Invoice Status</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="text-sm font-medium text-foreground mb-2">Current Status</p>
                  <Badge className={getStatusColor(invoice.status)}>
                    {invoice.status}
                  </Badge>
                <p className="mt-2 text-xs text-muted-foreground">Changes by itself when a payment or credit note is recorded.</p>
                {['admin', 'accountant'].includes(String(user?.role || '').toLowerCase()) && invoice.status === 'OPEN' && (
                  <Button variant="outline" size="sm" className="mt-3 text-red-600" onClick={async () => { if (await ask({ title: 'Cancel this invoice?', description: 'The customer will no longer owe it. Stock is not changed. This cannot be undone.', confirmLabel: 'Cancel invoice', destructive: true })) handleStatusChange('CANCELLED'); }}>Cancel invoice</Button>
                )}
              </div>

              <div className="pt-4 border-t">
                <p className="text-sm font-medium text-foreground mb-2">Amount Summary</p>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span>Subtotal:</span>
                    <span>{formatAmount(invoice.subtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Tax:</span>
                    <span>{formatAmount(invoice.tax_total)}</span>
                  </div>
                  <div className="flex justify-between font-bold border-t pt-2">
                    <span>Total:</span>
                    <span>{formatAmount(invoice.grand_total)}</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {user?.role !== 'salesman' && (
            <Card>
              <CardHeader>
                <CardTitle>E-Invoicing</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Status</span>
                  <Badge variant={invoice.eInvoiceLog ? 'default' : 'outline'}>
                    {invoice.eInvoiceLog ? ({ SUBMITTED: 'Sent', REJECTED: 'Rejected' } as Record<string, string>)[invoice.eInvoiceLog.status || ''] || 'Prepared' : 'Not prepared'}
                  </Badge>
                </div>

                {invoice.eInvoiceLog ? (
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">{invoice.eInvoiceLog.status === 'SUBMITTED' ? 'Sent to the service provider.' : invoice.eInvoiceLog.status === 'REJECTED' ? 'Rejected. Open E-Invoicing for the reason.' : 'Prepared here, not sent to the tax authority yet.'} The QR code is on the PDF invoice.</p>
                    <p className="text-xs text-muted-foreground break-all font-mono">
                      UUID: {invoice.eInvoiceLog.uuid.substring(0, 8)}...
                    </p>
                  </div>
                ) : (
                  <Button
                    className="w-full"
                    onClick={async () => {
                      try {
                        await apiClient.request(`/api/invoices/${invoice.id}/generate-einvoice`, { method: 'POST' });
                        toast.success('E-Invoice generated successfully');
                        fetchInvoice();
                      } catch (error) {
                        toast.error('Failed to generate E-Invoice');
                      }
                    }}
                  >
                    <QrCode className="h-4 w-4 mr-2" />
                    Generate E-Invoice
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          {user?.role !== 'salesman' && (
            <Card>
              <CardHeader>
                <CardTitle>Quick Actions</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {invoice.status === 'OPEN' && (
                  <>
                    <Button
                      className="w-full justify-start"
                      variant="outline"
                      onClick={() => router.push(`/dashboard/collections/add?invoice_id=${invoice.id}`)}
                    >
                      <CreditCard className="h-4 w-4 mr-2" />
                      Record Payment
                    </Button>
                    <Button
                      className="w-full justify-start"
                      variant="outline"
                      onClick={async () => {
                        try { await apiClient.request('/api/deliveries', { method: 'POST', body: JSON.stringify({ invoiceId: invoice.id }) }); toast.success('Delivery created. Choose the driver.'); router.push('/dashboard/deliveries/assign'); }
                        catch (e: any) { toast.error(e?.message || 'Could not create the delivery'); }
                      }}
                    >
                      <Truck className="h-4 w-4 mr-2" />
                      Schedule Delivery
                    </Button>
                  </>
                )}
                <Button
                  className="w-full justify-start"
                  variant="outline"
                  onClick={() => router.push(`/dashboard/invoices/${invoice.id}/print`)}
                >
                  <Printer className="h-4 w-4 mr-2" />
                  Print Invoice
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}