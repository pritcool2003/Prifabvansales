"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

interface Invoice {
  id: string;
  invoice_no: string;
  customer_name: string;
  order_number: string;
  grand_total: number;
  status: string;
  created_at: string;
}

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchInvoices() {
      try {
        const res = await fetch("/api/invoices", { credentials: "include" });
        const data = await res.json();
        setInvoices(data);
      } catch (err) {
        console.error("Failed to fetch invoices", err);
      } finally {
        setLoading(false);
      }
    }
    fetchInvoices();
  }, []);

  if (loading) return <div className="p-6">Loading invoices...</div>;

  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">Invoices</h1>
      {invoices.length === 0 ? (
        <p>No invoices found.</p>
      ) : (
        <div className="grid gap-4">
          {invoices.map((inv) => (
            <Card key={inv.id}>
              <CardContent className="p-4 flex justify-between items-center">
                <div>
                  <p className="font-semibold">{inv.invoice_no}</p>
                  <p className="text-sm text-gray-500">
                    {inv.customer_name || "Unknown customer"} — Order:{" "}
                    {inv.order_number}
                  </p>
                  <p className="text-sm">Status: {inv.status}</p>
                  <p className="text-sm">
                    Total: ₹{Number(inv.grand_total).toFixed(2)}
                  </p>
                </div>
                <Link href={`/invoices/${inv.id}`}>
                  <Button variant="outline">View</Button>
                </Link>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
