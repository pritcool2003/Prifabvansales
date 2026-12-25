'use client';

import { useParams, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/components/providers/auth-provider';
import { Facts, Panel, RecordHeader, RecordState, aed, day, useRecord } from '@/components/record-view';

export default function ProductViewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth() as any;
  const { data: p, state, message } = useRecord(`/api/products/${id}`);
  if (!p) return <RecordState state={state} message={message} noun="Product" back="/dashboard/products" />;
  const canEdit = ['ADMIN', 'ACCOUNTANT'].includes(String(user?.role || '').toUpperCase());
  return (
    <div className="space-y-5">
      <RecordHeader back="/dashboard/products" title={p.name} subtitle={[p.itemCode, p.category?.name].filter(Boolean).join(' · ')} status={p.status} actions={canEdit && <Button size="sm" onClick={() => router.push(`/dashboard/products/edit/${id}`)}>Edit</Button>} />
      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Product"><Facts rows={[['Item code', p.itemCode], ['SKU', p.sku], ['Barcode', p.barcode], ['Brand', p.brand?.name], ['Category', p.category?.name], ['Description', p.description], ['Last changed', day(p.updatedAt)]]} /></Panel>
        <Panel title="Price and stock"><Facts rows={[['Price (without VAT)', <strong key="p">{aed(p.price)}</strong>], ['VAT', `${Number(p.vatPercentage)}%`], ['Price with VAT', aed(Number(p.price) * (1 + Number(p.vatPercentage) / 100))], ...(p.cost !== undefined ? [['Cost', aed(p.cost)] as [string, any]] : []), ['Stock (all places)', p.stockQuantity], ['Minimum stock', p.minStockLevel || 'Not set']]} />
          <p className="mt-3 text-xs text-muted-foreground">Stock changes through receipts, loads, sales and adjustments. See the Stock Ledger for every movement.</p></Panel>
      </div>
    </div>
  );
}
