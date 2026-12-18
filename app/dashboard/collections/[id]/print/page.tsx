'use client';

import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';

export default function CollectionReceiptPage() {
  const params = useParams();
  const { formatAmount } = useCurrency();
  const [collection, setCollection] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchCollection();
  }, []);

  const fetchCollection = async () => {
    try {
      // In a real app, we would have a specific endpoint or filter
      // For now, we'll fetch all and find (inefficient but works for demo)
      const data = await apiClient.getCollections();
      const found = data.find((c: any) => c.id === params.id);
      setCollection(found);
    } catch (error) {
      console.error('Failed to load collection');
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <div className="p-8">Loading receipt...</div>;
  if (!collection) return <div className="p-8">Receipt not found</div>;

  return (
    <div className="bg-card p-8 max-w-2xl mx-auto min-h-screen print:p-0">
      <div className="text-center mb-8">
        <h1 className="text-2xl font-bold">PAYMENT RECEIPT</h1>
        <p className="text-muted-foreground">VanSales Distribution Co.</p>
        <p className="text-sm text-muted-foreground">Dubai, UAE | TRN: 100200300400003</p>
      </div>

      <div className="flex justify-between mb-8 border-b pb-4">
        <div>
          <p className="text-sm text-muted-foreground">Receipt No</p>
          <p className="font-bold">{collection.receiptNo}</p>
        </div>
        <div className="text-right">
          <p className="text-sm text-muted-foreground">Date</p>
          <p className="font-bold">{new Date(collection.collectedAt).toLocaleDateString()}</p>
        </div>
      </div>

      <div className="mb-8">
        <p className="text-sm text-muted-foreground mb-1">Received From</p>
        <h2 className="text-xl font-bold">{collection.customer.name}</h2>
        <p className="text-muted-foreground">{collection.customer.address}</p>
      </div>

      <div className="mb-8">
        <p className="text-sm text-muted-foreground mb-1">Payment For</p>
        <p className="font-medium">Invoice #{collection.invoice.invoiceNumber}</p>
      </div>

      <div className="bg-muted p-6 rounded-lg mb-8">
        <div className="flex justify-between items-center mb-4">
          <span className="text-muted-foreground">Payment Method</span>
          <span className="font-bold uppercase">{collection.method}</span>
        </div>
        {collection.referenceNo && (
          <div className="flex justify-between items-center mb-4">
            <span className="text-muted-foreground">Reference No</span>
            <span className="font-mono">{collection.referenceNo}</span>
          </div>
        )}
        <div className="flex justify-between items-center pt-4 border-t border-border">
          <span className="text-lg font-bold">Amount Received</span>
          <span className="text-2xl font-bold">{formatAmount(collection.amount)}</span>
        </div>
      </div>

      <div className="text-center text-sm text-muted-foreground mt-12">
        <p>Thank you for your business!</p>
        <p className="mt-2">This is a computer generated receipt.</p>
      </div>

      <div className="mt-8 text-center print:hidden">
        <button
          onClick={() => window.print()}
          className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
        >
          Print Receipt
        </button>
      </div>
    </div>
  );
}