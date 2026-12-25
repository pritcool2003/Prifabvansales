'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Calendar, CheckCircle, Landmark, XCircle, Ban } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useConfirm } from '@/components/confirm-dialog';

type PDC = {
    id: string;
    receiptNo?: string | null;
    chequeNo: string;
    bankName: string;
    amount: number | string;
    dueDate: string;
    status: 'PENDING' | 'DEPOSITED' | 'REALIZED' | 'BOUNCED' | 'CANCELLED';
    depositRef?: string | null;
    bounceReason?: string | null;
    customer?: { name?: string | null } | null;
};

const STATUS_FILTERS = ['PENDING', 'DEPOSITED', 'REALIZED', 'BOUNCED', 'CANCELLED'] as const;

const statusStyle: Record<PDC['status'], string> = {
    PENDING: 'bg-amber-100 text-amber-800',
    DEPOSITED: 'bg-blue-100 text-blue-800',
    REALIZED: 'bg-green-100 text-green-800',
    BOUNCED: 'bg-red-100 text-red-800',
    CANCELLED: 'bg-slate-100 text-slate-700'
};

export default function PDCPage() {
    const router = useRouter();
    const [pdcs, setPdcs] = useState<PDC[]>([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<(typeof STATUS_FILTERS)[number]>('PENDING');
    const [busyId, setBusyId] = useState<string | null>(null);

    const fetchPDCs = useCallback(async () => {
        setLoading(true);
        try {
            const data = await apiClient.request(`/api/pdcs?status=${filter}`);
            setPdcs(Array.isArray(data) ? data : []);
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load PDCs');
        } finally {
            setLoading(false);
        }
    }, [filter]);

    useEffect(() => {
        fetchPDCs();
    }, [fetchPDCs]);

    const { ask, dialog } = useConfirm();

    const act = async (pdc: PDC, action: 'deposit' | 'realize' | 'bounce' | 'cancel') => {
        if (busyId) return; // one action at a time: a double click must not send two requests
        let body: Record<string, unknown> = {};
        if (action === 'deposit') {
            const r = await ask({ title: `Deposit cheque ${pdc.chequeNo}`, description: 'Record the bank deposit.', confirmLabel: 'Deposit', fields: [{ name: 'ref', label: 'Bank deposit slip / reference (optional)' }] });
            if (!r) return;
            body = { deposit_ref: r.values.ref || undefined };
        } else if (action === 'realize') {
            const r = await ask({ title: `Realize cheque ${pdc.chequeNo}`, description: "Confirm that the bank has realized this cheque. The amount will be applied to the customer's account.", confirmLabel: 'Realized' });
            if (!r) return;
        } else if (action === 'bounce') {
            const r = await ask({ title: `Cheque ${pdc.chequeNo} bounced`, description: 'The receipt is reversed and, if you enter charges, a debit note is raised.', confirmLabel: 'Record bounce', destructive: true,
                fields: [{ name: 'reason', label: 'Reason for bounce / return', required: true, minLength: 3 }, { name: 'charges', label: 'Bank charges to recover (AED, optional)', type: 'number' }] });
            if (!r) return;
            body = { reason: r.values.reason, charges: r.values.charges ? Number(r.values.charges) : undefined };
        } else {
            const r = await ask({ title: `Cancel cheque ${pdc.chequeNo}`, description: 'The cheque is returned to the customer.', confirmLabel: 'Cancel cheque', destructive: true, fields: [{ name: 'reason', label: 'Reason', required: true, minLength: 3 }] });
            if (!r) return;
            body = { reason: r.values.reason };
        }

        setBusyId(pdc.id);
        try {
            await apiClient.request(`/api/pdcs/${pdc.id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
            toast.success(`PDC ${action} successful`);
            await fetchPDCs();
        } catch (error: any) {
            toast.error(error?.message || `Failed to ${action} PDC`);
        } finally {
            setBusyId(null);
        }
    };

    const today = new Date();
    today.setHours(23, 59, 59, 999);

    return (
        <div className="p-6 space-y-6">
            {dialog}
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <div>
                    <h1 className="text-3xl font-bold text-foreground">PDC Tracker</h1>
                    <p className="text-muted-foreground mt-1">Post-dated cheques: in hand, deposited, realized or bounced</p>
                </div>
            </div>

            <div className="flex flex-wrap gap-2">
                {STATUS_FILTERS.map((status) => (
                    <Button key={status} size="sm" variant={filter === status ? 'default' : 'outline'} onClick={() => setFilter(status)}>
                        {status.charAt(0) + status.slice(1).toLowerCase()}
                    </Button>
                ))}
            </div>

            {loading ? (
                <div>Loading...</div>
            ) : (
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {pdcs.map((pdc) => {
                        const due = new Date(pdc.dueDate);
                        const isDue = due <= today;
                        const busy = busyId === pdc.id;
                        return (
                            <Card key={pdc.id} className="hover:shadow-lg transition-shadow">
                                <CardHeader>
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <CardTitle className="text-lg">{pdc.customer?.name || 'Unknown customer'}</CardTitle>
                                            <p className="text-sm text-muted-foreground mt-1">
                                                Cheque #{pdc.chequeNo} · {pdc.bankName}
                                            </p>
                                        </div>
                                        <Badge className={statusStyle[pdc.status]}>{pdc.status}</Badge>
                                    </div>
                                </CardHeader>
                                <CardContent className="space-y-3">
                                    <div className="flex justify-between text-sm">
                                        <span className="text-muted-foreground">Amount</span>
                                        <span className="font-semibold text-lg">AED {Number(pdc.amount).toFixed(2)}</span>
                                    </div>
                                    <div className="flex justify-between text-sm">
                                        <span className="text-muted-foreground">Due date</span>
                                        <span className="flex items-center gap-1">
                                            <Calendar className="h-3 w-3" />
                                            {due.toLocaleDateString()}
                                        </span>
                                    </div>
                                    {pdc.receiptNo && (
                                        <div className="flex justify-between text-sm">
                                            <span className="text-muted-foreground">Receipt</span>
                                            <span>{pdc.receiptNo}</span>
                                        </div>
                                    )}
                                    {pdc.bounceReason && <p className="text-sm text-red-700">Bounced: {pdc.bounceReason}</p>}

                                    <div className="flex flex-wrap gap-2 pt-2">
                                        {pdc.status === 'PENDING' && (
                                            <>
                                                <Button size="sm" disabled={busy || !isDue} title={isDue ? '' : 'Not yet due'} onClick={() => act(pdc, 'deposit')}>
                                                    <Landmark className="h-4 w-4 mr-1" /> Deposit
                                                </Button>
                                                <Button size="sm" variant="outline" disabled={busy} onClick={() => act(pdc, 'cancel')}>
                                                    <Ban className="h-4 w-4 mr-1" /> Return to customer
                                                </Button>
                                            </>
                                        )}
                                        {pdc.status === 'DEPOSITED' && (
                                            <Button size="sm" disabled={busy} onClick={() => act(pdc, 'realize')}>
                                                <CheckCircle className="h-4 w-4 mr-1" /> Realized
                                            </Button>
                                        )}
                                        {['PENDING', 'DEPOSITED', 'REALIZED'].includes(pdc.status) && (
                                            <Button size="sm" variant="destructive" disabled={busy} onClick={() => act(pdc, 'bounce')}>
                                                <XCircle className="h-4 w-4 mr-1" /> Bounced
                                            </Button>
                                        )}
                                    </div>
                                </CardContent>
                            </Card>
                        );
                    })}
                </div>
            )}

            {!loading && pdcs.length === 0 && (
                <Card>
                    <CardContent className="flex flex-col items-center justify-center py-12">
                        <CheckCircle className="h-12 w-12 text-green-500 mb-4" />
                        <p className="text-muted-foreground">No {filter.toLowerCase()} PDCs found</p>
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
