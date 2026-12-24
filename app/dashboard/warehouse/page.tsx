'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api';
import { toast } from 'sonner';
import { Plus, Truck, Package } from 'lucide-react';
import { useConfirm } from '@/components/confirm-dialog';
import { useAuth } from '@/components/providers/auth-provider';
import { canApproveTransfer, canOperateTransfer, describeApiError, TRANSFER_STATUS_LABELS } from '@/lib/workflow-permissions';

type Warehouse = { id: string; name: string; location?: string | null };
type StockRow = {
    id: string;
    productId: string;
    quantity: number;
    batchKey: string;
    batchNumber?: string | null;
    expiryDate?: string | null;
    stockStatus: 'SALEABLE' | 'DAMAGED' | 'EXPIRED';
    product: { name: string; sku?: string | null; itemCode?: string | null; price?: number | string | null };
};
type Transfer = {
    id: string;
    transferNumber?: string | null;
    status: string;
    sourceWarehouseId?: string | null;
    targetWarehouseId: string;
    sourceWarehouse?: { id: string; name: string } | null;
    targetWarehouse?: { id: string; name: string } | null;
    items: { id: string; productId: string; quantity: number; dispatchedQty: number; receivedQty: number; outstandingQty: number; product?: { name: string } }[];
};

const statusTone: Record<string, string> = {
    SALEABLE: 'bg-green-100 text-green-800',
    DAMAGED: 'bg-red-100 text-red-800',
    EXPIRED: 'bg-amber-100 text-amber-800'
};

