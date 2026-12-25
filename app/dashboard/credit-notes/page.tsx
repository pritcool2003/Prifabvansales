'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FileX, Plus, Search, Eye, Calendar, User, AlertCircle, RotateCcw } from 'lucide-react';
import { toast } from '@/lib/toast';
import { CreditNoteActions } from '@/components/credit-note-actions';
import { CREDIT_NOTE_STATUSES, creditNoteBadgeClass, describeApiError } from '@/lib/workflow-permissions';

// Shape of GET /api/credit-notes (server mapper). Statuses are the SERVER's: Draft, Pending Approval, Approved, Rejected, Cancelled.
interface CreditNote {
  id: string;
  credit_note_number: string;
  customer_id: string;
  customer_name: string;
  amount: number;
  reason: string;
  date_issued: string;
  original_invoice_id?: string | null;
  original_invoice_no?: string | null;
  sales_return_id?: string | null;
  sales_return_number?: string | null;
  applied_amount: number;
  unapplied_amount: number;
  applied_amount_fils: number;
  unapplied_amount_fils: number;
  status: string;
}

const aed = (n: number) => `AED ${Number(n || 0).toFixed(2)}`;

export default function CreditNotesPage() {
  const router = useRouter();
  const [creditNotes, setCreditNotes] = useState<CreditNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  useEffect(() => {
    fetchCreditNotes();
  }, []);

  const fetchCreditNotes = async () => {
    try {
      const data = await apiClient.getCreditNotes();
      setCreditNotes(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Error fetching credit notes:', error);
      toast.error(describeApiError(error, 'Failed to load credit notes'));
    } finally {
      setLoading(false);
    }
  };

  const term = searchTerm.toLowerCase();
  const filteredCreditNotes = creditNotes.filter((note) =>
    (statusFilter === 'ALL' || note.status === statusFilter) &&
    ((note.credit_note_number || '').toLowerCase().includes(term) ||
      (note.customer_name || '').toLowerCase().includes(term) ||
      (note.reason || '').toLowerCase().includes(term) ||
      (note.sales_return_number || '').toLowerCase().includes(term))
  );

  const formatDate = (dateString: string) => new Date(dateString).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  if (loading) {
    return (
      <div className="p-6">
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <div className="h-4 bg-muted rounded animate-pulse mb-2"></div>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
              </CardHeader>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Credit Notes</h1>
          <p className="text-muted-foreground mt-1">Review, approve and track customer credit notes</p>
        </div>
        <Button className="flex items-center gap-2" onClick={() => router.push('/dashboard/credit-notes/add')}>
          <Plus className="h-4 w-4" />
          Create Credit Note
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input placeholder="Search by note, customer, reason or return..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-10" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-48" data-testid="credit-note-status-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All statuses</SelectItem>
            {CREDIT_NOTE_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Badge variant="secondary" className="text-sm">{filteredCreditNotes.length} credit notes</Badge>
      </div>

      <div className="space-y-4">
        {filteredCreditNotes.map((note) => (
          <Card key={note.id} className="hover:shadow-lg transition-shadow" data-testid={`credit-note-${note.credit_note_number}`}>
            <CardHeader className="pb-4">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <FileX className="h-5 w-5 text-muted-foreground" />
                    {note.credit_note_number}
                  </CardTitle>
                  <CardDescription className="flex flex-wrap items-center gap-4 mt-2">
                    <span className="flex items-center gap-1"><User className="h-3 w-3" />{note.customer_name}</span>
                    <span className="flex items-center gap-1"><Calendar className="h-3 w-3" />{formatDate(note.date_issued)}</span>
                    {note.original_invoice_no && (
                      <span className="flex items-center gap-1" data-testid="credit-note-invoice"><AlertCircle className="h-3 w-3" />Invoice: {note.original_invoice_no}</span>
                    )}
                    {note.sales_return_id && (
                      <Link href={`/dashboard/returns/${note.sales_return_id}`} className="flex items-center gap-1 text-blue-600 underline" data-testid="credit-note-return-link">
                        <RotateCcw className="h-3 w-3" />Return: {note.sales_return_number}
                      </Link>
                    )}
                  </CardDescription>
                </div>
                <Button variant="ghost" size="sm" aria-label={`Open ${note.credit_note_number}`} data-testid="credit-note-open" onClick={() => router.push(`/dashboard/credit-notes/${note.id}`)}>
                  <Eye className="h-4 w-4" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">Status</p>
                  <Badge className={`mt-1 ${creditNoteBadgeClass(note.status)}`} data-testid="credit-note-status">{note.status}</Badge>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Credit amount</p>
                  <p className="text-lg font-semibold mt-1" data-testid="credit-note-amount">{aed(note.amount)}</p>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Applied</p>
                  <p className="text-lg mt-1" data-testid="credit-note-applied">{aed(note.applied_amount)}</p>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Unapplied credit</p>
                  <p className="text-lg mt-1" data-testid="credit-note-unapplied">{aed(note.unapplied_amount)}</p>
                </div>
              </div>

              <div className="mt-4"><CreditNoteActions note={note} onChanged={fetchCreditNotes} /></div>

              <div className="mt-4 pt-4 border-t">
                <p className="text-sm font-medium text-foreground">Reason</p>
                <p className="text-sm text-muted-foreground mt-1">{note.reason}</p>
              </div>

              {note.status === 'Pending Approval' && (
                <p className="mt-3 text-xs text-muted-foreground">Pending Approval: this note does not affect the customer&apos;s balance until it is Approved.</p>
              )}
              {(note.status === 'Rejected' || note.status === 'Cancelled') && (
                <div className="mt-4 rounded-md border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300" role="alert" data-testid="credit-note-voided-warning">
                  This credit note is {note.status.toLowerCase()} and gives the customer no credit.
                  {note.sales_return_id ? ' The related return is not reversed and any inspected stock stays in the warehouse.' : ''}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredCreditNotes.length === 0 && (
        <div className="text-center py-12">
          <FileX className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No credit notes found</h3>
          <p className="text-muted-foreground mb-4">{searchTerm || statusFilter !== 'ALL' ? 'Try adjusting your filters.' : 'Credit notes appear here when a return is approved or one is created.'}</p>
        </div>
      )}
    </div>
  );
}
