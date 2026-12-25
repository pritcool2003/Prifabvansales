'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, FileX, RotateCcw, Wallet } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { CreditNoteActions } from '@/components/credit-note-actions';
import { creditNoteBadgeClass, describeApiError, isCreditNoteVoided } from '@/lib/workflow-permissions';

const aed = (n: any) => `AED ${Number(n || 0).toFixed(2)}`;

/**
 * Credit note detail (M4.4.3). Every figure is read from the server: note totals and applied / unapplied amounts from
 * GET /api/credit-notes/:id, the customer position from GET /api/receivables/customers/:id/balance. No arithmetic here.
 */
export default function CreditNoteDetailPage() {
  const router = useRouter();
  const params = useParams();
  const id = String(params.id);
  const [note, setNote] = useState<any>(null);
  const [balance, setBalance] = useState<any>(null);
  const [balanceError, setBalanceError] = useState('');
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await apiClient.getCreditNote(id);
      setNote(data);
      setNotFound(false);
      try {
        setBalance(await apiClient.getCustomerBalance(data.customer_id));
        setBalanceError('');
      } catch (error) {
        setBalance(null);
        setBalanceError(describeApiError(error, 'Customer balance is not available'));
      }
    } catch (error: any) {
      if (error?.status === 404) setNotFound(true);
      else toast.error(describeApiError(error, 'Failed to load the credit note'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="p-6">Loading...</div>;
  if (notFound || !note) return <div className="p-6" data-testid="credit-note-not-found">Credit note not found</div>;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.push('/dashboard/credit-notes')}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Credit notes
        </Button>
        <div className="flex-1">
          <h1 className="text-3xl font-bold text-foreground flex items-center gap-2" data-testid="credit-note-title"><FileX className="h-7 w-7" />{note.credit_note_number}</h1>
          <p className="text-muted-foreground mt-1">{note.customer_name}</p>
        </div>
        <Badge className={creditNoteBadgeClass(note.status)} data-testid="credit-note-status">{note.status}</Badge>
      </div>

      {isCreditNoteVoided(note.status) && (
        <div role="alert" data-testid="credit-note-voided-warning" className="rounded-md border border-red-300 bg-red-50 p-4 text-red-900">
          <p className="font-semibold">This credit note is {note.status.toLowerCase()}: the customer receives no credit.</p>
          {note.sales_return_id && <p className="text-sm mt-1">The related return {note.sales_return_number} is not reversed and any inspected stock stays in the warehouse.</p>}
        </div>
      )}
      {note.status === 'Pending Approval' && (
        <p className="text-sm text-muted-foreground" data-testid="credit-note-pending-explanation">Pending Approval: this credit note does not affect the customer&apos;s balance until it is Approved.</p>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Credit note</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Total (incl. VAT)</span><span className="font-semibold" data-testid="credit-note-amount">{aed(note.amount)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Applied to invoices</span><span data-testid="credit-note-applied">{aed(note.applied_amount)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Unapplied credit</span><span data-testid="credit-note-unapplied">{aed(note.unapplied_amount)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Issued</span><span>{new Date(note.date_issued).toLocaleDateString('en-GB')}</span></div>
            {note.approved_by && <div className="flex justify-between"><span className="text-muted-foreground">Approved by</span><span>{note.approved_by}</span></div>}
            {note.original_invoice_no && (
              <div className="flex justify-between"><span className="text-muted-foreground">Original invoice</span><Link className="text-blue-600 underline" data-testid="credit-note-invoice" href={`/dashboard/invoices/${note.original_invoice_id}`}>{note.original_invoice_no}</Link></div>
            )}
            {note.sales_return_id && (
              <div className="flex justify-between items-center"><span className="text-muted-foreground flex items-center gap-1"><RotateCcw className="h-3 w-3" />Return</span><Link className="text-blue-600 underline" data-testid="credit-note-return-link" href={`/dashboard/returns/${note.sales_return_id}`}>{note.sales_return_number}</Link></div>
            )}
            <div className="pt-2"><CreditNoteActions note={note} onChanged={load} /></div>
          </CardContent>
        </Card>

        <Card data-testid="customer-balance-card">
          <CardHeader><CardTitle className="flex items-center gap-2"><Wallet className="h-5 w-5" />Customer balance (current)</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {balance ? (
              <>
                <div className="flex justify-between"><span className="text-muted-foreground">Invoices outstanding</span><span data-testid="balance-invoice-outstanding">{aed(balance.invoiceOutstanding)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Unapplied credit notes</span><span data-testid="balance-unapplied-credit">{aed(balance.unappliedCreditNotes)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Unapplied receipts</span><span>{aed(balance.unappliedOnAccount)}</span></div>
                <div className="flex justify-between border-t pt-2 font-semibold"><span>Net balance (owed to us)</span><span data-testid="balance-net">{aed(balance.netBalance)}</span></div>
                <p className="text-xs text-muted-foreground">Figures come from the server. A note that is not Approved is not included.</p>
              </>
            ) : (
              <p className="text-muted-foreground" data-testid="balance-unavailable">{balanceError || 'Customer balance is not available.'}</p>
            )}
            <Button asChild variant="outline" size="sm"><Link href={`/dashboard/receivables?customerId=${note.customer_id}`}>Open customer receivables</Link></Button>
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader><CardTitle>Lines</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {(note.lines || []).map((line: any) => (
                <div key={line.id} className="flex justify-between items-center p-3 bg-muted rounded text-sm" data-testid="credit-note-line">
                  <div>
                    <p className="font-medium">{line.product?.name || line.description}</p>
                    <p className="text-xs text-muted-foreground">Qty {line.qty} @ {aed(line.unitPrice)} · VAT {aed(line.vatAmount)}</p>
                  </div>
                  <span className="font-semibold">{aed(line.lineTotalIncVat)}</span>
                </div>
              ))}
              {!(note.lines || []).length && <p className="text-muted-foreground text-sm">No lines</p>}
            </div>
            <div className="mt-4 pt-4 border-t flex justify-between font-bold"><span>Total</span><span>{aed(note.amount)}</span></div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
