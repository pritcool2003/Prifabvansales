'use client';

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { ShieldCheck } from 'lucide-react';

const TYPES = ['ALL', 'GRN', 'VAN_LOAD', 'SALE', 'DELIVERY', 'UNLOAD', 'TRANSFER', 'WH_TRANSFER_DISPATCH', 'WH_TRANSFER_RECEIPT', 'RETURN_GOOD', 'RETURN_DAMAGED', 'EXPIRY', 'ADJUSTMENT', 'OPENING_BALANCE', 'REVERSAL'];

const shortLocation = (value?: string | null) => {
    if (!value) return '-';
    const [kind, id, status] = value.split(':');
    return id ? `${kind} ${id.slice(0, 6)}${status ? ` (${status.toLowerCase()})` : ''}` : kind;
};

export default function StockLedgerPage() {
    const [rows, setRows] = useState<any[]>([]);
    const [type, setType] = useState('ALL');
    const [loading, setLoading] = useState(true);
    const [integrity, setIntegrity] = useState<any | null>(null);
    const [checking, setChecking] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const query = type === 'ALL' ? '' : `&movement_type=${type}`;
            setRows(await apiClient.request(`/api/stock-ledger?limit=200${query}`));
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load the stock ledger');
        } finally {
            setLoading(false);
        }
    }, [type]);

    useEffect(() => { load(); }, [load]);

    const runIntegrityCheck = async () => {
        setChecking(true);
        try {
            setIntegrity(await apiClient.request('/api/inventory/integrity'));
        } catch (error: any) {
            toast.error(error?.message || 'Integrity check failed (requires a stock report permission)');
        } finally {
            setChecking(false);
        }
    };

    return (
        <div className="p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-3xl font-bold">Stock Ledger</h1>
                    <p className="text-muted-foreground mt-1">Every stock movement with source, destination, reference and user. Balances are verified against this history.</p>
                </div>
                <div className="flex items-center gap-2">
                    <Select value={type} onValueChange={setType}>
                        <SelectTrigger className="w-[220px]"><SelectValue /></SelectTrigger>
                        <SelectContent>{TYPES.map((t) => <SelectItem key={t} value={t}>{t === 'ALL' ? 'All movements' : t}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button variant="outline" onClick={runIntegrityCheck} disabled={checking}>
                        <ShieldCheck className="h-4 w-4 mr-2" /> {checking ? 'Checking...' : 'Verify integrity'}
                    </Button>
                </div>
            </div>

            {integrity && (
                <Card className={integrity.ok ? 'border-green-500' : 'border-red-500'}>
                    <CardHeader><CardTitle>{integrity.ok ? 'Balances agree with the ledger' : 'Differences found'}</CardTitle></CardHeader>
                    <CardContent className="text-sm space-y-2">
                        <p>{integrity.checkedLedgerEntries} ledger entries replayed.</p>
                        {integrity.drift?.slice(0, 20).map((d: any, i: number) => (
                            <p key={i} className="text-red-700">{shortLocation(d.location)} / product {d.productId.slice(0, 8)} / batch {d.batchKey}: balance {d.balance}, ledger {d.ledgerReplay} (difference {d.difference})</p>
                        ))}
                        {integrity.negatives?.warehouse?.length > 0 && <p className="text-red-700">{integrity.negatives.warehouse.length} negative warehouse balance(s).</p>}
                        {!integrity.ok && <p className="text-muted-foreground">Stock that pre-dates the ledger shows up here until an opening balance is posted.</p>}
                    </CardContent>
                </Card>
            )}

            <Card>
                <CardContent className="pt-6">
                    {loading ? <div className="py-8 text-center">Loading...</div> : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>When</TableHead><TableHead>Type</TableHead><TableHead>Product</TableHead><TableHead>Batch</TableHead>
                                    <TableHead>From</TableHead><TableHead>To</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Reference</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {rows.map((r) => (
                                    <TableRow key={r.id}>
                                        <TableCell className="whitespace-nowrap">{new Date(r.createdAt).toLocaleString()}</TableCell>
                                        <TableCell><Badge variant="outline">{r.movementType}</Badge>{r.reversedAt && <Badge variant="destructive" className="ml-1">reversed</Badge>}</TableCell>
                                        <TableCell>{r.product?.name || r.productId.slice(0, 8)}</TableCell>
                                        <TableCell>{r.batchKey === 'NO_BATCH' ? '-' : r.batchNumber || r.batchKey}</TableCell>
                                        <TableCell>{shortLocation(r.fromLocation)}</TableCell>
                                        <TableCell>{shortLocation(r.toLocation)}</TableCell>
                                        <TableCell className="text-right font-medium">{r.quantity}</TableCell>
                                        <TableCell className="text-xs text-muted-foreground">{r.referenceType ? `${r.referenceType} ${String(r.referenceId || '').slice(0, 8)}` : ''}{r.notes ? ` - ${r.notes}` : ''}</TableCell>
                                    </TableRow>
                                ))}
                                {rows.length === 0 && <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">No movements found.</TableCell></TableRow>}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
