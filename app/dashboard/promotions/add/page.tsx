'use client';

/**
 * Create a promotion (takeover). Offers exactly the rule types the server applies to field orders and the device shows
 * offline (server/services/promotionEngine.js): percentage off, fixed amount off, buy-X-get-Y free goods. The old form also
 * offered "combo" and "bundle" types that nothing ever applied; they are gone.
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Loader2, Save, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

type Opt = { id: string; label: string };
const ALL = '__all__';

export default function CreatePromotionPage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [categories, setCategories] = useState<Opt[]>([]);
  const [f, setF] = useState({
    name: '', type: 'PERCENTAGE', discountPercent: '', discountAmount: '', minQty: '', minAmount: '', freeQuantity: '1',
    startDate: new Date().toISOString().split('T')[0], endDate: '', priority: '0', categoryId: ALL, description: '',
  });
  const [products, setProducts] = useState<Opt[]>([]);
  const [freeProduct, setFreeProduct] = useState<Opt | null>(null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Opt[]>([]);
  const [pickFor, setPickFor] = useState<'scope' | 'free'>('scope');
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => { apiClient.getCategories().then((c: any[]) => setCategories((c || []).map((x) => ({ id: x.id, label: x.name })))).catch(() => setCategories([])); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const rows = await apiClient.request(`/api/products?search=${encodeURIComponent(q.trim())}&limit=20`);
        if (!cancelled) setResults((Array.isArray(rows) ? rows : []).map((p: any) => ({ id: p.id, label: `${p.name} (${p.itemCode || ''})` })));
      } catch { if (!cancelled) setResults([]); }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  const pick = (o: Opt) => {
    if (pickFor === 'free') setFreeProduct(o);
    else if (!products.some((p) => p.id === o.id)) setProducts((ps) => [...ps, o]);
    setQ(''); setResults([]);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const num = (v: string) => (v === '' ? null : Number(v));
    if (!f.name.trim()) return toast.error('Name is required');
    if (!f.startDate || !f.endDate || f.endDate < f.startDate) return toast.error('Enter a start date and an end date on or after it');
    if (f.type === 'PERCENTAGE' && !(Number(f.discountPercent) > 0 && Number(f.discountPercent) <= 100)) return toast.error('Enter a percentage between 0 and 100');
    if (f.type === 'FIXED' && !(Number(f.discountAmount) > 0)) return toast.error('Enter a discount amount');
    if (f.type === 'BOGO' && !(Number(f.minQty) >= 1 && Number(f.freeQuantity) >= 1)) return toast.error('Enter units to buy and free units per set');
    setSaving(true);
    try {
      await apiClient.createPromotion({
        name: f.name.trim(), type: f.type, description: f.description.trim() || null,
        value: f.type === 'PERCENTAGE' ? Number(f.discountPercent) : f.type === 'FIXED' ? Number(f.discountAmount) : 0,
        discountPercent: f.type === 'PERCENTAGE' ? Number(f.discountPercent) : null,
        discountAmount: f.type === 'FIXED' ? Number(f.discountAmount) : null,
        minQty: num(f.minQty), minAmount: num(f.minAmount), freeQuantity: f.type === 'BOGO' ? Number(f.freeQuantity) : null,
        freeProductId: f.type === 'BOGO' && freeProduct ? freeProduct.id : null,
        priority: Number(f.priority || 0),
        productIds: products.map((p) => p.id), categoryIds: f.categoryId === ALL ? [] : [f.categoryId],
        scope: products.length ? 'specific_products' : f.categoryId !== ALL ? 'specific_categories' : 'all_products',
        startDate: f.startDate, endDate: f.endDate,
      });
      toast.success('Promotion created');
      router.push('/dashboard/promotions');
    } catch (error: any) {
      toast.error(describeApiError(error, 'Failed to create promotion'));
    } finally { setSaving(false); }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}><ArrowLeft className="h-4 w-4 mr-2" />Back</Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">Create Promotion</h1>
          <p className="text-muted-foreground mt-1">Applied automatically by the server to salesman orders, and shown on the mobile app offline</p>
        </div>
      </div>

      <form onSubmit={submit} className="space-y-6">
        <Card className="max-w-3xl">
          <CardHeader><CardTitle>Rule</CardTitle><CardDescription>Prices are the customer&apos;s price after any special price. Higher priority promotions are applied first; a line discount never exceeds the line value.</CardDescription></CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2 md:col-span-2"><Label htmlFor="name">Promotion name *</Label><Input id="name" value={f.name} onChange={(e) => set('name', e.target.value)} required /></div>
            <div className="space-y-2">
              <Label>Type *</Label>
              <Select value={f.type} onValueChange={(v) => set('type', v)}>
                <SelectTrigger aria-label="Promotion type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="PERCENTAGE">Percentage off</SelectItem>
                  <SelectItem value="FIXED">Fixed amount off</SelectItem>
                  <SelectItem value="BOGO">Buy X get Y free</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {f.type === 'PERCENTAGE' && <div className="space-y-2"><Label htmlFor="pct">Discount % *</Label><Input id="pct" type="number" step="0.01" min="0" max="100" value={f.discountPercent} onChange={(e) => set('discountPercent', e.target.value)} /></div>}
            {f.type === 'FIXED' && <div className="space-y-2"><Label htmlFor="amt">Discount amount (AED) *</Label><Input id="amt" type="number" step="0.01" min="0" value={f.discountAmount} onChange={(e) => set('discountAmount', e.target.value)} /></div>}
            {f.type === 'BOGO' && <div className="space-y-2"><Label htmlFor="fq">Free units per set *</Label><Input id="fq" type="number" step="1" min="1" value={f.freeQuantity} onChange={(e) => set('freeQuantity', e.target.value)} /></div>}
            <div className="space-y-2"><Label htmlFor="minq">{f.type === 'BOGO' ? 'Units to buy per set *' : 'Minimum quantity'}</Label><Input id="minq" type="number" step="1" min="0" value={f.minQty} onChange={(e) => set('minQty', e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="mina">Minimum value of matching lines (AED)</Label><Input id="mina" type="number" step="0.01" min="0" value={f.minAmount} onChange={(e) => set('minAmount', e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="sd">Start date *</Label><Input id="sd" type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="ed">End date *</Label><Input id="ed" type="date" min={f.startDate} value={f.endDate} onChange={(e) => set('endDate', e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="prio">Priority</Label><Input id="prio" type="number" step="1" min="0" value={f.priority} onChange={(e) => set('priority', e.target.value)} /></div>
          </CardContent>
        </Card>

        <Card className="max-w-3xl">
          <CardHeader><CardTitle>Applies to</CardTitle><CardDescription>Choose products, or a category, or leave both empty for every product.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Category</Label>
              <Select value={f.categoryId} onValueChange={(v) => set('categoryId', v)}>
                <SelectTrigger aria-label="Category"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={ALL}>Any category</SelectItem>{categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{pickFor === 'free' ? 'Search the free product' : 'Search products to include'}</Label>
              <div className="flex gap-2">
                <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, item code or barcode (min. 2 characters)" aria-label="Search products" /></div>
                {f.type === 'BOGO' && <Button type="button" variant="outline" onClick={() => setPickFor(pickFor === 'free' ? 'scope' : 'free')}>{pickFor === 'free' ? 'Pick included products' : 'Pick free product'}</Button>}
              </div>
              {results.length > 0 && <ul className="max-h-48 overflow-auto rounded-md border">{results.map((r) => <li key={r.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-muted" onClick={() => pick(r)}>{r.label}</button></li>)}</ul>}
              <div className="flex flex-wrap gap-2">{products.map((p) => <span key={p.id} className="inline-flex items-center gap-1 rounded bg-muted px-2 py-1 text-sm">{p.label}<button type="button" aria-label={`Remove ${p.label}`} onClick={() => setProducts((ps) => ps.filter((x) => x.id !== p.id))}><X className="h-3 w-3" /></button></span>)}</div>
              {f.type === 'BOGO' && <p className="text-sm text-muted-foreground">Free product: {freeProduct ? <strong>{freeProduct.label}</strong> : 'the first matching product on the order'} {freeProduct && <button type="button" className="underline" onClick={() => setFreeProduct(null)}>clear</button>}</p>}
            </div>
            <div className="space-y-2"><Label htmlFor="desc">Description</Label><Textarea id="desc" rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} /></div>
          </CardContent>
        </Card>

        <Button type="submit" disabled={saving}>{saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}{saving ? 'Saving…' : 'Create Promotion'}</Button>
      </form>
    </div>
  );
}
