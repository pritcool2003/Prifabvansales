/**
 * Credit-limit approval codes accepted on this device for the order being entered (competitor coverage, 2026-12-24).
 * Kept in memory only, per customer, until the order is saved; the code then travels with the order and the server redeems it.
 */
const accepted = new Map<string, { code: string; maxAmount: number }>();
const keyOf = (customer: any) => String(customer?.serverId || customer?.server_id || customer?.id || '');

export function setCreditApproval(customer: any, approval: { code: string; maxAmount: number }) { accepted.set(keyOf(customer), approval); }
export function clearCreditApproval(customer: any) { accepted.delete(keyOf(customer)); }
export function hasCreditApproval(customer: any, excess: number): boolean {
  const a = accepted.get(keyOf(customer));
  return Boolean(a && excess <= a.maxAmount + 0.004);
}
/** Fields added to the order payload when an approval was accepted for this customer. */
export function creditApprovalPayload(customer: any): { exceptionApproval?: { code: string; maxAmount: number } } {
  const a = accepted.get(keyOf(customer));
  return a ? { exceptionApproval: a } : {};
}
