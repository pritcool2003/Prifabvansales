'use client';

/**
 * Approve / Reject / Cancel actions of a credit note (M4.4.3), shared by the list and the detail page so both apply exactly
 * the same rules. The server stays the authority: it enforces roles (ADMIN, ACCOUNTANT) and transitions
 *   Draft | Pending Approval -> Approved | Rejected | Cancelled,   Approved -> Cancelled only while nothing is applied.
 * This component only decides which buttons are worth showing and surfaces whatever the server answers.
 */
import { useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { useConfirm } from '@/components/confirm-dialog';
import { useAuth } from '@/components/providers/auth-provider';
import { canManageCreditNotes, describeApiError } from '@/lib/workflow-permissions';

export interface CreditNoteLike {
  id: string;
  credit_note_number: string;
  customer_id: string;
  status: string;
  applied_amount_fils?: number;
  unapplied_amount_fils?: number;
}

export function CreditNoteActions({ note, onChanged }: { note: CreditNoteLike; onChanged: () => void | Promise<void> }) {
  const { user } = useAuth();
  const { ask, dialog } = useConfirm();
  const busy = useRef(false); // synchronous guard against double clicks (also while the dialog is open)
  const [processing, setProcessing] = useState(false);
  const may = canManageCreditNotes(user?.role);

  const run = async (status: 'Approved' | 'Rejected' | 'Cancelled', title: string, description: string, confirmLabel: string, destructive: boolean) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const r = await ask({ title, description, confirmLabel, destructive });
      if (!r) return;
      setProcessing(true);
      try {
        await apiClient.updateCreditNoteStatus(note.id, status);
        toast.success(`Credit note ${note.credit_note_number}: ${status}`);
      } catch (error) {
        toast.error(describeApiError(error, `Could not change the credit note to ${status}`));
      } finally {
        setProcessing(false);
        await onChanged(); // always show the real state, including after a refused or repeated request
      }
    } finally {
      busy.current = false;
    }
  };

  const pending = note.status === 'Pending Approval' || note.status === 'Draft';
  const approvedUnapplied = note.status === 'Approved' && (note.unapplied_amount_fils ?? 0) > 0;
  const approvedNothingApplied = note.status === 'Approved' && (note.applied_amount_fils ?? 0) === 0;
  const approvedApplied = note.status === 'Approved' && (note.applied_amount_fils ?? 0) > 0;

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`credit-note-actions-${note.credit_note_number}`}>
      {dialog}
      {pending && may && (
        <>
          <Button size="sm" disabled={processing} data-testid="credit-note-approve"
            onClick={() => run('Approved', `Approve ${note.credit_note_number}?`,
              'Approving counts this credit in the customer\'s account. If the note has an original invoice, the credit is applied to that invoice automatically (up to its outstanding balance); any surplus stays as unapplied customer credit. This cannot be undone once it is applied.',
              'Approve credit note', false)}>
            Approve
          </Button>
          <Button size="sm" variant="outline" className="text-red-600" disabled={processing} data-testid="credit-note-reject"
            onClick={() => run('Rejected', `Reject ${note.credit_note_number}?`,
              'Rejecting is final and gives the customer no credit. The related return is NOT reversed and any stock already inspected stays in the warehouse.',
              'Reject credit note', true)}>
            Reject
          </Button>
        </>
      )}
      {pending && !may && <span className="text-xs text-muted-foreground" data-testid="credit-note-no-permission">Awaiting approval by an administrator or accountant.</span>}
      {approvedNothingApplied && may && (
        <Button size="sm" variant="outline" className="text-red-600" disabled={processing} data-testid="credit-note-cancel"
          onClick={() => run('Cancelled', `Cancel ${note.credit_note_number}?`,
            'Cancelling removes this credit from the customer\'s account. It is only possible while nothing has been applied to an invoice. The related return is NOT reversed.',
            'Cancel credit note', true)}>
          Cancel note
        </Button>
      )}
      {approvedApplied && <span className="text-xs text-muted-foreground" data-testid="credit-note-applied-note">Applied to invoices: it cannot be cancelled until those allocations are reversed.</span>}
      {approvedUnapplied && (
        <Button asChild size="sm" variant="outline" data-testid="credit-note-apply-link">
          <Link href={`/dashboard/receivables?customerId=${note.customer_id}`}>Apply remaining credit</Link>
        </Button>
      )}
    </div>
  );
}
