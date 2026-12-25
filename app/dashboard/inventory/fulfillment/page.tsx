'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import Link from 'next/link';
import { useConfirm } from '@/components/confirm-dialog';

const STRATEGIES = [
    { value: 'TERRITORY_DEFAULT', label: 'Territory default warehouse' },
    { value: 'MOST_STOCK', label: 'Warehouse with most stock' },
    { value: 'PRIORITY_LIST', label: 'Priority list' },
    { value: 'MANUAL', label: 'Dispatcher chooses' }
];

export default function FulfillmentPage() {
    const [orders, setOrders] = useState<any[]>([]);
    const [warehouses, setWarehouses] = useState<any[]>([]);
    const [territories, setTerritories] = useState<any[]>([]);
    const [cfg, setCfg] = useState<any>(null);
    const [override, setOverride] = useState<Record<string, { warehouseId: string; reason: string }>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const busyRef = useRef(false);
    const [backorders, setBackorders] = useState<any[]>([]);
    const [pendingConflicts, setPendingConflicts] = useState(0);
    const [showTerritories, setShowTerritories] = useState(false);
    const [territoryPage, setTerritoryPage] = useState(0);
    const [territoryFilter, setTerritoryFilter] = useState('');
    const [openOverride, setOpenOverride] = useState<Record<string, boolean>>({});
    const { ask, dialog } = useConfirm();

    const load = useCallback(async () => {
        try {
            const [o, w, t, c, b, k] = await Promise.all([
                apiClient.request('/api/inventory/orders-queue'), apiClient.request('/api/warehouse'),
                apiClient.request('/api/inventory/territories').catch(() => []), apiClient.request('/api/inventory/settings/allocation').catch(() => null),
                apiClient.request('/api/inventory/backorders').catch(() => []), apiClient.request('/api/inventory/stock-conflicts?status=PENDING').catch(() => [])
            ]);
            setOrders(Array.isArray(o) ? o : []); setWarehouses(Array.isArray(w) ? w : []); setTerritories(Array.isArray(t) ? t : []); setCfg(c);
            setBackorders(Array.isArray(b) ? b : []); setPendingConflicts(Array.isArray(k) ? k.length : 0);
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load the fulfilment queue');
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const call = async (key: string, path: string, body: any, success: string) => {
        if (busyRef.current) return; // one action at a time: a ref (not state) so two clicks in the same tick are caught too
        busyRef.current = true;
        setBusy(key);
        try {
            await apiClient.request(path, { method: 'POST', body: JSON.stringify(body) });
            toast.success(success);
            await load();
        } catch (error: any) {
            toast.error(`${error?.code ? error.code + ': ' : ''}${error?.message || 'Action failed'}`);
        } finally {
            busyRef.current = false;
            setBusy(null);
        }
    };

    const raiseBackorder = (g: any) => call(`bo-${g.orderId}`, `/api/inventory/backorders/${g.orderId}/create-order`, {}, 'Follow-up order created: approve it to reserve stock');
    const cancelBackorder = async (g: any) => {
        const r = await ask({ title: `Cancel the back-order of ${g.orderNumber}?`, description: 'The undelivered quantity will not be supplied. This is recorded with your reason.', confirmLabel: 'Cancel back-order', destructive: true, fields: [{ name: 'reason', label: 'Reason', required: true, minLength: 5 }] });
        if (!r) return;
        await call(`bo-${g.orderId}`, `/api/inventory/backorders/${g.orderId}/cancel`, { reason: r.values.reason }, 'Back-order cancelled');
    };

    const saveConfig = async (patch: any) => {
        try {
            const next = await apiClient.request('/api/inventory/settings/allocation', { method: 'PUT', body: JSON.stringify(patch) });
            setCfg(next); toast.success('Allocation settings saved');
        } catch (error: any) {
            toast.error(error?.message || 'Only an admin can change allocation settings');
        }
    };

    const setTerritoryWarehouse = async (territoryId: string, warehouseId: string) => {
        try {
            await apiClient.request(`/api/inventory/territories/${territoryId}/warehouse`, { method: 'PUT', body: JSON.stringify({ warehouseId: warehouseId === 'none' ? null : warehouseId }) });
            toast.success('Territory warehouse updated'); load();
        } catch (error: any) {
            toast.error(error?.message || 'Failed to update the territory');
        }
    };

    const approve = (o: any) => {
        const ov = override[o.id];
        call(o.id, `/api/inventory/orders/${o.id}/approve`, { warehouseId: ov?.warehouseId || undefined, reason: ov?.reason || undefined }, 'Order approved and stock reserved');
    };

    return (
        <div className="p-6 space-y-6">
            {dialog}
            <div>
                <h1 className="text-3xl font-bold">Order Fulfilment</h1>
                <p className="text-muted-foreground mt-1">Office and pre-sales orders: approve, reserve stock in a warehouse, pick, deliver. Stock leaves the warehouse at delivery; invoicing never moves stock.</p>
            </div>

            {cfg && (
                <Card>
                    <CardHeader><CardTitle>Warehouse allocation rules</CardTitle></CardHeader>
                    <CardContent className="grid gap-4 md:grid-cols-4 items-end">
                        <div className="space-y-1"><Label>Strategy</Label>
                            <Select value={cfg.strategy} onValueChange={(v) => saveConfig({ strategy: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STRATEGIES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent></Select></div>
                        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!cfg.allowSplit} onChange={(e) => saveConfig({ allowSplit: e.target.checked })} /> Split across warehouses</label>
                        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!cfg.allowPartial} onChange={(e) => saveConfig({ allowPartial: e.target.checked })} /> Allow partial fulfilment</label>
                        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cfg.invoiceOn === 'DELIVERY'} onChange={(e) => saveConfig({ invoiceOn: e.target.checked ? 'DELIVERY' : 'MANUAL' })} /> Invoice at delivery</label>
                        {territories.length > 0 && (
                            <div className="md:col-span-4 space-y-2">
                                <Button variant="outline" size="sm" onClick={() => setShowTerritories((v) => !v)} data-testid="toggle-territories">
                                    {showTerritories ? 'Hide' : 'Show'} territory default warehouses ({territories.length})
                                </Button>
                                {showTerritories && (() => {
                                    const q = territoryFilter.trim().toLowerCase();
                                    const matching = territories.filter((t) => !q || String(t.name).toLowerCase().includes(q));
                                    const PAGE = 20;
                                    const pages = Math.max(1, Math.ceil(matching.length / PAGE));
                                    const page = Math.min(territoryPage, pages - 1);
                                    return (
                                        <div className="space-y-2">
                                            <div className="flex items-center gap-2">
                                                <Input className="max-w-xs" placeholder="Filter territories" value={territoryFilter} onChange={(e) => { setTerritoryFilter(e.target.value); setTerritoryPage(0); }} />
                                                <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setTerritoryPage(page - 1)}>Previous</Button>
                                                <span className="text-sm">{page + 1} / {pages}</span>
                                                <Button size="sm" variant="outline" disabled={page >= pages - 1} onClick={() => setTerritoryPage(page + 1)}>Next</Button>
                                            </div>
                                            <div className="grid gap-2 md:grid-cols-3">
                                                {matching.slice(page * PAGE, page * PAGE + PAGE).map((t) => (
                                                    <div key={t.id} className="space-y-1"><Label>{t.name}: default warehouse</Label>
                                                        {/* native select: rendered only for the 20 visible territories */}
                                                        <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={t.defaultWarehouseId || 'none'} onChange={(e) => setTerritoryWarehouse(t.id, e.target.value)}>
                                                            <option value="none">None</option>
                                                            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                                                        </select></div>
                                                ))}
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>
                        )}
                    </CardContent>
                </Card>
            )}

            {pendingConflicts > 0 && (
                <Card className="border-amber-400">
                    <CardContent className="flex items-center justify-between p-4 text-sm">
                        <span><b>{pendingConflicts}</b> offline sale{pendingConflicts === 1 ? '' : 's'} waiting for a supervisor decision (van stock could not cover them).</span>
                        <Link href="/dashboard/inventory/stock-conflicts"><Button size="sm">Review stock conflicts</Button></Link>
                    </CardContent>
                </Card>
            )}

            {backorders.length > 0 && (
                <Card data-testid="backorders">
                    <CardHeader><CardTitle>Back-orders (delivered short, quantity still owed)</CardTitle></CardHeader>
                    <CardContent className="space-y-3">
                        {backorders.map((g) => (
                            <div key={g.orderId} className="rounded border p-3 text-sm" data-testid={`backorder-${g.orderNumber}`}>
                                <div className="flex items-center justify-between">
                                    <b>{g.orderNumber} - {g.customer?.name}</b>
                                    {g.lines.some((l: any) => l.status === 'OPEN') && (
                                        <span className="flex gap-2">
                                            <Button size="sm" disabled={!!busy} onClick={() => raiseBackorder(g)}>Create follow-up order</Button>
                                            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => cancelBackorder(g)}>Cancel</Button>
                                        </span>
                                    )}
                                </div>
                                {g.lines.map((l: any) => (
                                    <div key={l.id} className="text-muted-foreground">{l.product?.name}: ordered {l.qtyOrdered}, delivered {l.qtyDelivered}, <b>outstanding {l.qtyOutstanding}</b> ({l.status}{l.childOrderId ? ', follow-up order raised' : ''})</div>
                                ))}
                            </div>
                        ))}
                    </CardContent>
                </Card>
            )}

            {orders.map((o) => {
                const f = o.fulfillment && o.fulfillment.status !== 'CANCELLED' ? o.fulfillment : null;
                const ov = override[o.id] || { warehouseId: '', reason: '' };
                return (
                    <Card key={o.id}>
                        <CardHeader>
                            <div className="flex items-center justify-between">
                                <CardTitle className="text-lg">{o.orderNumber} - {o.customer?.name}</CardTitle>
                                <div className="flex gap-2"><Badge variant="outline">{o.orderType}</Badge><Badge>{f ? f.status : o.status}</Badge></div>
                            </div>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div className="text-sm">{o.orderItems.map((i: any) => `${i.product?.name} x ${i.quantity}`).join(', ')}</div>
                            {f && <div className="text-sm text-muted-foreground">Allocated: {f.lines.map((l: any) => `${l.product?.name} x ${l.qtyAllocated} from ${l.warehouse?.name}`).join('; ')}{f.overrideReason ? ` (override: ${f.overrideReason})` : ''}</div>}
                            <div className="flex flex-wrap items-end gap-2">
                                {o.status === 'PENDING' && (
                                    <>
                                        {openOverride[o.id] ? (
                                            <select className="h-9 w-[200px] rounded-md border bg-background px-2 text-sm" value={ov.warehouseId} onChange={(e) => setOverride((p) => ({ ...p, [o.id]: { ...ov, warehouseId: e.target.value } }))}>
                                                <option value="">Warehouse (auto)</option>
                                                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                                            </select>
                                        ) : (
                                            <Button variant="outline" size="sm" onClick={() => setOpenOverride((p) => ({ ...p, [o.id]: true }))}>Override warehouse</Button>
                                        )}
                                        {ov.warehouseId && <Input className="w-64" placeholder="Reason for override" value={ov.reason} onChange={(e) => setOverride((p) => ({ ...p, [o.id]: { ...ov, reason: e.target.value } }))} />}
                                        <Button disabled={busy === o.id} onClick={() => approve(o)}>Approve &amp; reserve</Button>
                                    </>
                                )}
                                {o.status === 'CONFIRMED' && !f && <Button disabled={busy === o.id} onClick={() => call(o.id, `/api/inventory/orders/${o.id}/allocate`, { warehouseId: ov.warehouseId || undefined, reason: ov.reason || undefined }, 'Stock reserved')}>Allocate</Button>}
                                {f?.status === 'ALLOCATED' && <><Button disabled={busy === o.id} onClick={() => call(o.id, `/api/inventory/orders/${o.id}/pick`, {}, 'Order picked')}>Mark picked</Button><Button variant="outline" disabled={busy === o.id} onClick={() => call(o.id, `/api/inventory/orders/${o.id}/release`, { reason: 'Released by dispatcher' }, 'Reservation released')}>Release stock</Button></>}
                                {f?.status === 'PICKED' && <Button disabled={busy === o.id} onClick={() => call(o.id, `/api/inventory/orders/${o.id}/deliver`, {}, 'Delivered - stock deducted and invoice created')}>Confirm delivery</Button>}
                            </div>
                        </CardContent>
                    </Card>
                );
            })}
            {orders.length === 0 && <p className="text-muted-foreground">No office or pre-sales orders are waiting for fulfilment.</p>}
        </div>
    );
}
