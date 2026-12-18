'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';
import { useSubmitGuard } from '@/components/use-submit-guard';

export default function AddCollectionPage() {
  const router = useRouter();
  const [customers, setCustomers] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  // allocation mode: single invoice | oldest first | manual split across invoices | on account only
  const [mode, setMode] = useState<'single' | 'auto' | 'manual' | 'onaccount'>('single');
  const [manual, setManual] = useState<Record<string, string>>({});
  const [leaveOnAccount, setLeaveOnAccount] = useState(false);

  const [formData, setFormData] = useState({
    customerId: '',
    invoiceId: '',
    method: 'CASH',
    amount: '',
    refNo: '',
    bankName: '',
    collectedAt: new Date().toISOString().split('T')[0]
  });

  useEffect(() => {
    fetchCustomers();
    // deep link from the receivables screen: /dashboard/collections/add?customerId=<id>
    const id = new URLSearchParams(window.location.search).get('customerId');
    if (id) handleCustomerChange(id);
  }, []);

  const fetchCustomers = async () => {
    try {
      const data = await apiClient.getCustomers();
      setCustomers(data);
    } catch (error) {
      toast.error('Failed to load customers');
    } finally {
      setLoading(false);
    }
  };

  const handleCustomerChange = async (customerId: string) => {
    setFormData(prev => ({ ...prev, customerId, invoiceId: '' }));
    try {
      // Open invoices and their outstanding balances are computed by the API (receivable statement), not in the browser
      const st = await apiClient.request(`/api/receivables/customers/${customerId}/statement`);
      setInvoices(st.openInvoices);
      setManual({});
    } catch (error) {
      toast.error('Failed to load invoices');
    }
  };

  const handleInvoiceChange = (invoiceId: string) => {
    setFormData(prev => ({ ...prev, invoiceId }));
    const invoice = invoices.find(inv => inv.id === invoiceId);
    if (invoice) setFormData(prev => ({ ...prev, amount: Number(invoice.outstanding).toFixed(2) }));
  };

  const guard = useSubmitGuard();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);

    try {
      const today = new Date().toISOString().split('T')[0];
      const isPostDatedCheque = formData.method === 'CHEQUE' && formData.collectedAt > today;
      if (isPostDatedCheque) {
        // Post-dated cheques are held in the PDC register and only reduce the balance once realized.
        await apiClient.request('/api/pdcs', {
          method: 'POST',
          body: JSON.stringify({
            customer_id: formData.customerId,
            cheque_no: formData.refNo,
            bank_name: formData.bankName,
            amount: parseFloat(formData.amount),
            due_date: formData.collectedAt,
            allocations: formData.invoiceId
              ? [{ invoice_id: formData.invoiceId, amount: parseFloat(formData.amount) }]
              : []
          })
        });
        toast.success('Post-dated cheque registered');
        router.push('/dashboard/collections/pdc');
        return;
      }
      const manualAllocations = Object.entries(manual).filter(([, v]) => Number(v) > 0).map(([invoice_id, v]) => ({ invoice_id, amount: Number(v) }));
      if (mode === 'manual' && !manualAllocations.length) throw new Error('Enter an amount against at least one invoice');
      await guard.run((headers) => apiClient.request('/api/collections', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          customer_id: formData.customerId,
          ...(mode === 'single' ? { invoice_id: formData.invoiceId || undefined } : {}),
          ...(mode === 'auto' ? { auto_allocate: true } : {}),
          ...(mode === 'manual' ? { allocations: manualAllocations } : {}),
          ...(mode !== 'single' && mode !== 'onaccount' && leaveOnAccount ? { allow_on_account: true } : {}),
          method: formData.method,
          amount: parseFloat(formData.amount),
          ref_no: formData.refNo,
          collected_at: formData.collectedAt
        })
      }));
      toast.success('Collection recorded successfully');
      router.push('/dashboard/collections');
    } catch (error: any) {
      toast.error(error?.message || 'Failed to record collection');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="p-6">Loading...</div>;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <h1 className="text-3xl font-bold text-foreground">Record Collection</h1>
      </div>

      <form onSubmit={handleSubmit}>
        <Card>
          <CardHeader>
            <CardTitle>Payment Details</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Customer *</Label>
              <Select value={formData.customerId} onValueChange={handleCustomerChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Select customer" />
                </SelectTrigger>
                <SelectContent>
                  {customers.map(c => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2 md:col-span-2" data-testid="alloc-mode">
              <Label>Apply this payment to</Label>
              <Select value={mode} onValueChange={(v) => setMode(v as any)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="single">One invoice</SelectItem>
                  <SelectItem value="auto">Oldest invoices first (automatic)</SelectItem>
                  <SelectItem value="manual">Several invoices (I choose the split)</SelectItem>
                  <SelectItem value="onaccount">On account (no invoice yet)</SelectItem>
                </SelectContent>
              </Select>
              {(mode === 'auto' || mode === 'manual') && (
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={leaveOnAccount} onChange={(e) => setLeaveOnAccount(e.target.checked)} /> Keep any unallocated remainder as an on-account receipt</label>
              )}
              {mode === 'manual' && (
                <div className="grid gap-1 pt-1">
                  {invoices.map((inv) => (
                    <div key={inv.id} className="flex items-center gap-2 text-sm">
                      <span className="w-64">{inv.invoiceNo} <span className="text-muted-foreground">due AED {Number(inv.outstanding).toFixed(2)}</span></span>
                      <Input className="h-8 w-32" type="number" min="0" step="0.01" placeholder="0.00" data-testid={`alloc-${inv.invoiceNo}`} value={manual[inv.id] || ''} onChange={(e) => setManual((p) => ({ ...p, [inv.id]: e.target.value }))} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {mode === 'single' && (
            <div className="space-y-2">
              <Label>Invoice *</Label>
              <Select value={formData.invoiceId} onValueChange={handleInvoiceChange} disabled={!formData.customerId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select invoice" />
                </SelectTrigger>
                <SelectContent>
                  {invoices.map(inv => (
                    <SelectItem key={inv.id} value={inv.id}>
                      {inv.invoiceNo} (Bal: AED {Number(inv.outstanding).toFixed(2)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            )}

            <div className="space-y-2">
              <Label>Payment Method *</Label>
              <Select value={formData.method} onValueChange={(val) => setFormData(prev => ({ ...prev, method: val }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CASH">Cash</SelectItem>
                  <SelectItem value="CHEQUE">Cheque / PDC</SelectItem>
                  <SelectItem value="CARD">Card</SelectItem>
                  <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Amount (AED) *</Label>
              <Input
                type="number"
                step="0.01"
                value={formData.amount}
                onChange={(e) => setFormData(prev => ({ ...prev, amount: e.target.value }))}
                required
              />
            </div>

            <div className="space-y-2">
              <Label>Reference No / Cheque No</Label>
              <Input
                value={formData.refNo}
                onChange={(e) => setFormData(prev => ({ ...prev, refNo: e.target.value }))}
                placeholder={formData.method === 'CHEQUE' ? 'Cheque Number' : 'Transaction Ref'}
              />
            </div>

            {formData.method === 'CHEQUE' && (
              <div className="space-y-2">
                <Label>Bank Name {formData.collectedAt > new Date().toISOString().split('T')[0] ? '*' : ''}</Label>
                <Input
                  value={formData.bankName}
                  onChange={(e) => setFormData(prev => ({ ...prev, bankName: e.target.value }))}
                  placeholder="Drawee bank"
                  required={formData.collectedAt > new Date().toISOString().split('T')[0]}
                />
              </div>
            )}

            <div className="space-y-2">
              <Label>{formData.method === 'CHEQUE' ? 'Cheque Date (future date = post-dated)' : 'Collection Date'}</Label>
              <Input
                type="date"
                value={formData.collectedAt}
                onChange={(e) => setFormData(prev => ({ ...prev, collectedAt: e.target.value }))}
              />
            </div>
          </CardContent>
        </Card>

        <div className="flex justify-end gap-4 pt-6">
          <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
          <Button type="submit" disabled={submitting}>
            <Save className="h-4 w-4 mr-2" />
            Record Payment
          </Button>
        </div>
      </form>
    </div>
  );
}