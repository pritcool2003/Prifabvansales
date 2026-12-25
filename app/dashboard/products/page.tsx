'use client';

import { useRouter } from 'next/navigation';
import { toast } from '@/lib/toast';
import { Eye, Package, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ListPager } from '@/components/list-pager';
import { useConfirm } from '@/components/confirm-dialog';
import { useCurrency } from '@/components/providers/currency-provider';
import { useAuth } from '@/components/providers/auth-provider';
import { useServerList } from '@/hooks/use-server-list';
import { apiClient } from '@/lib/api';

export default function ProductsPage() {
  const router = useRouter();
  const { formatAmount } = useCurrency();
  const { user } = useAuth() as any;
  const canEdit = ['ADMIN', 'ACCOUNTANT'].includes(String(user?.role || '').toUpperCase());
  const isAdmin = String(user?.role || '').toUpperCase() === 'ADMIN';
  const list = useServerList<any>('/api/products');
  const { ask, dialog } = useConfirm();

  const remove = async (p: any) => {
    if (!(await ask({ title: `Delete ${p.name}?`, description: 'It disappears from lists and new orders. Old invoices keep it.', confirmLabel: 'Delete', destructive: true }))) return;
    try { await apiClient.request(`/api/products/${p.id}`, { method: 'DELETE' }); toast.success('Product deleted'); list.reload(); }
    catch (e: any) { toast.error(e?.message || 'Could not delete the product'); }
  };
  const stock = (p: any) => {
    if (p.stockQuantity <= 0) return <Badge variant="outline" className="border-red-500/30 bg-red-500/15 text-red-300">Out of stock</Badge>;
    if (p.minStockLevel > 0 && p.stockQuantity <= p.minStockLevel) return <Badge variant="outline" className="border-amber-500/30 bg-amber-500/15 text-amber-300">Low</Badge>;
    return null;
  };

  return (
    <div className="space-y-5">
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Products</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">Search by any words of the name, item code, SKU or barcode</p>
        </div>
        {canEdit && <Button size="sm" onClick={() => router.push('/dashboard/products/add')}><Plus className="mr-1.5 h-4 w-4" />Add Product</Button>}
      </div>
      <div className="relative w-full sm:w-96">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input placeholder="Search products or scan a barcode" aria-label="Search products" value={list.search} onChange={(e) => list.setSearch(e.target.value)} className="h-9 bg-card pl-9 text-sm" />
      </div>
      {list.error && <p role="alert" className="text-sm text-red-600">{list.error}</p>}
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-busy={list.loading}>
            <thead><tr className="border-b border-border bg-muted/40 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <th className="px-3 py-3">Product</th><th className="px-3 py-3">Code</th><th className="hidden px-3 py-3 xl:table-cell">Barcode</th><th className="hidden px-3 py-3 lg:table-cell">Category</th>
              <th className="px-3 py-3 text-right">Price</th><th className="px-3 py-3 text-right">Stock</th><th className="px-3 py-3 text-right">Actions</th>
            </tr></thead>
            <tbody className={`divide-y divide-border ${list.loading && list.rows.length ? 'opacity-60' : ''}`}>
              {list.loading && !list.rows.length && [...Array(8)].map((_, i) => <tr key={i}><td colSpan={7} className="px-3 py-3.5"><div className="h-4 w-full animate-pulse rounded bg-muted" /></td></tr>)}
              {list.rows.map((p) => (
                <tr key={p.id} className="cursor-pointer transition-colors hover:bg-muted/30" onClick={() => router.push(`/dashboard/products/view/${p.id}`)}>
                  <td className="px-3 py-3"><div className="max-w-[320px] truncate font-medium text-foreground">{p.name}</div>{p.status === 'inactive' && <span className="text-xs text-muted-foreground">Inactive</span>}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">{p.itemCode || p.sku || '—'}</td>
                  <td className="hidden whitespace-nowrap px-3 py-3 tabular-nums text-muted-foreground xl:table-cell">{p.barcode || '—'}</td>
                  <td className="hidden px-3 py-3 text-muted-foreground lg:table-cell">{p.category?.name || '—'}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{formatAmount(Number(p.price))}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums"><span className="mr-2">{p.stockQuantity}</span>{stock(p)}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`View ${p.name}`} title="View" onClick={() => router.push(`/dashboard/products/view/${p.id}`)}><Eye className="h-4 w-4" /></Button>
                    {canEdit && <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Edit ${p.name}`} title="Edit" onClick={() => router.push(`/dashboard/products/edit/${p.id}`)}><Pencil className="h-4 w-4" /></Button>}
                    {isAdmin && <Button variant="ghost" size="icon" className="h-8 w-8 text-red-600" aria-label={`Delete ${p.name}`} title="Delete" onClick={() => remove(p)}><Trash2 className="h-4 w-4" /></Button>}
                  </td>
                </tr>
              ))}
              {!list.loading && !list.rows.length && !list.error && <tr><td colSpan={7} className="px-3 py-14 text-center"><Package className="mx-auto mb-3 h-9 w-9 text-muted-foreground/50" /><p className="text-sm font-medium">No products found</p><p className="mt-1 text-xs text-muted-foreground">{list.search ? 'Try fewer or shorter words.' : 'Add your first product.'}</p></td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      <ListPager page={list.page} pageSize={list.pageSize} total={list.total} onPage={list.setPage} noun="products" />
    </div>
  );
}
