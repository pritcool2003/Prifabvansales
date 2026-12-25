'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ArrowLeft, Save, Loader2, Search } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

type Option = { id: string; label: string; sub?: string };

// Takeover: this page used to list three hard-coded demo customers/products and report success without calling the API.
// It now searches real customers and products (server-side search, so it scales to thousands of records) and creates the
// rule with POST /api/customer-pricing. The server validates the rule and refuses overlaps (PRICE_RULE_OVERLAP).
function SearchPicker({ label, placeholder, search, value, onChange }: {
  label: string; placeholder: string; search: (q: string) => Promise<Option[]>; value: Option | null; onChange: (o: Option | null) => void;
}) {
  const [q, setQ] = useState('');
  const [options, setOptions] = useState<Option[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (value || q.trim().length < 2) { setOptions([]); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      setBusy(true);
      try { const r = await search(q.trim()); if (!cancelled) setOptions(r); } catch { if (!cancelled) setOptions([]); } finally { if (!cancelled) setBusy(false); }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q, value, search]);
  return (
    <div className="space-y-2">
      <Label>{label} *</Label>
      {value ? (
        <div className="flex items-center justify-between rounded-md border px-3 py-2">
          <div><div className="font-medium">{value.label}</div>{value.sub && <div className="text-xs text-muted-foreground">{value.sub}</div>}</div>
          <Button type="button" variant="ghost" size="sm" onClick={() => { onChange(null); setQ(''); }}>Change</Button>
        </div>
      ) : (
        <div className="space-y-1">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} aria-label={label} />
          </div>
          {busy && <p className="text-xs text-muted-foreground">Searching…</p>}
          {!busy && q.trim().length >= 2 && options.length === 0 && <p className="text-xs text-muted-foreground">No matches</p>}
          {options.length > 0 && (
            <ul className="max-h-56 overflow-auto rounded-md border">
              {options.map((o) => (
                <li key={o.id}>
                  <button type="button" className="w-full px-3 py-2 text-left hover:bg-muted" onClick={() => onChange(o)}>
                    <div className="font-medium">{o.label}</div>{o.sub && <div className="text-xs text-muted-foreground">{o.sub}</div>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

const searchCustomers = async (q: string): Promise<Option[]> => {
  const rows = await apiClient.request(`/api/customers?search=${encodeURIComponent(q)}&limit=20`);
  return (Array.isArray(rows) ? rows : rows?.data || []).map((c: any) => ({ id: c.id, label: c.name, sub: c.customerCode || c.customer_code }));
};
const searchProducts = async (q: string): Promise<Option[]> => {
  const rows = await apiClient.request(`/api/products?search=${encodeURIComponent(q)}&limit=20`);
  return (Array.isArray(rows) ? rows : rows?.data || []).map((p: any) => ({ id: p.id, label: p.name, sub: `${p.itemCode || ''} · base price ${Number(p.price).toFixed(2)}` }));
};

export default function AddSpecialPricingPage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [customer, setCustomer] = useState<Option | null>(null);
  const [product, setProduct] = useState<Option | null>(null);
  const [specialPrice, setSpecialPrice] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().split('T')[0]);
  const [expiryDate, setExpiryDate] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const price = Number(specialPrice);
    if (!customer || !product) { toast.error('Choose a customer and a product'); return; }
    if (!Number.isFinite(price) || price <= 0 || Math.round(price * 100) !== price * 100) { toast.error('Enter a special price above zero with at most 2 decimals'); return; }
    if (expiryDate && expiryDate < effectiveDate) { toast.error('The expiry date must not be before the effective date'); return; }
    setSaving(true);
    try {
      await apiClient.createCustomerPricing({
        customerId: customer.id,
        productId: product.id,
        specialPrice: price,
        effectiveDate,
        ...(expiryDate ? { expiryDate } : {}),
      });
      toast.success('Special price saved');
      router.push('/dashboard/customer-pricing');
    } catch (error: any) {
      toast.error(describeApiError(error, 'Failed to save the special price'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">Add Special Pricing</h1>
          <p className="text-muted-foreground mt-1">Customer-specific unit price (excl. VAT). Orders for this customer must use this price while it applies.</p>
        </div>
      </div>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Special Pricing Details</CardTitle>
          <CardDescription>Dates are inclusive. A rule without an expiry date applies until it is deactivated. Two active rules for the same customer and product may not overlap.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <SearchPicker label="Customer" placeholder="Search by name, code or phone (min. 2 characters)" search={searchCustomers} value={customer} onChange={setCustomer} />
            <SearchPicker label="Product" placeholder="Search by name, item code or barcode (min. 2 characters)" search={searchProducts} value={product} onChange={setProduct} />

            <div className="space-y-2">
              <Label htmlFor="special_price">Special Price *</Label>
              <Input id="special_price" type="number" step="0.01" min="0.01" value={specialPrice} onChange={(e) => setSpecialPrice(e.target.value)} required />
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="effective_date">Effective Date *</Label>
                <Input id="effective_date" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="expiry_date">Expiry Date (optional)</Label>
                <Input id="expiry_date" type="date" value={expiryDate} min={effectiveDate} onChange={(e) => setExpiryDate(e.target.value)} />
              </div>
            </div>

            <div className="flex gap-4 pt-2">
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                {saving ? 'Saving...' : 'Add Special Price'}
              </Button>
              <Button type="button" variant="outline" onClick={() => router.back()} disabled={saving}>Cancel</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
