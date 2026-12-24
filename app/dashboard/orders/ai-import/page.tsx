'use client';

/**
 * AI order import (2026-12-24): turn a WhatsApp photo of a handwritten list, a supermarket LPO (PDF or photo) or pasted text into
 * a draft order. Every line is checked here: unmatched lines get a product picked by hand, quantities can be changed, and the
 * order is created only when you press Create.
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Bot, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

const sel = 'block w-full rounded border bg-background px-3 py-2 text-sm';
type Line = { asWritten: string | null; quantity: number; unit: string | null; productId: string | null; productName: string | null; unitPrice: number | null; matchConfidence: number };

export default function AiOrderImportPage() {
  const router = useRouter();
  const [status, setStatus] = useState<any>(null);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ aiCallId: string; lines: Line[]; customerName?: string | null; reference?: string | null } | null>(null);
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [edited, setEdited] = useState(false);

  useEffect(() => {
    apiClient.request('/api/ai/status').then(setStatus).catch(() => setStatus(null));
    apiClient.request('/api/customers?limit=1000').then((c: any) => setCustomers(Array.isArray(c) ? c : c?.customers || c?.data || [])).catch(() => undefined);
    apiClient.request('/api/products?limit=1000').then((p: any) => setProducts(Array.isArray(p) ? p : p?.data || [])).catch(() => undefined);
  }, []);

  const run = async () => {
    setBusy(true); setDraft(null); setEdited(false);
    try {
      let r: any;
      if (file) {
        const fd = new FormData(); fd.append('file', file);
        r = await apiClient.request('/api/ai/order-from-document', { method: 'POST', body: fd });
      } else {
        r = await apiClient.request('/api/ai/order-from-text', { method: 'POST', body: JSON.stringify({ text }) });
      }
      setDraft(r);
      if (r.customerName) { const m = customers.find((c) => String(c.name).toLowerCase().includes(String(r.customerName).toLowerCase())); if (m) setCustomerId(m.id); }
    } catch (e) { toast.error(describeApiError(e, 'The AI assistant could not read this')); } finally { setBusy(false); }
  };
  const setLine = (i: number, patch: Partial<Line>) => { setEdited(true); setDraft((d) => d && { ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }); };
  const create = async () => {
    if (!draft || !customerId) return;
    const items = draft.lines.filter((l) => l.productId && l.quantity > 0).map((l) => {
      const p = products.find((x) => x.id === l.productId);
      return { product_id: l.productId, quantity: l.quantity, unit_price: Number(l.unitPrice ?? p?.price ?? 0), discount: 0 };
    });
    if (!items.length) return toast.error('No lines with a product');
    try {
      await apiClient.createOrder({ customer_id: customerId, status: 'PENDING', notes: draft.reference ? `AI import, customer reference ${draft.reference}` : 'AI import', order_items: items });
      await apiClient.request(`/api/ai/calls/${draft.aiCallId}/decision`, { method: 'POST', body: JSON.stringify({ accepted: !edited && items.length === draft.lines.length }) }).catch(() => undefined);
      toast.success('Draft order created for review'); router.push('/dashboard/orders');
    } catch (e) { toast.error(describeApiError(e, 'Order not created')); }
  };
  const ready = status?.features?.[file ? 'ORDER_FROM_DOCUMENT' : 'ORDER_FROM_TEXT'];
  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground flex items-center gap-2"><Bot className="h-7 w-7" />AI Order Import</h1>
        <p className="text-muted-foreground mt-1">From a photo of a handwritten list, a supermarket LPO (PDF or photo), or pasted WhatsApp text. You check every line before the order is created.</p>
      </div>
      <Card>
        <CardHeader><CardTitle>Source</CardTitle>{ready && !ready.ready && <CardDescription className="text-amber-500">Not available: {ready.problems.join(' · ')}</CardDescription>}</CardHeader>
        <CardContent className="space-y-3">
          <Input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" aria-label="Order photo or PDF" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          {!file && <Textarea aria-label="Order text" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Or paste the order text, e.g. from WhatsApp" />}
          <Button onClick={run} disabled={busy || (!file && text.trim().length < 3) || (ready && !ready.ready)}>{busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}{busy ? 'Reading…' : 'Suggest order lines'}</Button>
        </CardContent>
      </Card>
      {draft && (
        <Card>
          <CardHeader><CardTitle>Check the lines</CardTitle><CardDescription>{draft.reference ? `Customer reference ${draft.reference}. ` : ''}Amber lines were not matched: pick the product or leave it empty to skip the line.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="max-w-md space-y-1"><label htmlFor="ai-cust" className="text-sm">Customer{draft.customerName ? ` (document says: ${draft.customerName})` : ''}</label>
              <select id="ai-cust" className={sel} value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">Choose…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            </div>
            <Table>
              <TableHeader><TableRow><TableHead>As written</TableHead><TableHead>Product</TableHead><TableHead>Quantity</TableHead><TableHead>Match</TableHead></TableRow></TableHeader>
              <TableBody>
                {draft.lines.map((l, i) => (
                  <TableRow key={i} className={l.productId ? '' : 'bg-amber-500/10'}>
                    <TableCell>{l.asWritten}{l.unit ? ` (${l.unit})` : ''}</TableCell>
                    <TableCell><select aria-label={`Product for line ${i + 1}`} className={sel} value={l.productId || ''} onChange={(e) => { const p = products.find((x) => x.id === e.target.value); setLine(i, { productId: e.target.value || null, productName: p?.name || null, unitPrice: p ? Number(p.price) : null }); }}><option value="">Skip this line</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.itemCode || ''})</option>)}</select></TableCell>
                    <TableCell><Input aria-label={`Quantity for line ${i + 1}`} type="number" min="0" className="w-24" value={l.quantity} onChange={(e) => setLine(i, { quantity: Math.max(0, Math.round(Number(e.target.value) || 0)) })} /></TableCell>
                    <TableCell>{l.productId ? `${Math.round(l.matchConfidence * 100)}%` : '-'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Button onClick={create} disabled={!customerId}>Create draft order</Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
