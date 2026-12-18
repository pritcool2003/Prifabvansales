'use client';

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';
import { Download, Upload } from 'lucide-react';
import { useConfirm } from '@/components/confirm-dialog';

const money = (n: number | string) => `AED ${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const TEMPLATE = 'item_code,quantity,batch_number,expiry_date,unit_cost,stock_status\n';

export default function OpeningBalancesPage() {
    const [docs, setDocs] = useState<any[]>([]);
    const [warehouses, setWarehouses] = useState<any[]>([]);
    const [kind, setKind] = useState<'WAREHOUSE' | 'VAN'>('WAREHOUSE');
    const [warehouseId, setWarehouseId] = useState('');
    const [salesmanId, setSalesmanId] = useState('');
    const [salesmen, setSalesmen] = useState<any[]>([]);
    const [mode, setMode] = useState<'NEW_ONLY' | 'ALIGN'>('NEW_ONLY');
    const [reference, setReference] = useState('');
    const [csv, setCsv] = useState(TEMPLATE);
    const [busy, setBusy] = useState(false);
    const [problems, setProblems] = useState<string[]>([]);

    const load = useCallback(async () => {
        try {
            const [d, w, u] = await Promise.all([apiClient.request('/api/inventory/opening-balances'), apiClient.request('/api/warehouse'), apiClient.request('/api/users').catch(() => [])]);
            setDocs(Array.isArray(d) ? d : []);
            setWarehouses(Array.isArray(w) ? w : []);
            const users = Array.isArray(u) ? u : u?.data || [];
            setSalesmen(users.filter((x: any) => x.role === 'SALESMAN'));
        } catch (error: any) {
            toast.error(error?.message || 'Failed to load opening balances');
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const downloadTemplate = async () => {
        try {
            const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || ''}/api/inventory/opening-balances/template`, { credentials: 'include' });
            const text = res.ok ? await res.text() : TEMPLATE;
            const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
            const a = document.createElement('a'); a.href = url; a.download = 'opening_balance_template.csv'; a.click(); URL.revokeObjectURL(url);
        } catch {
            toast.error('Could not download the template');
        }
    };

    const onFile = async (file?: File) => { if (file) setCsv(await file.text()); };

    const create = async () => {
        const issues: string[] = [];
        if (kind === 'WAREHOUSE' && !warehouseId) issues.push('Choose the warehouse.');
        if (kind === 'VAN' && !salesmanId) issues.push('Choose the salesman / van.');
        if (!reference.trim()) issues.push('Enter the reference of the stock-take sheet or ERP export.');
        if (csv.trim().split('\n').length < 2) issues.push('Add at least one stock line to the CSV.');
        setProblems(issues);
        if (issues.length) return;
        setBusy(true);
        try {
            await apiClient.request('/api/inventory/opening-balances', { method: 'POST', body: JSON.stringify({ kind, warehouseId: kind === 'WAREHOUSE' ? warehouseId : undefined, salesmanId: kind === 'VAN' ? salesmanId : undefined, mode, reference, csv }) });
            toast.success('Opening balance saved as draft');
            setCsv(TEMPLATE); setReference('');
            load();
        } catch (error: any) {
            const details = error?.details?.errors || error?.data?.details?.errors;
            if (Array.isArray(details)) setProblems(details.map((d: any) => `${d.line}: ${d.error}`));
            toast.error(error?.message || 'Validation failed');
        } finally {
            setBusy(false);
        }
    };

    const { ask, dialog } = useConfirm();
    const [acting, setActing] = useState<string | null>(null);

    const act = async (doc: any, action: 'submit' | 'approve' | 'reject') => {
        let body: any = {};
        if (acting) return; // one action at a time (double-click safe)
        if (action === 'reject') {
            const r = await ask({ title: `Reject ${doc.number}`, confirmLabel: 'Reject', destructive: true, fields: [{ name: 'reason', label: 'Reason for rejection', required: true, minLength: 3 }] });
            if (!r) return; body = { reason: r.values.reason };
        }
        if (action === 'approve') {
            const r = await ask({ title: `Post ${doc.number} to the stock ledger?`, description: 'This creates stock and cannot be undone except by an adjustment.', confirmLabel: 'Approve & post' });
            if (!r) return;
        }
        setActing(doc.id);
        try {
            await apiClient.request(`/api/inventory/opening-balances/${doc.id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
            toast.success(action === 'approve' ? 'Posted to the ledger' : `Opening balance ${action}ed`);
            load();
        } catch (error: any) {
            toast.error(`${error?.code ? error.code + ': ' : ''}${error?.message || `Failed to ${action}`}`);
        } finally {
            setActing(null);
        }
    };

    return (
        <div className="p-6 space-y-6">
      {dialog}
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold">Opening Balances</h1>
                    <p className="text-muted-foreground mt-1">Load existing distributor stock into the ledger: draft, submit, independent approval, then idempotent posting.</p>
                </div>
                <Button variant="outline" onClick={downloadTemplate}><Download className="h-4 w-4 mr-2" /> Import template</Button>
            </div>

            <Card>
                <CardHeader><CardTitle>New opening balance</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-4">
                        <div className="space-y-1"><Label>Location type</Label>
                            <Select value={kind} onValueChange={(v) => setKind(v as any)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="WAREHOUSE">Warehouse</SelectItem><SelectItem value="VAN">Van</SelectItem></SelectContent></Select></div>
                        {kind === 'WAREHOUSE' ? (
                            <div className="space-y-1"><Label>Warehouse *</Label>
                                <Select value={warehouseId} onValueChange={setWarehouseId}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent></Select></div>
                        ) : (
                            <div className="space-y-1"><Label>Salesman *</Label>
                                <Select value={salesmanId} onValueChange={setSalesmanId}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{salesmen.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent></Select></div>
                        )}
                        <div className="space-y-1"><Label>Mode</Label>
                            <Select value={mode} onValueChange={(v) => setMode(v as any)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="NEW_ONLY">New only (location must be empty)</SelectItem><SelectItem value="ALIGN">Align existing stock (admin approval)</SelectItem></SelectContent></Select></div>
                        <div className="space-y-1"><Label>Reference *</Label><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Stock-take sheet no." /></div>
                    </div>
                    <div className="space-y-1">
                        <div className="flex items-center justify-between"><Label>Stock lines (CSV)</Label>
                            <label className="text-sm cursor-pointer inline-flex items-center gap-1 text-primary"><Upload className="h-4 w-4" /> Upload file<input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} /></label></div>
                        <Textarea rows={7} value={csv} onChange={(e) => setCsv(e.target.value)} className="font-mono text-xs" />
                        <p className="text-xs text-muted-foreground">Columns: item_code, quantity, batch_number, expiry_date (YYYY-MM-DD), unit_cost (AED), stock_status (SALEABLE, DAMAGED, EXPIRED).</p>
                    </div>
                    {problems.length > 0 && <ul className="text-sm text-red-700 list-disc pl-5">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
                    <div className="flex justify-end"><Button onClick={create} disabled={busy}>Save draft</Button></div>
                </CardContent>
            </Card>

            <Card>
                <CardHeader><CardTitle>Documents</CardTitle></CardHeader>
                <CardContent>
                    <Table>
                        <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Type</TableHead><TableHead>Reference</TableHead><TableHead>Mode</TableHead><TableHead className="text-right">Lines</TableHead><TableHead className="text-right">Value</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
                        <TableBody>
                            {docs.map((d) => (
                                <TableRow key={d.id}>
                                    <TableCell className="font-medium">{d.number}</TableCell><TableCell>{d.kind}</TableCell><TableCell>{d.reference}</TableCell><TableCell>{d.mode}</TableCell>
                                    <TableCell className="text-right">{d.lines.length}</TableCell><TableCell className="text-right">{money(d.totalValue)}</TableCell>
                                    <TableCell><Badge variant="outline">{d.status}</Badge>{d.rejectionReason && <div className="text-xs text-red-700">{d.rejectionReason}</div>}</TableCell>
                                    <TableCell className="text-right space-x-2 whitespace-nowrap">
                                        {['DRAFT', 'REJECTED'].includes(d.status) && <Button size="sm" variant="outline" onClick={() => act(d, 'submit')}>Submit</Button>}
                                        {d.status === 'SUBMITTED' && <><Button size="sm" variant="destructive" disabled={!!acting} onClick={() => act(d, 'reject')}>Reject</Button><Button size="sm" disabled={!!acting} onClick={() => act(d, 'approve')}>Approve &amp; post</Button></>}
                                    </TableCell>
                                </TableRow>
                            ))}
                            {docs.length === 0 && <TableRow><TableCell colSpan={8} className="text-center py-6 text-muted-foreground">No opening balance documents.</TableCell></TableRow>}
                        </TableBody>
                    </Table>
                </CardContent>
            </Card>
        </div>
    );
}
