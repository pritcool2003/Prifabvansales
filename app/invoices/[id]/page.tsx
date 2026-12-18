"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

interface InvoiceItem {
  id: string;
  product_id: string;
  product_name: string;
  qty: number;
  price: number;
  tax: number;
  total: number;
}

interface InvoiceDetail {
  id: string;
  invoice_no: string;
  customer_name: string;
  customer_address: string;
  customer_phone: string;
  customer_email: string;
  order_number: string;
  grand_total: number;
  subtotal: number;
  tax_total: number;
  status: string;
  items: InvoiceItem[];
}

export default function InvoiceDetailPage() {
  const params = useParams();
  const invoiceId = params?.id as string;
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!invoiceId) return;
    async function fetchInvoice() {
      try {
        const res = await fetch(`/api/invoices/${invoiceId}`, {
          credentials: "include",
        });
        const data = await res.json();
        setInvoice(data);
      } catch (err) {
        console.error("Failed to fetch invoice", err);
      } finally {
        setLoading(false);
      }
    }
    fetchInvoice();
  }, [invoiceId]);

  if (loading) return <div className="p-6">Loading invoice...</div>;
  if (!invoice) return <div className="p-6">Invoice not found</div>;

  return (
    <div className="p-6 space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold">Invoice {invoice.invoice_no}</h1>
        <Link href="/invoices">
          <Button variant="outline">Back to list</Button>
        </Link>
      </div>

      <Card>
        <CardContent className="p-4">
          <p>
            <strong>Customer:</strong> {invoice.customer_name}
          </p>
          <p>{invoice.customer_address}</p>
          <p>{invoice.customer_phone}</p>
          <p>{invoice.customer_email}</p>
          <p>
            <strong>Order:</strong> {invoice.order_number}
          </p>
          <p>
            <strong>Status:</strong> {invoice.status}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4">
          <h2 className="text-lg font-semibold mb-2">Items</h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left border-b">
                <th className="py-2">Product</th>
                <th className="py-2">Qty</th>
                <th className="py-2">Price</th>
                <th className="py-2">Tax</th>
                <th className="py-2">Total</th>
              </tr>
            </thead>
            <tbody>
              {invoice.items?.map((item) => (
                <tr key={item.id} className="border-b">
                  <td className="py-2">{item.product_name}</td>
                  <td className="py-2">{item.qty}</td>
                  <td className="py-2">₹{item.price.toFixed(2)}</td>
                  <td className="py-2">₹{item.tax.toFixed(2)}</td>
                  <td className="py-2 font-medium">
                    ₹{item.total.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="text-right mt-4 space-y-1">
            <p>Subtotal: ₹{invoice.subtotal.toFixed(2)}</p>
            <p>Tax: ₹{invoice.tax_total.toFixed(2)}</p>
            <p className="font-bold">
              Grand Total: ₹{invoice.grand_total.toFixed(2)}
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
