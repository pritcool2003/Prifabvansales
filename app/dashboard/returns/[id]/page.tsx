'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, CheckCircle, XCircle, User, FileText, Package, FileX, AlertTriangle, Info } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useConfirm } from '@/components/confirm-dialog';
import { useAuth } from '@/components/providers/auth-provider';
import { canApproveReturn, canInspectReturn, creditNoteBadgeClass, describeApiError, isCreditNoteVoided } from '@/lib/workflow-permissions';

export default function ReturnDetailPage() {
    const router = useRouter();
    const params = useParams();
    const [salesReturn, setSalesReturn] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState(false);
    const busy = useRef(false); // synchronous re-entry guard: a double click can never send two requests
    const { user } = useAuth();
    const mayApprove = canApproveReturn(user?.role);
    const mayInspect = canInspectReturn(user?.role);
    const [warehouses, setWarehouses] = useState<any[]>([]);
    const [inspectionWarehouse, setInspectionWarehouse] = useState('');
    const [inspection, setInspection] = useState<Record<string, { saleable: number; damaged: number; expired: number; rejected: number }>>({});

    useEffect(() => {
        if (params.id) {
            fetchReturn();
        }
    }, [params.id]);

    const fetchReturn = async () => {
        try {
            const data = await apiClient.request(`/api/returns/${params.id}`);
            setSalesReturn(data);
        } catch (error) {
            toast.error(describeApiError(error, 'Failed to load return details'));
        } finally {
            setLoading(false);
        }
    };

    // Inspection panel: only for approved, not-yet-inspected returns
    useEffect(() => {
        if (mayInspect && salesReturn?.status === 'APPROVED' && salesReturn.inspectionStatus !== 'INSPECTED') {
            apiClient.request('/api/warehouse').then((w: any) => {
                const list = Array.isArray(w) ? w : [];
                setWarehouses(list);
                if (list.length === 1) setInspectionWarehouse(list[0].id);
            }).catch(() => setWarehouses([]));
            setInspection(Object.fromEntries((salesReturn.items || []).map((item: any) => [item.id, { saleable: item.quantity, damaged: 0, expired: 0, rejected: 0 }])));
        }
    }, [salesReturn, mayInspect]);

    const submitInspection = async () => {
        if (busy.current) return;
        if (!inspectionWarehouse) return toast.error('Choose the receiving warehouse');
        for (const item of salesReturn.items) {
            const q = inspection[item.id];
            if (!q || q.saleable + q.damaged + q.expired + q.rejected !== item.quantity) {
                return toast.error(`${item.product?.name || 'Item'}: quantities must add up to ${item.quantity}`);
            }
        }
        busy.current = true;
        setProcessing(true);
        try {
            await apiClient.request(`/api/inventory/returns/${params.id}/inspect`, {
                method: 'POST',
                body: JSON.stringify({
                    warehouseId: inspectionWarehouse,
                    items: salesReturn.items.map((item: any) => ({
                        returnItemId: item.id,
                        saleableQty: inspection[item.id].saleable,
                        damagedQty: inspection[item.id].damaged,
                        expiredQty: inspection[item.id].expired,
                        rejectedQty: inspection[item.id].rejected
                    }))
                })
            });
            toast.success('Inspection saved and stock updated');
            fetchReturn();
        } catch (error: any) {
            toast.error(describeApiError(error, 'Failed to save inspection'));
            fetchReturn(); // a refused replay usually means it was already inspected: show the current state
        } finally {
            busy.current = false;
            setProcessing(false);
        }
    };

    const setQty = (itemId: string, key: 'saleable' | 'damaged' | 'expired' | 'rejected', value: string) =>
        setInspection((prev) => ({ ...prev, [itemId]: { ...prev[itemId], [key]: Math.max(0, parseInt(value, 10) || 0) } }));

    const { ask, dialog } = useConfirm();

    const handleStatusUpdate = async (status: string) => {
        if (busy.current) return; // double-click safe, also while the confirmation dialog is open
        busy.current = true;
        try {
            const approving = status === 'APPROVED';
            const r = await ask({
                title: approving ? 'Approve this return?' : 'Reject this return?',
                description: approving
                    ? 'Approval creates a credit note in "Pending Approval". The customer balance does not change until that credit note is approved, and no stock is restored until the return is inspected.'
                    : 'Rejecting is final: no credit note is created and no stock is restored.',
                confirmLabel: approving ? 'Approve return' : 'Reject return',
                destructive: !approving
            });
            if (!r) return;

            setProcessing(true);
            try {
                const result = await apiClient.request(`/api/returns/${params.id}/status`, {
                    method: 'PATCH',
                    body: JSON.stringify({ status })
                });
                if (approving && result?.creditNote?.number) toast.success(`Return approved. Credit note ${result.creditNote.number} was created and is Pending Approval.`);
                else toast.success(`Return ${status.toLowerCase()} successfully`);
            } catch (error) {
                toast.error(describeApiError(error, 'Failed to update return status'));
            } finally {
                setProcessing(false);
                fetchReturn(); // always show the real state after an attempt (including a refused replay)
            }
        } finally {
            busy.current = false;
        }
    };

    if (loading) return <div className="p-6">Loading...</div>;
    if (!salesReturn) return <div className="p-6">Return not found</div>;
    const evidenceLine = String(salesReturn.notes || '').split('\n').find((line) => line.startsWith('Evidence photo:'));
    const evidenceUrl = evidenceLine ? evidenceLine.replace('Evidence photo:', '').trim() : '';

    const getStatusBadge = (status: string) => {
        const variants: Record<string, any> = {
            PENDING: 'secondary',
            APPROVED: 'default',
            REJECTED: 'destructive',
            COMPLETED: 'outline',
        };
        return <Badge variant={variants[status] || 'secondary'} data-testid="return-status">{status}</Badge>;
    };

    return (
        <div className="p-6 space-y-6">
      {dialog}
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <div className="flex-1">
                    <h1 className="text-3xl font-bold text-foreground">Return Details</h1>
                    <p className="text-muted-foreground mt-1">{salesReturn.returnNumber}</p>
                </div>
                {getStatusBadge(salesReturn.status)}
            </div>

            <div className="grid gap-6 md:grid-cols-2">
                {/* Return Info */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <FileText className="h-5 w-5" />
                            Return Information
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">Date:</span>
                            <span>{new Date(salesReturn.date).toLocaleDateString()}</span>
                        </div>
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">Reason:</span>
                            <span>{salesReturn.reason || 'N/A'}</span>
                        </div>
                        {salesReturn.notes && (
                            <div>
                                <span className="text-muted-foreground">Notes:</span>
                                <p className="mt-1">{salesReturn.notes}</p>
                            </div>
                        )}
                        {evidenceUrl && (
                            <div>
                                <span className="text-muted-foreground">Evidence:</span>
                                <a className="block mt-1 text-blue-600 underline" href={evidenceUrl} target="_blank" rel="noreferrer">
                                    Open return photo evidence
                                </a>
                            </div>
                        )}
                    </CardContent>
                </Card>

                {/* Customer Info */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <User className="h-5 w-5" />
                            Customer Information
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">Name:</span>
                            <span className="font-semibold">{salesReturn.customer.name}</span>
                        </div>
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">Code:</span>
                            <span>{salesReturn.customer.customerCode || 'N/A'}</span>
                        </div>
                        {salesReturn.invoice && (
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Invoice Ref:</span>
                                <span data-testid="return-invoice-ref">{salesReturn.invoice.invoiceNo}</span>
                            </div>
                        )}
                    </CardContent>
                </Card>

                {/* Items */}
                <Card className="md:col-span-2">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <Package className="h-5 w-5" />
                            Returned Items
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            {salesReturn.items.map((item: any) => (
                                <div key={item.id} className="flex justify-between items-center p-3 bg-muted rounded">
                                    <div>
                                        <p className="font-semibold">{item.product.name}</p>
                                        <p className="text-sm text-muted-foreground">
                                            Qty: {item.quantity} | Condition: {item.condition}
                                        </p>
                                        {item.reason && <p className="text-xs text-muted-foreground">Reason: {item.reason}</p>}
                                    </div>
                                    <div className="text-right">
                                        <p className="font-semibold">AED {Number(item.totalPrice).toFixed(2)}</p>
                                        <p className="text-xs text-muted-foreground">@ AED {Number(item.unitPrice).toFixed(2)}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div className="mt-4 pt-4 border-t flex justify-between items-center">
                            <span className="font-bold">Total Refund Amount:</span>
                            <span className="text-xl font-bold">AED {Number(salesReturn.totalAmount).toFixed(2)}</span>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {salesReturn.creditNote && isCreditNoteVoided(salesReturn.creditNote.status) && (
                <div role="alert" data-testid="credit-note-warning" className="rounded-md border border-red-300 bg-red-50 p-4 text-red-900 flex gap-3">
                    <AlertTriangle className="h-5 w-5 mt-0.5 shrink-0" />
                    <div>
                        <p className="font-semibold">Credit note {salesReturn.creditNote.number} was {salesReturn.creditNote.status.toLowerCase()}.</p>
                        <p className="text-sm mt-1">This return stays <strong>{salesReturn.status}</strong> and any stock already posted by inspection is <strong>not</strong> reversed. The customer has received <strong>no credit</strong> for these goods. Contact accounts if this is not intended.</p>
                    </div>
                </div>
            )}

            {salesReturn.creditNote && (
                <Card data-testid="credit-note-card">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <FileX className="h-5 w-5" />
                            Credit note
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <Link href={`/dashboard/credit-notes/${salesReturn.creditNote.id}`} className="font-semibold text-blue-600 underline" data-testid="credit-note-link">
                                    {salesReturn.creditNote.number}
                                </Link>
                                <span className="ml-3 text-muted-foreground" data-testid="credit-note-amount">AED {Number(salesReturn.creditNote.totalIncVat).toFixed(2)}</span>
                            </div>
                            <Badge className={creditNoteBadgeClass(salesReturn.creditNote.status)} data-testid="credit-note-status">{salesReturn.creditNote.status}</Badge>
                        </div>
                        {salesReturn.creditNote.status === 'Pending Approval' && (
                            <p className="text-sm text-muted-foreground flex gap-2" data-testid="credit-note-pending-explanation">
                                <Info className="h-4 w-4 mt-0.5 shrink-0" />
                                This credit note is waiting for approval. It does not affect the customer&apos;s balance until it is Approved, and it is approved separately from this return and from the inspection below.
                            </p>
                        )}
                        {salesReturn.creditNote.status === 'Approved' && (
                            <p className="text-sm text-muted-foreground">The approved credit has been counted in the customer&apos;s account. Open the credit note for the applied and unapplied amounts.</p>
                        )}
                    </CardContent>
                </Card>
            )}

            {salesReturn.status === 'PENDING' && !mayApprove && (
                <p className="text-sm text-muted-foreground" data-testid="no-approve-note">Waiting for approval by an administrator or accountant.</p>
            )}

            {salesReturn.status === 'PENDING' && mayApprove && (
                <div className="flex gap-4 justify-end">
                    <Button
                        variant="destructive"
                        onClick={() => handleStatusUpdate('REJECTED')}
                        disabled={processing}
                        data-testid="return-reject"
                    >
                        <XCircle className="h-4 w-4 mr-2" />
                        Reject Return
                    </Button>
                    <Button
                        onClick={() => handleStatusUpdate('APPROVED')}
                        disabled={processing}
                        data-testid="return-approve"
                    >
                        <CheckCircle className="h-4 w-4 mr-2" />
                        Approve Return
                    </Button>
                </div>
            )}

            {salesReturn.status === 'APPROVED' && salesReturn.inspectionStatus !== 'INSPECTED' && mayInspect && (
                <Card data-testid="inspection-panel">
                    <CardHeader>
                        <CardTitle>Depot inspection</CardTitle>
                        <p className="text-sm text-muted-foreground">Stock is restored only here, into the bucket you choose. Saleable units go back on sale; damaged and expired units are held separately.</p>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="max-w-sm space-y-1">
                            <span className="text-sm font-medium">Receiving warehouse *</span>
                            <Select value={inspectionWarehouse} onValueChange={setInspectionWarehouse}>
                                <SelectTrigger><SelectValue placeholder="Select warehouse" /></SelectTrigger>
                                <SelectContent>{warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        {salesReturn.items.map((item: any) => (
                            <div key={item.id} className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end border-t pt-3">
                                <div className="col-span-2">
                                    <div className="font-medium">{item.product?.name || 'Item'}</div>
                                    <div className="text-xs text-muted-foreground">Returned: {item.quantity}</div>
                                </div>
                                {(['saleable', 'damaged', 'expired', 'rejected'] as const).map((key) => (
                                    <div key={key} className="space-y-1">
                                        <span className="text-xs capitalize">{key}</span>
                                        <Input type="number" min="0" value={inspection[item.id]?.[key] ?? 0} onChange={(e) => setQty(item.id, key, e.target.value)} />
                                    </div>
                                ))}
                            </div>
                        ))}
                        <div className="flex justify-end">
                            <Button onClick={submitInspection} disabled={processing} data-testid="inspection-submit">Save inspection &amp; restock</Button>
                        </div>
                    </CardContent>
                </Card>
            )}
            {salesReturn.status === 'APPROVED' && salesReturn.inspectionStatus !== 'INSPECTED' && !mayInspect && (
                <p className="text-sm text-muted-foreground" data-testid="no-inspect-note">Waiting for depot inspection by an administrator or accountant. Stock is restored only at inspection.</p>
            )}
            {salesReturn.inspectionStatus === 'INSPECTED' && (
                <p data-testid="inspected-note" className="text-sm text-muted-foreground">Inspected {salesReturn.inspectedAt ? new Date(salesReturn.inspectedAt).toLocaleString() : ''}. Stock has been posted.</p>
            )}
        </div>
    );
}
