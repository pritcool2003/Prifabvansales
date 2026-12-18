/**
 * UI hints for the return / credit-note workflow (M4.4.3). The SERVER is the authority (permission matrix and requireRole);
 * these lists only decide which buttons the web shows, and server/m443-web-guards.test.js checks that they match the server.
 */
export const RETURN_APPROVER_ROLES = ['ADMIN', 'ACCOUNTANT'];
export const RETURN_INSPECTOR_ROLES = ['ADMIN', 'ACCOUNTANT'];
export const CREDIT_NOTE_MANAGER_ROLES = ['ADMIN', 'ACCOUNTANT'];

export const canApproveReturn = (role?: string | null) => !!role && RETURN_APPROVER_ROLES.includes(role);
export const canInspectReturn = (role?: string | null) => !!role && RETURN_INSPECTOR_ROLES.includes(role);
export const canManageCreditNotes = (role?: string | null) => !!role && CREDIT_NOTE_MANAGER_ROLES.includes(role);

/** Server credit-note statuses (the only ones that exist). */
export const CREDIT_NOTE_STATUSES = ['Draft', 'Pending Approval', 'Approved', 'Rejected', 'Cancelled'] as const;
export type CreditNoteStatus = (typeof CREDIT_NOTE_STATUSES)[number];

export const creditNoteBadgeClass = (status: string) => {
  switch (status) {
    case 'Approved': return 'bg-green-100 text-green-800';
    case 'Pending Approval': return 'bg-amber-100 text-amber-800';
    case 'Draft': return 'bg-slate-100 text-slate-800';
    case 'Rejected': return 'bg-red-100 text-red-800';
    case 'Cancelled': return 'bg-zinc-200 text-zinc-800';
    default: return 'bg-muted/50 text-foreground';
  }
};

export const isCreditNoteVoided = (status?: string | null) => status === 'Rejected' || status === 'Cancelled';

/**
 * Error text for toasts. The API uses two shapes: { error, code } (returns, inventory, receivables) and { error } only
 * (credit-note status route); apiClient already turns both into Error(message) with an optional `code`.
 */
export const describeApiError = (error: any, fallback: string) => {
  const message = typeof error?.message === 'string' && error.message ? error.message : fallback;
  return error?.code ? `${message} (${error.code})` : message;
};

/* ---------- Warehouse transfers (M4.4.4). UI hints only; the server enforces roles (inventory routes and permission matrix) ---------- */
export const TRANSFER_RECEIVER_ROLES = ['ADMIN', 'ACCOUNTANT', 'WAREHOUSE'];   // POST /receive: stock:adjust
export const TRANSFER_RESOLVER_ROLES = ['ADMIN', 'ACCOUNTANT'];                // POST /resolve: requireRole
export const TRANSFER_APPROVER_ROLES = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'];  // POST /approve: APPROVERS
export const TRANSFER_OPERATOR_ROLES = ['ADMIN', 'ACCOUNTANT', 'WAREHOUSE'];   // create, dispatch, cancel: stock:adjust

export const canReceiveTransfer = (role?: string | null) => !!role && TRANSFER_RECEIVER_ROLES.includes(role);
export const canResolveTransfer = (role?: string | null) => !!role && TRANSFER_RESOLVER_ROLES.includes(role);
export const canApproveTransfer = (role?: string | null) => !!role && TRANSFER_APPROVER_ROLES.includes(role);
export const canOperateTransfer = (role?: string | null) => !!role && TRANSFER_OPERATOR_ROLES.includes(role);

export const TRANSFER_STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  PENDING: { label: 'Pending approval', tone: 'bg-amber-100 text-amber-800' },
  APPROVED: { label: 'Approved', tone: 'bg-blue-100 text-blue-800' },
  IN_TRANSIT: { label: 'In transit', tone: 'bg-indigo-100 text-indigo-800' },
  PARTIALLY_RECEIVED: { label: 'Partially received', tone: 'bg-orange-100 text-orange-800' },
  RECEIVED: { label: 'Received', tone: 'bg-green-100 text-green-800' },
  CLOSED_WITH_VARIANCE: { label: 'Closed with variance', tone: 'bg-purple-100 text-purple-800' },
  REJECTED: { label: 'Rejected', tone: 'bg-red-100 text-red-800' },
  CANCELLED: { label: 'Cancelled', tone: 'bg-zinc-200 text-zinc-800' }
};
