'use client';

import { useRef, useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

const tone: Record<string, string> = { PENDING: 'secondary', APPROVED: 'default', REJECTED: 'destructive' };

export default function ReconciliationPage() {
    const [records, setRecords] = useState<any[]>([]);
    const [stocks, setStocks] = useState<any[]>([]);
    const [warehouses, setWarehouses] = useState<any[]>([]);
    const [salesmanId, setSalesmanId] = useState('');
    const [warehouseId, setWarehouseId] = useState('');
    const [counts, setCounts] = useState<Record<string, { good: string; damaged: string; expired: string }>>({});
    const [reasons, setReasons] = useState<Record<string, string>>({});
    const [deciding, setDeciding] = useState<string | null>(null);
    const decidingRef = useRef(false);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            const [r, vs, w] = await Promise.all([apiClient.request('/api/stock-ledger/reconciliations'), apiClient.request('/api/stock-ledger/van-stock'), apiClient.request('/api/warehouse')]);
            setRecords(Array.isArray(r) ? r : []);
            setStocks(Array.isArray(vs) ? vs : []);
            setWarehouses(Array.isArray(w) ? w : []);
            if (Array.isArray(w) && w.length === 1) setWarehouseId((cur) => cur || w[0].id);
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load reconciliations');
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const salesmen = Array.from(new Map(stocks.map((s) => [s.salesmanId, s.salesman?.name || s.salesmanId])).entries());
    const rows = stocks.filter((s) => s.salesmanId === salesmanId);
    const setCount = (id: string, key: 'good' | 'damaged' | 'expired', v: string) => setCounts((p) => ({ ...p, [id]: { ...{ good: '', damaged: '', expired: '' }, ...(p[id] || {}), [key]: v } }));

    const create = async () => {
        if (!salesmanId) return toast.error('Choose a salesman');
        const missing = rows.filter((s) => (counts[s.id]?.good ?? '') === '');
        if (missing.length) return toast.error(`Enter the counted good quantity for every line (${missing.length} missing). Use 0 where nothing was found.`);
        const anyDamaged = rows.some((s) => Number(counts[s.id]?.damaged) > 0 || Number(counts[s.id]?.expired) > 0);
        if (anyDamaged && !warehouseId) return toast.error('Choose the warehouse that receives damaged / expired units');
        setBusy(true);
        try {
            await apiClient.request('/api/stock-ledger/reconciliations', {
                method: 'POST',
                body: JSON.stringify({
                    salesmanId, warehouseId: warehouseId || undefined,
                    items: rows.map((s) => ({ productId: s.productId, batchKey: s.batchKey, physicalClosingStock: Number(counts[s.id].good), damagedCount: Number(counts[s.id].damaged) || 0, expiredCount: Number(counts[s.id].expired) || 0 }))
                })
            });
            toast.success('Count recorded - the server compared it with the ledger');
            setCounts({});
            load();
        } catch (error: any) {
            toast.error(error?.message || 'Could not record the count');
        } finally {
            setBusy(false);
        }
    };

    const decide = async (rec: any, action: 'approve' | 'reject') => {
        const hasVariance = rec.items.some((i: any) => i.variance !== 0);
        const reason = reasons[rec.id] || '';
        if (action === 'reject' && !reason.trim()) return toast.error('Enter a reason to reject');
        if (action === 'approve' && reason.trim().length < 10) return toast.error('An approval reason of at least 10 characters is required');
        if (decidingRef.current) return; // one decision at a time: a ref also catches two clicks in the same tick
        decidingRef.current = true;
        setDeciding(rec.id);
        try {
            await apiClient.request(`/api/stock-ledger/reconciliations/${rec.id}/${action}`, { method: 'PATCH', body: JSON.stringify(action === 'approve' ? { approvalReason: reason.trim(), ...(hasVariance ? { varianceReason: reason.trim() } : {}) } : { reason }) });
            toast.success(`Reconciliation ${action === 'approve' ? 'approved and adjustments posted' : 'rejected'}`);
            load();
        } catch (error: any) {
            toast.error(`${error?.code ? error.code + ': ' : ''}${error?.message || `Failed to ${action}`}`);
        } finally {
            decidingRef.current = false;
            setDeciding(null);
        }
    };

    return (
        <div className="p-6 space-y-6">
            <div>
                <h1 className="text-3xl font-bold">Stock Reconciliation</h1>
                <p className="text-muted-foreground mt-1">Physical van count against the ledger. Opening, loads, sales, transfers and expected stock are calculated by the server; approval posts the correcting entries once.</p>
            </div>

            <Card>
                <CardHeader><CardTitle>New count</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-2">
                        <div className="space-y-1"><Label>Salesman *</Label>
                            <Select value={salesmanId} onValueChange={setSalesmanId}><SelectTrigger><SelectValue placeholder="Select salesman" /></SelectTrigger>
                                <SelectContent>{salesmen.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent></Select></div>
                        <div className="space-y-1"><Label>Warehouse for damaged / expired units</Label>
                            <Select value={warehouseId} onValueChange={setWarehouseId}><SelectTrigger><SelectValue placeholder="Select warehouse" /></SelectTrigger>
                                <SelectContent>{warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent></Select></div>
                    </div>
                    {salesmanId && (
                        <Table>
                            <TableHeader><TableRow><TableHead>Product</TableHead><TableHead>Batch</TableHead><TableHead>Good counted</TableHead><TableHead>Damaged</TableHead><TableHead>Expired</TableHead></TableRow></TableHeader>
                            <TableBody>
                                {rows.map((s) => (
                                    <TableRow key={s.id}>
                                        <TableCell className="font-medium">{s.product?.name}</TableCell>
                                        <TableCell>{s.batchKey === 'NO_BATCH' ? '-' : s.batchNumber || s.batchKey}</TableCell>
                                        {(['good', 'damaged', 'expired'] as const).map((k) => <TableCell key={k}><Input className="w-24" type="number" min="0" value={counts[s.id]?.[k] ?? ''} onChange={(e) => setCount(s.id, k, e.target.value)} /></TableCell>)}
                                    </TableRow>
                                ))}
                                {rows.length === 0 && <TableRow><TableCell colSpan={5} className="text-center py-4 text-muted-foreground">This van holds no stock lines.</TableCell></TableRow>}
                            </TableBody>
                        </Table>
                    )}
                    <div className="flex justify-end"><Button onClick={create} disabled={busy || !salesmanId}>Record count</Button></div>
                </CardContent>
            </Card>

            {records.map((rec) => (
                <Card key={rec.id}>
                    <CardHeader>
                        <div className="flex items-center justify-between">
                            <CardTitle className="text-lg">{rec.reconciliationNo} - {rec.salesman?.name}</CardTitle>
                            <Badge variant={(tone[rec.status] as any) || 'secondary'}>{rec.status}</Badge>
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <Table>
                            <TableHeader><TableRow><TableHead>Product</TableHead><TableHead className="text-right">Opening</TableHead><TableHead className="text-right">Loaded</TableHead><TableHead className="text-right">Sold</TableHead><TableHead className="text-right">Transfers in/out</TableHead><TableHead className="text-right">Unloaded</TableHead><TableHead className="text-right">Expected</TableHead><TableHead className="text-right">Counted</TableHead><TableHead className="text-right">Variance</TableHead></TableRow></TableHeader>
                            <TableBody>
                                {rec.items.map((i: any) => (
                                    <TableRow key={i.id}>
                                        <TableCell>{i.product?.name}</TableCell>
                                        <TableCell className="text-right">{i.openingStock}</TableCell><TableCell className="text-right">{i.loadedStock}</TableCell><TableCell className="text-right">{i.soldStock}</TableCell>
                                        <TableCell className="text-right">{i.transfersIn}/{i.transfersOut}</TableCell><TableCell className="text-right">{i.unloadedStock}</TableCell>
                                        <TableCell className="text-right">{i.expectedClosingStock}</TableCell>
                                        <TableCell className="text-right">{i.physicalClosingStock + i.damagedCount + i.expiredCount}{i.damagedCount + i.expiredCount > 0 ? ` (${i.damagedCount} dmg, ${i.expiredCount} exp)` : ''}</TableCell>
                                        <TableCell className={`text-right font-semibold ${i.variance < 0 ? 'text-red-700' : i.variance > 0 ? 'text-amber-700' : ''}`}>{i.variance < 0 ? `${-i.variance} missing` : i.variance > 0 ? `${i.variance} excess` : 'OK'}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                        {rec.status === 'PENDING' && (
                            <div className="flex flex-wrap items-center gap-2 justify-end">
                                <Input className="max-w-sm" placeholder="Approval reason (min 10 characters; also recorded as the variance reason)" value={reasons[rec.id] || ''} onChange={(e) => setReasons((p) => ({ ...p, [rec.id]: e.target.value }))} />
                                <Button variant="destructive" size="sm" disabled={!!deciding} onClick={() => decide(rec, 'reject')}>Reject</Button>
                                <Button size="sm" disabled={!!deciding} onClick={() => decide(rec, 'approve')}>{deciding === rec.id ? 'Posting...' : 'Approve & post'}</Button>
                            </div>
                        )}
                        {rec.varianceReason && <p className="text-sm text-muted-foreground">Reason: {rec.varianceReason}</p>}
                    </CardContent>
                </Card>
            ))}
            {records.length === 0 && <p className="text-muted-foreground">No reconciliations yet.</p>}
        </div>
    );
}
