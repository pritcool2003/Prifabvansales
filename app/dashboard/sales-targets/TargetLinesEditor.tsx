'use client';

/**
 * Customer-wise and item-wise target lines (competitor coverage, 2026-12-24) with live achievement for the month.
 * Saving replaces the whole set of lines for the target.
 */
import { EntityPicker } from '@/components/entity-picker';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

type Line = { kind: 'PRODUCT' | 'CUSTOMER'; productId?: string; customerId?: string; targetQuantity?: string; targetAmount?: string };
const asList = (v: any) => (Array.isArray(v) ? v : v?.products || v?.customers || v?.data || []);

export function TargetLinesEditor({ targetId, onSaved }: { targetId: string; onSaved?: () => void }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [achievement, setAchievement] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const a = await apiClient.request(`/api/sales-targets/${targetId}/achievement`);
        setAchievement(a.achievement);
        setLines(a.achievement.lines.map((l: any) => ({ kind: l.kind, productId: l.productId || undefined, customerId: l.customerId || undefined, targetQuantity: l.targetQuantity == null ? '' : String(l.targetQuantity), targetAmount: l.targetAmount == null ? '' : String(l.targetAmount) })));
      } catch (e) { toast.error(describeApiError(e, 'Failed to load target lines')); } finally { setLoading(false); }
    })();
  }, [targetId]);

  const save = async () => {
    setSaving(true);
    try {
      const r = await apiClient.request(`/api/sales-targets/${targetId}/lines`, {
        method: 'PUT',
        body: JSON.stringify({ lines: lines.map((l) => ({ ...l, targetQuantity: l.targetQuantity === '' ? null : l.targetQuantity, targetAmount: l.targetAmount === '' ? null : l.targetAmount })) }),
      });
      setAchievement(r.achievement); toast.success('Target lines saved'); onSaved?.();
    } catch (e) { toast.error(describeApiError(e, 'Failed to save target lines')); } finally { setSaving(false); }
  };
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const actualFor = (l: Line) => achievement?.lines?.find((a: any) => (l.kind === 'PRODUCT' ? a.productId === l.productId : a.customerId === l.customerId));

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  return (
    <div className="mt-4 space-y-2 rounded-md border p-3" data-testid="target-lines">
      <div className="text-sm font-semibold">Customer and item targets</div>
      {lines.map((l, i) => {
        const a = actualFor(l);
        return (
          <div key={i} className="grid items-center gap-2 md:grid-cols-12">
            <select className="h-9 rounded-md border px-2 text-sm md:col-span-2" value={l.kind} onChange={(e) => set(i, { kind: e.target.value as Line['kind'], productId: undefined, customerId: undefined, targetQuantity: '' })}>
              <option value="PRODUCT">Item</option><option value="CUSTOMER">Customer</option>
            </select>
            <EntityPicker kind={l.kind === 'PRODUCT' ? 'product' : 'customer'} className="md:col-span-4" value={l.kind === 'PRODUCT' ? l.productId : l.customerId} onChange={(v) => set(i, l.kind === 'PRODUCT' ? { productId: v || undefined } : { customerId: v || undefined })} />
            {l.kind === 'PRODUCT' ? <Input className="md:col-span-2" placeholder="Qty" value={l.targetQuantity || ''} onChange={(e) => set(i, { targetQuantity: e.target.value })} /> : <span className="md:col-span-2" />}
            <Input className="md:col-span-2" placeholder="Amount (excl. VAT)" value={l.targetAmount || ''} onChange={(e) => set(i, { targetAmount: e.target.value })} />
            <span className="text-xs text-muted-foreground md:col-span-1">{a ? (a.targetQuantity != null ? `${a.actualQuantity ?? 0} qty · ${a.quantityAchievementPercentage ?? 0}%` : `${a.actualAmount} · ${a.amountAchievementPercentage ?? 0}%`) : ''}</span>
            <Button variant="ghost" size="sm" className="md:col-span-1" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
          </div>
        );
      })}
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, { kind: 'PRODUCT', targetQuantity: '', targetAmount: '' }])}><Plus className="mr-1 h-4 w-4" />Add line</Button>
        <Button size="sm" onClick={save} disabled={saving}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save lines</Button>
      </div>
    </div>
  );
}
