'use client';

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useSubmitGuard } from '@/components/use-submit-guard';

type Counts = { saleable: string; damaged: string; expired: string };

export default function UnloadPage() {
    const [stocks, setStocks] = useState<any[]>([]);
    const [warehouses, setWarehouses] = useState<any[]>([]);
    const [warehouseId, setWarehouseId] = useState('');
    const [salesmanId, setSalesmanId] = useState('');
    const [counts, setCounts] = useState<Record<string, Counts>>({});
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            const [vs, w] = await Promise.all([apiClient.request('/api/stock-ledger/van-stock'), apiClient.request('/api/warehouse')]);
            setStocks((Array.isArray(vs) ? vs : []).filter((s: any) => s.quantity > 0));
            setWarehouses(Array.isArray(w) ? w : []);
            if (Array.isArray(w) && w.length === 1) setWarehouseId((cur) => cur || w[0].id);
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load van stock');
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const salesmen = Array.from(new Map(stocks.map((s) => [s.salesmanId, s.salesman?.name || s.salesmanId])).entries());
    const rows = stocks.filter((s) => s.salesmanId === salesmanId);
    const setCount = (id: string, key: keyof Counts, value: string) => setCounts((prev) => ({ ...prev, [id]: { ...{ saleable: '', damaged: '', expired: '' }, ...(prev[id] || {}), [key]: value } }));

    const guard = useSubmitGuard();

    const submit = async () => {
        if (!salesmanId || !warehouseId) return toast.error('Choose the salesman and the receiving warehouse');
        const items = rows.map((s) => {
            const c = counts[s.id] || { saleable: '', damaged: '', expired: '' };
            return { stock: s, saleableQty: Number(c.saleable) || 0, damagedQty: Number(c.damaged) || 0, expiredQty: Number(c.expired) || 0 };
        }).filter((i) => i.saleableQty + i.damagedQty + i.expiredQty > 0);
        if (!items.length) return toast.error('Enter at least one quantity to unload');
        for (const i of items) {
            const total = i.saleableQty + i.damagedQty + i.expiredQty;
            if (total > i.stock.quantity) return toast.error(`${i.stock.product?.name}: only ${i.stock.quantity} on the van`);
            if (i.saleableQty > 0 && i.stock.expiryDate && new Date(i.stock.expiryDate) < new Date()) return toast.error(`${i.stock.product?.name}: expired stock must be unloaded as expired`);
        }
        setBusy(true);
        try {
            await guard.run((headers) => apiClient.request('/api/inventory/unload', {
                method: 'POST',
                headers,
                body: JSON.stringify({ salesmanId, warehouseId, items: items.map((i) => ({ productId: i.stock.productId, batchKey: i.stock.batchKey, saleableQty: i.saleableQty, damagedQty: i.damagedQty, expiredQty: i.expiredQty })) })
            }));
            toast.success('Van unloaded into the warehouse');
            setCounts({});
            load();
        } catch (error: any) {
            toast.error(error?.message || 'Unload failed');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="p-6 space-y-6">
            <div>
                <h1 className="text-3xl font-bold">Van Unload</h1>
                <p className="text-muted-foreground mt-1">Return unsold stock from a van to a warehouse. Damaged and expired units are held apart and never go back on sale.</p>
            </div>
            <Card>
                <CardContent className="pt-6 grid gap-4 md:grid-cols-2">
                    <div className="space-y-1">
                        <Label>Salesman / van *</Label>
                        <Select value={salesmanId} onValueChange={setSalesmanId}>
                            <SelectTrigger><SelectValue placeholder="Select salesman" /></SelectTrigger>
                            <SelectContent>{salesmen.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
                        </Select>
                    </div>
                    <div className="space-y-1">
                        <Label>Receiving warehouse *</Label>
                        <Select value={warehouseId} onValueChange={setWarehouseId}>
                            <SelectTrigger><SelectValue placeholder="Select warehouse" /></SelectTrigger>
                            <SelectContent>{warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent>
                        </Select>
                    </div>
                </CardContent>
            </Card>
            {salesmanId && (
                <Card>
                    <CardHeader><CardTitle>Stock on the van</CardTitle></CardHeader>
                    <CardContent>
                        <Table>
                            <TableHeader><TableRow><TableHead>Product</TableHead><TableHead>Batch</TableHead><TableHead>Expiry</TableHead><TableHead className="text-right">On van</TableHead><TableHead>Saleable</TableHead><TableHead>Damaged</TableHead><TableHead>Expired</TableHead></TableRow></TableHeader>
                            <TableBody>
                                {rows.map((s) => (
                                    <TableRow key={s.id}>
                                        <TableCell className="font-medium">{s.product?.name}</TableCell>
                                        <TableCell>{s.batchKey === 'NO_BATCH' ? '-' : s.batchNumber || s.batchKey}</TableCell>
                                        <TableCell>{s.expiryDate ? new Date(s.expiryDate).toLocaleDateString() : '-'}</TableCell>
                                        <TableCell className="text-right">{s.quantity}</TableCell>
                                        {(['saleable', 'damaged', 'expired'] as const).map((k) => (
                                            <TableCell key={k}><Input className="w-20" type="number" min="0" value={counts[s.id]?.[k] ?? ''} onChange={(e) => setCount(s.id, k, e.target.value)} /></TableCell>
                                        ))}
                                    </TableRow>
                                ))}
                                {rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center py-6 text-muted-foreground">No stock on this van.</TableCell></TableRow>}
                            </TableBody>
                        </Table>
                        <div className="flex justify-end pt-4"><Button onClick={submit} disabled={busy}>Unload to warehouse</Button></div>
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