const money = (value: number) => `AED ${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function WarehousePage() {
    const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
    const [selectedWarehouse, setSelectedWarehouse] = useState<string | null>(null);
    const [stock, setStock] = useState<StockRow[]>([]);
    const [transfers, setTransfers] = useState<Transfer[]>([]);
    const [products, setProducts] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [dialog, setDialog] = useState<null | 'warehouse' | 'receive' | 'transfer'>(null);
    const [form, setForm] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);

    const set = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

    const fetchWarehouses = useCallback(async () => {
        try {
            const data = await api.request('/api/warehouse');
            setWarehouses(Array.isArray(data) ? data : []);
            if (Array.isArray(data) && data.length > 0) setSelectedWarehouse((current) => current || data[0].id);
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load warehouses');
        }
    }, []);

    const fetchStock = useCallback(async (id: string) => {
        setLoading(true);
        try {
            setStock(await api.request(`/api/warehouse/${id}/stock`));
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load stock');
        } finally {
            setLoading(false);
        }
    }, []);

    const fetchTransfers = useCallback(async () => {
        try {
            const data = await api.request('/api/inventory/warehouse-transfers');
            setTransfers(Array.isArray(data) ? data : []);
        } catch {
            setTransfers([]);
        }
    }, []);

    useEffect(() => {
        fetchWarehouses();
        fetchTransfers();
        api.getProducts().then((res: any) => setProducts(Array.isArray(res) ? res : res?.data || [])).catch(() => setProducts([]));
    }, [fetchWarehouses, fetchTransfers]);

    useEffect(() => {
        if (selectedWarehouse) fetchStock(selectedWarehouse);
    }, [selectedWarehouse, fetchStock]);

    const closeDialog = () => { setDialog(null); setForm({}); };

    const submit = async (path: string, body: unknown, success: string, after?: () => void) => {
        setBusy(true);
        try {
            await api.request(path, { method: 'POST', body: JSON.stringify(body) });
            toast.success(success);
            closeDialog();
            after?.();
        } catch (error: any) {
            toast.error(error?.message || 'Request failed');
        } finally {
            setBusy(false);
        }
    };

    const addWarehouse = () => {
        if (!form.name?.trim()) return toast.error('Name is required');
        submit('/api/warehouse', { name: form.name, location: form.location }, 'Warehouse created', fetchWarehouses);
    };

    const receiveStock = () => {
        if (!selectedWarehouse || !form.productId || !(Number(form.quantity) > 0)) return toast.error('Choose a product and a quantity');
        submit('/api/inventory/grn', {
            warehouseId: selectedWarehouse,
            supplierDocNo: form.supplierDocNo || undefined,
            items: [{ productId: form.productId, quantity: Number(form.quantity), batchNumber: form.batchNumber || undefined, expiryDate: form.expiryDate || undefined }]
        }, 'Goods received (GRN posted)', () => selectedWarehouse && fetchStock(selectedWarehouse));
    };

    const createTransfer = () => {
        if (!selectedWarehouse || !form.targetWarehouseId || !form.productId || !(Number(form.quantity) > 0)) return toast.error('Choose a target warehouse, product and quantity');
        submit('/api/inventory/warehouse-transfers', {
            sourceWarehouseId: selectedWarehouse,
            targetWarehouseId: form.targetWarehouseId,
            items: [{ productId: form.productId, quantity: Number(form.quantity) }]
        }, 'Transfer created - awaiting approval', fetchTransfers);
    };

    const [actingTransfer, setActingTransfer] = useState<string | null>(null);
    const { ask, dialog: confirmDialog } = useConfirm();

    // M4.4.4: receiving no longer posts an empty body from this list. Receipt (cumulative per line), shortage handling and
    // resolution live on the transfer detail page; this list only approves, dispatches and cancels.
    const transferActionRef = useRef(false);
    const transferAction = async (transfer: Transfer, action: 'approve' | 'dispatch' | 'cancel') => {
        if (transferActionRef.current || actingTransfer) return; // one action at a time: a double click must not send two requests
        transferActionRef.current = true;
        try {
            let body: Record<string, unknown> = {};
            if (action === 'cancel') {
                const r = await ask({
                    title: `Cancel transfer ${transfer.transferNumber}?`,
                    description: 'Only transfers that have not been dispatched can be cancelled. No stock moves.',
                    confirmLabel: 'Cancel transfer', destructive: true,
                    fields: [{ name: 'reason', label: 'Reason', required: true, minLength: 5 }]
                });
                if (!r) return;
                body = { reason: r.values.reason };
            }
            setActingTransfer(transfer.id);
            try {
                await api.request(`/api/inventory/warehouse-transfers/${transfer.id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
                toast.success(action === 'cancel' ? 'Transfer cancelled' : `Transfer ${action} successful`);
            } catch (error: any) {
                toast.error(describeApiError(error, `Failed to ${action} transfer`));
            } finally {
                setActingTransfer(null);
                await fetchTransfers();
                if (selectedWarehouse) fetchStock(selectedWarehouse);
            }
        } finally {
            transferActionRef.current = false;
        }
    };

    const nextAction = (status: string): 'approve' | 'dispatch' | null =>
        status === 'PENDING' ? 'approve' : status === 'APPROVED' ? 'dispatch' : null;
    const { user } = useAuth();
    const mayApprove = canApproveTransfer(user?.role);
    const mayOperate = canOperateTransfer(user?.role);

    const warehouseName = (id?: string | null) => warehouses.find((w) => w.id === id)?.name || '-';
    const stockProducts = Array.from(new Map(stock.filter((s) => s.stockStatus === 'SALEABLE').map((s) => [s.productId, s.product.name])).entries());

    return (
        <div className="p-6 space-y-6">
            {confirmDialog}
            <div className="flex justify-between items-center">
                <h1 className="text-3xl font-bold">Warehouse Management</h1>
                <Button onClick={() => setDialog('warehouse')}>
                    <Plus className="mr-2 h-4 w-4" /> Add Warehouse
                </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <Card className="md:col-span-1">
                    <CardHeader>
                        <CardTitle>Warehouses</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            {warehouses.map((w) => (
                                <div
                                    key={w.id}
                                    className={`p-3 rounded-lg cursor-pointer border ${selectedWarehouse === w.id ? 'bg-blue-500/15 border-blue-500 text-foreground' : 'hover:bg-muted'}`}
                                    onClick={() => setSelectedWarehouse(w.id)}
                                >
                                    <div className="font-medium">{w.name}</div>
                                    <div className="text-sm text-muted-foreground">{w.location || 'No location'}</div>
                                </div>
                            ))}
                            {warehouses.length === 0 && <p className="text-sm text-muted-foreground">No warehouses yet. Add one to start receiving stock.</p>}
                        </div>
                    </CardContent>
                </Card>

                <Card className="md:col-span-2">
                    <CardHeader className="flex flex-row items-center justify-between">
                        <CardTitle>Stock Levels</CardTitle>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" disabled={!selectedWarehouse || warehouses.length < 2} onClick={() => setDialog('transfer')}>
                                <Truck className="mr-2 h-4 w-4" /> Transfer Stock
                            </Button>
                            <Button variant="outline" size="sm" disabled={!selectedWarehouse} onClick={() => setDialog('receive')}>
                                <Package className="mr-2 h-4 w-4" /> Receive Stock
                            </Button>
                        </div>
                    </CardHeader>
                    <CardContent>
                        {loading ? (
                            <div className="text-center py-8">Loading stock...</div>
                        ) : (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Product</TableHead>
                                        <TableHead>Batch</TableHead>
                                        <TableHead>Expiry</TableHead>
                                        <TableHead>Status</TableHead>
                                        <TableHead className="text-right">Quantity</TableHead>
                                        <TableHead className="text-right">Value</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {stock.map((item) => (
                                        <TableRow key={item.id}>
                                            <TableCell className="font-medium">{item.product.name}<div className="text-xs text-muted-foreground">{item.product.sku || item.product.itemCode || ''}</div></TableCell>
                                            <TableCell>{item.batchKey === 'NO_BATCH' ? '--' : item.batchNumber || item.batchKey}</TableCell>
                                            <TableCell>{item.expiryDate ? new Date(item.expiryDate).toLocaleDateString() : '--'}</TableCell>
                                            <TableCell><Badge className={statusTone[item.stockStatus]}>{item.stockStatus}</Badge></TableCell>
                                            <TableCell className="text-right">{item.quantity}</TableCell>
                                            <TableCell className="text-right">{money(item.quantity * Number(item.product.price || 0))}</TableCell>
                                        </TableRow>
                                    ))}
                                    {stock.length === 0 && (
                                        <TableRow>
                                            <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                                                No stock items found in this warehouse.
                                            </TableCell>
                                        </TableRow>
                                    )}
                                </TableBody>
                            </Table>
                        )}
                    </CardContent>
                </Card>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle>Warehouse Transfers</CardTitle>
                </CardHeader>
                <CardContent>
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Number</TableHead>
                                <TableHead>From</TableHead>
                                <TableHead>To</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">Dispatched / Received</TableHead>
                                <TableHead />
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {transfers.map((t) => {
                                const action = nextAction(t.status);
                                return (
                                    <TableRow key={t.id} data-testid={`transfer-row-${t.transferNumber || t.id}`}>
                                        <TableCell><Link href={`/dashboard/warehouse/transfers/${t.id}`} className="text-blue-600 underline" data-testid="transfer-open">{t.transferNumber || t.id.slice(0, 8)}</Link></TableCell>
                                        <TableCell>{t.sourceWarehouse?.name || warehouseName(t.sourceWarehouseId)}</TableCell>
                                        <TableCell>{t.targetWarehouse?.name || warehouseName(t.targetWarehouseId)}</TableCell>
                                        <TableCell><Badge className={(TRANSFER_STATUS_LABELS[t.status] || { tone: '' }).tone} data-testid="transfer-row-status">{(TRANSFER_STATUS_LABELS[t.status] || { label: t.status }).label}</Badge></TableCell>
                                        <TableCell className="text-right">
                                            {t.items.reduce((s, i) => s + i.dispatchedQty, 0)} / {t.items.reduce((s, i) => s + i.receivedQty, 0)}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            {action === 'approve' && mayApprove && <Button size="sm" variant="outline" disabled={!!actingTransfer} onClick={() => transferAction(t, 'approve')}>Approve</Button>}
                                            {action === 'dispatch' && mayOperate && <Button size="sm" variant="outline" disabled={!!actingTransfer} onClick={() => transferAction(t, 'dispatch')}>Dispatch</Button>}
                                            {(t.status === 'PENDING' || t.status === 'APPROVED') && mayOperate && <Button size="sm" variant="ghost" className="ml-1 text-red-600" disabled={!!actingTransfer} onClick={() => transferAction(t, 'cancel')}>Cancel</Button>}
                                            {(t.status === 'IN_TRANSIT' || t.status === 'PARTIALLY_RECEIVED') && (
                                                <Button asChild size="sm" variant="outline" className="ml-1"><Link href={`/dashboard/warehouse/transfers/${t.id}`} data-testid="transfer-receive-link">{t.status === 'IN_TRANSIT' ? 'Receive' : 'Receive / resolve'}</Link></Button>
                                            )}
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                            {transfers.length === 0 && (
                                <TableRow><TableCell colSpan={6} className="text-center py-6 text-muted-foreground">No transfers.</TableCell></TableRow>
                            )}
                        </TableBody>
                    </Table>
                </CardContent>
            </Card>

            <Dialog open={dialog === 'warehouse'} onOpenChange={(open) => !open && closeDialog()}>
                <DialogContent>
                    <DialogHeader><DialogTitle>Add warehouse</DialogTitle></DialogHeader>
                    <div className="space-y-3">
                        <div className="space-y-1"><Label>Name *</Label><Input value={form.name || ''} onChange={(e) => set('name', e.target.value)} /></div>
                        <div className="space-y-1"><Label>Location</Label><Input value={form.location || ''} onChange={(e) => set('location', e.target.value)} /></div>
                    </div>
                    <DialogFooter><Button disabled={busy} onClick={addWarehouse}>Create</Button></DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={dialog === 'receive'} onOpenChange={(open) => !open && closeDialog()}>
                <DialogContent>
                    <DialogHeader><DialogTitle>Receive stock into {warehouseName(selectedWarehouse)}</DialogTitle></DialogHeader>
                    <div className="space-y-3">
                        <div className="space-y-1">
                            <Label>Product *</Label>
                            <Select value={form.productId || ''} onValueChange={(v) => set('productId', v)}>
                                <SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger>
                                <SelectContent>{products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1"><Label>Quantity *</Label><Input type="number" min="1" value={form.quantity || ''} onChange={(e) => set('quantity', e.target.value)} /></div>
                            <div className="space-y-1"><Label>Supplier doc no.</Label><Input value={form.supplierDocNo || ''} onChange={(e) => set('supplierDocNo', e.target.value)} /></div>
                            <div className="space-y-1"><Label>Batch</Label><Input value={form.batchNumber || ''} onChange={(e) => set('batchNumber', e.target.value)} /></div>
                            <div className="space-y-1"><Label>Expiry date</Label><Input type="date" value={form.expiryDate || ''} onChange={(e) => set('expiryDate', e.target.value)} /></div>
                        </div>
                    </div>
                    <DialogFooter><Button disabled={busy} onClick={receiveStock}>Post GRN</Button></DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={dialog === 'transfer'} onOpenChange={(open) => !open && closeDialog()}>
                <DialogContent>
                    <DialogHeader><DialogTitle>Transfer from {warehouseName(selectedWarehouse)}</DialogTitle></DialogHeader>
                    <div className="space-y-3">
                        <div className="space-y-1">
                            <Label>To warehouse *</Label>
                            <Select value={form.targetWarehouseId || ''} onValueChange={(v) => set('targetWarehouseId', v)}>
                                <SelectTrigger><SelectValue placeholder="Select warehouse" /></SelectTrigger>
                                <SelectContent>{warehouses.filter((w) => w.id !== selectedWarehouse).map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1">
                            <Label>Product *</Label>
                            <Select value={form.productId || ''} onValueChange={(v) => set('productId', v)}>
                                <SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger>
                                <SelectContent>{stockProducts.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1"><Label>Quantity *</Label><Input type="number" min="1" value={form.quantity || ''} onChange={(e) => set('quantity', e.target.value)} /></div>
                    </div>
                    <DialogFooter><Button disabled={busy} onClick={createTransfer}>Create transfer</Button></DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
