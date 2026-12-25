'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Clock, CheckCircle, XCircle, Plus, Truck } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useConfirm } from '@/components/confirm-dialog';

export default function LoadRequestsPage() {
    const router = useRouter();
    const [requests, setRequests] = useState<any[]>([]);
    const [warehouses, setWarehouses] = useState<any[]>([]);
    const [warehouseFor, setWarehouseFor] = useState<Record<string, string>>({});
    const [approved, setApproved] = useState<Record<string, number>>({});
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState<string | null>(null);

    const fetchRequests = useCallback(async () => {
        try {
            const [data, w] = await Promise.all([apiClient.request('/api/inventory/load-requests'), apiClient.request('/api/warehouse').catch(() => [])]);
            setRequests(Array.isArray(data) ? data : []);
            setWarehouses(Array.isArray(w) ? w : []);
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load requests');
        } finally {
            setLoading(false);
        }
    }, []);
    useEffect(() => { fetchRequests(); }, [fetchRequests]);

    const { ask, dialog } = useConfirm();

    const act = async (req: any, action: 'approve' | 'issue' | 'reject') => {
        let body: any = {};
        if (action === 'approve') {
            body = { warehouseId: warehouseFor[req.id] || undefined, items: req.items.map((i: any) => ({ id: i.id, approvedQty: approved[i.id] ?? i.quantity })) };
        } else if (action === 'issue') {
            const chosen = warehouseFor[req.id] || req.warehouseId || undefined;
            if (!chosen && warehouses.length > 1) {
                toast.error('Choose the warehouse to issue the stock from');
                return;
            }
            body = { warehouseId: chosen };
        } else {
            const r = await ask({ title: 'Reject load request', confirmLabel: 'Reject', destructive: true, fields: [{ name: 'reason', label: 'Reason for rejecting this request', required: true, minLength: 3 }] });
            if (!r) return;
            body = { reason: r.values.reason };
        }
        if (busy) return; // one action at a time (double-click safe)
        setBusy(req.id);
        try {
            await apiClient.request(`/api/inventory/load-requests/${req.id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
            toast.success(action === 'issue' ? 'Stock issued and loaded onto the van' : action === 'approve' ? 'Request approved - ready to issue' : 'Request rejected');
            fetchRequests();
        } catch (error: any) {
            toast.error(error?.message || `Failed to ${action}`);
        } finally {
            setBusy(null);
        }
    };

    const badge = (status: string) => {
        const variants: Record<string, any> = { PENDING: 'secondary', APPROVED: 'default', LOADED: 'outline', REJECTED: 'destructive', CANCELLED: 'destructive' };
        return <Badge variant={variants[status] || 'secondary'}>{status}</Badge>;
    };

    if (loading) return <div className="p-6">Loading...</div>;

    return (
        <div className="p-6 space-y-6">
      {dialog}
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" onClick={() => router.back()}><ArrowLeft className="h-4 w-4 mr-2" />Back</Button>
                    <div>
                        <h1 className="text-3xl font-bold text-foreground">Load Requests</h1>
                        <p className="text-muted-foreground mt-1">Request, approve, then issue stock from a warehouse to the van. Approval alone does not move stock.</p>
                    </div>
                </div>
                <Button onClick={() => router.push('/dashboard/van-stock/load-requests/add')}><Plus className="h-4 w-4 mr-2" />New Request</Button>
            </div>

            <div className="grid gap-4">
                {requests.map((req) => (
                    <Card key={req.id}>
                        <CardHeader>
                            <div className="flex items-center justify-between">
                                <div>
                                    <CardTitle className="text-lg">{req.requestNo}</CardTitle>
                                    <p className="text-sm text-muted-foreground mt-1">Salesman: {req.salesman?.name}</p>
                                </div>
                                {badge(req.status)}
                            </div>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div className="bg-muted p-4 rounded-lg grid gap-2">
                                {req.items.map((item: any) => (
                                    <div key={item.id} className="flex items-center justify-between text-sm gap-3">
                                        <span>{item.product?.name}</span>
                                        <span className="flex items-center gap-3">
                                            <span>Requested {item.quantity}</span>
                                            {req.status === 'PENDING'
                                                ? <Input className="w-24" type="number" min="0" max={item.quantity} value={approved[item.id] ?? item.quantity} onChange={(e) => setApproved((p) => ({ ...p, [item.id]: Math.max(0, Math.min(item.quantity, Number(e.target.value) || 0)) }))} />
                                                : <span className="font-medium">Approved {item.approvedQty ?? '-'}</span>}
                                            {['LOADED'].includes(req.status) && <span className="font-medium">Issued {item.issuedQty}</span>}
                                        </span>
                                    </div>
                                ))}
                            </div>

                            {['PENDING', 'APPROVED'].includes(req.status) && warehouses.length > 1 && (
                                <Select value={warehouseFor[req.id] || req.warehouseId || ''} onValueChange={(v) => setWarehouseFor((p) => ({ ...p, [req.id]: v }))}>
                                    <SelectTrigger className="w-[260px]"><SelectValue placeholder="Issue from warehouse" /></SelectTrigger>
                                    <SelectContent>{warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent>
                                </Select>
                            )}

                            <div className="flex justify-end gap-2">
                                {req.status === 'PENDING' && (
                                    <>
                                        <Button variant="destructive" size="sm" disabled={busy === req.id} onClick={() => act(req, 'reject')}><XCircle className="h-4 w-4 mr-2" />Reject</Button>
                                        <Button size="sm" disabled={busy === req.id} onClick={() => act(req, 'approve')}><CheckCircle className="h-4 w-4 mr-2" />Approve</Button>
                                    </>
                                )}
                                {req.status === 'APPROVED' && <Button size="sm" disabled={busy === req.id} onClick={() => act(req, 'issue')}><Truck className="h-4 w-4 mr-2" />Issue &amp; load van</Button>}
                            </div>
                        </CardContent>
                    </Card>
                ))}
                {requests.length === 0 && (
                    <Card><CardContent className="flex flex-col items-center justify-center py-12"><Clock className="h-12 w-12 text-muted-foreground mb-4" /><p className="text-muted-foreground">No load requests found</p></CardContent></Card>
                )}
            </div>
        </div>
    );
}
