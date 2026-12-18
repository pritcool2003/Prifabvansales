'use client';

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';
import { useSubmitGuard } from '@/components/use-submit-guard';

type Line = { productId: string; quantity: string; batchNumber: string; expiryDate: string; unitCost: string };
const emptyLine = (): Line => ({ productId: '', quantity: '', batchNumber: '', expiryDate: '', unitCost: '' });

export default function GrnPage() {
    const [grns, setGrns] = useState<any[]>([]);
    const [warehouses, setWarehouses] = useState<any[]>([]);
    const [products, setProducts] = useState<any[]>([]);
    const [pos, setPos] = useState<any[]>([]);
    const [warehouseId, setWarehouseId] = useState('');
    const [purchaseOrderId, setPurchaseOrderId] = useState('');
    const [supplierDocNo, setSupplierDocNo] = useState('');
    const [lines, setLines] = useState<Line[]>([emptyLine()]);
    const [busy, setBusy] = useState(false);
    const [errors, setErrors] = useState<string[]>([]);

    const load = useCallback(async () => {
        try {
            const [g, w, p] = await Promise.all([
                apiClient.request('/api/inventory/grn'),
                apiClient.request('/api/warehouse'),
                apiClient.getProducts()
            ]);
            setGrns(Array.isArray(g) ? g : []);
            setWarehouses(Array.isArray(w) ? w : []);
            setProducts(Array.isArray(p) ? p : p?.data || []);
            if (Array.isArray(w) && w.length === 1) setWarehouseId((cur) => cur || w[0].id);
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load goods receipts');
        }
    }, []);

    useEffect(() => { load(); }, [load]);
    useEffect(() => { apiClient.request('/api/purchase-orders').then((r: any) => setPos(Array.isArray(r) ? r : [])).catch(() => setPos([])); }, []);

    const setLine = (i: number, patch: Partial<Line>) => setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

    const validate = () => {
        const problems: string[] = [];
        if (!warehouseId) problems.push('Choose the receiving warehouse.');
        lines.forEach((l, i) => {
            if (!l.productId) problems.push(`Line ${i + 1}: choose a product.`);
            if (!(Number(l.quantity) > 0) || !Number.isInteger(Number(l.quantity))) problems.push(`Line ${i + 1}: quantity must be a whole number above zero.`);
            if (l.expiryDate && new Date(l.expiryDate) < new Date(new Date().toDateString())) problems.push(`Line ${i + 1}: expired goods cannot be received as stock.`);
        });
        setErrors(problems);
        return problems.length === 0;
    };

    const guard = useSubmitGuard();

    const post = async () => {
        if (!validate()) return;
        setBusy(true);
        try {
            await guard.run((headers) => apiClient.request('/api/inventory/grn', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    warehouseId, purchaseOrderId: purchaseOrderId || undefined, supplierDocNo: supplierDocNo || undefined,
                    items: lines.map((l) => ({ productId: l.productId, quantity: Number(l.quantity), batchNumber: l.batchNumber || undefined, expiryDate: l.expiryDate || undefined, unitCost: l.unitCost ? Number(l.unitCost) : undefined }))
                })
            }));
            toast.success('Goods receipt posted');
            setLines([emptyLine()]); setSupplierDocNo(''); setPurchaseOrderId('');
            load();
        } catch (error: any) {
            toast.error(error?.message || 'Could not post the goods receipt');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="p-6 space-y-6">
            <div>
                <h1 className="text-3xl font-bold">Goods Receipts (GRN)</h1>
                <p className="text-muted-foreground mt-1">Receive supplier stock into a warehouse, with batch and expiry. Against a purchase order, over-receipt is refused.</p>
            </div>

            <Card>
                <CardHeader><CardTitle>New goods receipt</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-3">
                        <div className="space-y-1">
                            <Label>Warehouse *</Label>
                            <Select value={warehouseId} onValueChange={setWarehouseId}>
                                <SelectTrigger><SelectValue placeholder="Select warehouse" /></SelectTrigger>
                                <SelectContent>{warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1">
                            <Label>Purchase order (optional)</Label>
                            <Select value={purchaseOrderId} onValueChange={setPurchaseOrderId}>
                                <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                                <SelectContent>{pos.filter((p) => !['RECEIVED', 'CANCELLED'].includes(p.status)).map((p) => <SelectItem key={p.id} value={p.id}>{p.poNumber || p.po_number || p.id.slice(0, 8)}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1"><Label>Supplier delivery note</Label><Input value={supplierDocNo} onChange={(e) => setSupplierDocNo(e.target.value)} /></div>
                    </div>

                    {lines.map((l, i) => (
                        <div key={i} className="grid gap-3 md:grid-cols-6 items-end border-t pt-3">
                            <div className="md:col-span-2 space-y-1">
                                <Label>Product *</Label>
                                <Select value={l.productId} onValueChange={(v) => setLine(i, { productId: v })}>
                                    <SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger>
                                    <SelectContent>{products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1"><Label>Quantity *</Label><Input type="number" min="1" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></div>
                            <div className="space-y-1"><Label>Batch</Label><Input value={l.batchNumber} onChange={(e) => setLine(i, { batchNumber: e.target.value })} /></div>
                            <div className="space-y-1"><Label>Expiry</Label><Input type="date" value={l.expiryDate} onChange={(e) => setLine(i, { expiryDate: e.target.value })} /></div>
                            <div className="flex gap-2 items-end">
                                <div className="space-y-1 flex-1"><Label>Unit cost (AED)</Label><Input type="number" min="0" step="0.01" value={l.unitCost} onChange={(e) => setLine(i, { unitCost: e.target.value })} /></div>
                                {lines.length > 1 && <Button variant="ghost" size="icon" onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}><Trash2 className="h-4 w-4" /></Button>}
                            </div>
                        </div>
                    ))}
                    {errors.length > 0 && <ul className="text-sm text-red-700 list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
                    <div className="flex justify-between">
                        <Button variant="outline" onClick={() => setLines((prev) => [...prev, emptyLine()])}><Plus className="h-4 w-4 mr-2" /> Add line</Button>
                        <Button onClick={post} disabled={busy}>Post GRN</Button>
                    </div>
                </CardContent>
            </Card>

            <Card>
                <CardHeader><CardTitle>Recent receipts</CardTitle></CardHeader>
                <CardContent>
                    <Table>
                        <TableHeader><TableRow><TableHead>GRN</TableHead><TableHead>Date</TableHead><TableHead>Warehouse</TableHead><TableHead>Supplier</TableHead><TableHead>Items</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                        <TableBody>
                            {grns.map((g) => (
                                <TableRow key={g.id}>
                                    <TableCell className="font-medium">{g.grnNumber}</TableCell>
                                    <TableCell>{new Date(g.receivedAt).toLocaleString()}</TableCell>
                                    <TableCell>{g.warehouse?.name}</TableCell>
                                    <TableCell>{g.supplier?.name || '-'}{g.supplierDocNo ? ` (${g.supplierDocNo})` : ''}</TableCell>
                                    <TableCell className="text-sm">{g.items.map((i: any) => `${i.product?.name} x ${i.quantity}${i.batchKey !== 'NO_BATCH' ? ` [${i.batchNumber || i.batchKey}]` : ''}`).join(', ')}</TableCell>
                                    <TableCell><Badge variant="outline">{g.status}</Badge></TableCell>
                                </TableRow>
                            ))}
                            {grns.length === 0 && <TableRow><TableCell colSpan={6} className="text-center py-6 text-muted-foreground">No goods receipts yet.</TableCell></TableRow>}
                        </TableBody>
                    </Table>
                </CardContent>
            </Card>
        </div>
    );
}
