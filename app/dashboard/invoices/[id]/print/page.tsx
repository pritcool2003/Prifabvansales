'use client';

import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Printer } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';

interface InvoicePrintData {
  id: string;
  invoice_no: string;
  customer_name: string;
  customer_address: string;
  customer_phone: string;
  customer_email: string;
  subtotal: number;
  tax_total: number;
  grand_total: number;
  created_at: string;
  items: Array<{
    product_name: string;
    sku: string;
    qty: number;
    price: number;
    tax: number;
    total: number;
  }>;
}

const normalizeInvoicePrint = (inv: any): InvoicePrintData => ({
  id: inv?.id || '',
  invoice_no: inv?.invoice_no || inv?.invoiceNo || '',
  customer_name: inv?.customer_name || inv?.order?.customer?.name || 'Unknown customer',
  customer_address: inv?.customer_address || inv?.order?.customer?.address || '',
  customer_phone: inv?.customer_phone || inv?.order?.customer?.phone || '',
  customer_email: inv?.customer_email || inv?.order?.customer?.email || '',
  subtotal: Number(inv?.subtotal ?? 0),
  tax_total: Number(inv?.tax_total ?? inv?.taxTotal ?? 0),
  grand_total: Number(inv?.grand_total ?? inv?.grandTotal ?? 0),
  created_at: inv?.created_at || inv?.createdAt || '',
  items: Array.isArray(inv?.items)
    ? inv.items.map((item: any) => ({
        product_name: item?.product_name || item?.product?.name || 'Item',
        sku: item?.sku || item?.product?.sku || item?.product?.itemCode || '—',
        qty: Number(item?.qty ?? item?.quantity ?? 0),
        price: Number(item?.price ?? item?.unitPrice ?? 0),
        tax: Number(item?.tax ?? item?.taxAmount ?? 0),
        total: Number(item?.total ?? item?.lineTotal ?? 0),
      }))
    : [],
});

export default function InvoicePrintPage() {
  const params = useParams();
  const { formatAmount } = useCurrency();
  const invoiceId = params.id as string;
  
  const [invoice, setInvoice] = useState<InvoicePrintData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchInvoicePrintData();
  }, [invoiceId]);

  const fetchInvoicePrintData = async () => {
    try {
      const data = await apiClient.getInvoice(invoiceId);
      setInvoice(normalizeInvoicePrint(data));
    } catch (error) {
      console.error('Error fetching invoice print data:', error);
    } finally {
      setLoading(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    });
  };

  if (loading || !invoice) {
    return (
      <div className="p-6 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-2 text-muted-foreground">Loading invoice...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden;
          }
          .print-area, .print-area * {
            visibility: visible;
          }
          .print-area {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
          }
          .no-print {
            display: none !important;
          }
          .print-page {
            margin: 0;
            padding: 20px;
            font-size: 12px;
          }
        }
      `}</style>
      
      <div className="p-6">
        <div className="no-print mb-6">
          <Button onClick={handlePrint} className="flex items-center gap-2">
            <Printer className="h-4 w-4" />
            Print Invoice
          </Button>
        </div>

        <div className="print-area print-page bg-card border rounded-lg p-8 max-w-4xl mx-auto">
          {/* Header */}
          <div className="flex justify-between items-start mb-8">
            <div>
              <h1 className="text-3xl font-bold text-foreground">INVOICE</h1>
              <p className="text-lg text-muted-foreground mt-1">{invoice.invoice_no}</p>
            </div>
            <div className="text-right">
              <h2 className="text-xl font-bold text-blue-600">Vansales Distribution LLC</h2>
              <p className="text-sm text-muted-foreground mt-1">Dubai Investment Park, Dubai, UAE</p>
              <p className="text-sm text-muted-foreground">+971-4-234-5678</p>
              <p className="text-sm text-muted-foreground">info@vansales.ae</p>
            </div>
          </div>

          {/* Invoice Details */}
          <div className="grid grid-cols-2 gap-8 mb-8">
            <div>
              <h3 className="font-semibold text-foreground mb-3">Bill To:</h3>
              <div className="text-sm text-foreground">
                <p className="font-medium">{invoice.customer_name}</p>
                <p>{invoice.customer_address}</p>
                <p>{invoice.customer_phone}</p>
                <p>{invoice.customer_email}</p>
              </div>
            </div>
            <div>
              <h3 className="font-semibold text-foreground mb-3">Invoice Details:</h3>
              <div className="text-sm text-foreground space-y-1">
                <div className="flex justify-between">
                  <span>Invoice Date:</span>
                  <span>{invoice.created_at ? formatDate(invoice.created_at) : '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span>Invoice No:</span>
                  <span>{invoice.invoice_no}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Items Table */}
          <div className="mb-8">
            <table className="w-full border-collapse border border-border">
              <thead>
                <tr className="bg-muted">
                  <th className="border border-border p-3 text-left">Product</th>
                  <th className="border border-border p-3 text-center">SKU</th>
                  <th className="border border-border p-3 text-center">Qty</th>
                  <th className="border border-border p-3 text-right">Unit Price</th>
                  <th className="border border-border p-3 text-right">Tax</th>
                  <th className="border border-border p-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {invoice.items.map((item, index) => (
                  <tr key={index}>
                    <td className="border border-border p-3">{item.product_name}</td>
                    <td className="border border-border p-3 text-center">{item.sku}</td>
                    <td className="border border-border p-3 text-center">{item.qty}</td>
                    <td className="border border-border p-3 text-right">{formatAmount(item.price)}</td>
                    <td className="border border-border p-3 text-right">{formatAmount(item.tax)}</td>
                    <td className="border border-border p-3 text-right font-medium">{formatAmount(item.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Totals */}
          <div className="flex justify-end">
            <div className="w-64">
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span>Subtotal:</span>
                  <span>{formatAmount(invoice.subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>VAT (5%):</span>
                  <span>{formatAmount(invoice.tax_total)}</span>
                </div>
                <div className="flex justify-between font-bold text-lg border-t pt-2">
                  <span>Grand Total:</span>
                  <span>{formatAmount(invoice.grand_total)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="mt-12 pt-8 border-t text-center text-xs text-muted-foreground">
            <p>Thank you for your business!</p>
            <p>This is a computer generated invoice.</p>
          </div>
        </div>
      </div>
    </>
  );
}