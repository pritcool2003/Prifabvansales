/**
 * Skip a planned outlet with a reason (essential gap, 2026-12-24; SalesWorx "unvisited outlet alert triggers"). Works offline:
 * the skip is queued and synced as entity visitSkips; the server checks the outlet is on the day's plan and not visited.
 * Reason codes must match SKIP_REASONS in server/services/fieldWarningsService.js.
 */
import { syncEngine } from './syncEngine';
import { createClientRequestId } from './clientRequestId';
import { uaeDate } from './approvalCodes';

export const SKIP_REASONS: Array<{ code: string; label: string }> = [
  { code: 'SHOP_CLOSED', label: 'Shop closed' },
  { code: 'NO_STOCK_NEEDED', label: 'No stock needed' },
  { code: 'OWNER_ABSENT', label: 'Buyer / owner not available' },
  { code: 'NO_TIME', label: 'Not enough time today' },
  { code: 'ROUTE_CHANGED', label: 'Route changed by supervisor' },
  { code: 'CUSTOMER_REFUSED', label: 'Customer refused visit' },
  { code: 'ACCESS_PROBLEM', label: 'Could not reach / park' },
  { code: 'OTHER', label: 'Other (note required)' },
];

/** Returns an error text, or null when the skip was queued. */
export async function queueVisitSkip(input: { customerId: string; reasonCode: string; note?: string; latitude?: number | null; longitude?: number | null }): Promise<string | null> {
  if (!SKIP_REASONS.some((r) => r.code === input.reasonCode)) return 'Choose a reason';
  const note = (input.note || '').trim();
  if (input.reasonCode === 'OTHER' && !note) return 'Add a note for "Other"';
  const clientRequestId = createClientRequestId('visit_skips');
  await syncEngine.queueSync('visit_skips', clientRequestId, 'create', {
    clientRequestId, customerId: input.customerId, reasonCode: input.reasonCode, note: note || undefined,
    visitDate: uaeDate(), latitude: input.latitude ?? null, longitude: input.longitude ?? null,
  }, clientRequestId);
  return null;
}
