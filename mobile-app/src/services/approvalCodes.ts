/**
 * Offline check of supervisor approval codes (competitor coverage, 2026-12-24). Same algorithm as
 * server/services/fieldControlService.computeCode: HMAC-SHA256 under the salesman's approval key (delivered in the field kit)
 * over "TYPE|customerId|maxAmount(2 decimals or empty)|validDate", first 4 bytes big-endian modulo 1,000,000, six digits.
 * The phone's check only lets the salesman continue offline; the server redeems the code (single use) when the work syncs
 * and refuses work whose code it did not issue.
 */
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import { utf8ToBytes } from '@noble/hashes/utils';
import { cachedFieldKit } from './fieldKit';

export type ApprovalType = 'CREDIT_LIMIT' | 'GEOFENCE';

const amountText = (v: number | string | null | undefined) => (v === null || v === undefined || v === '' ? '' : Number(v).toFixed(2));

export function computeApprovalCode(key: string, p: { type: ApprovalType; customerId: string; maxAmount?: number | string | null; validDate: string }): string {
  const mac = hmac(sha256, utf8ToBytes(key), utf8ToBytes(`${p.type}|${p.customerId}|${amountText(p.maxAmount)}|${p.validDate}`));
  const n = ((mac[0] << 24) >>> 0) + (mac[1] << 16) + (mac[2] << 8) + mac[3];
  return String(n % 1000000).padStart(6, '0');
}

/** UAE calendar date (UTC+4) as YYYY-MM-DD. */
export function uaeDate(d: Date = new Date()): string {
  return new Date(d.getTime() + 4 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Checks a code on the device. Returns null when it matches, else the reason. */
export async function checkApprovalCode(p: { type: ApprovalType; customerId: string; code: string; maxAmount?: number | null; amountNeeded?: number }): Promise<string | null> {
  const code = String(p.code || '').replace(/\D/g, '');
  if (code.length !== 6) return 'The code has 6 digits.';
  const kit: any = await cachedFieldKit();
  if (!kit?.approvalKey) return 'Connect once so the phone can check approval codes.';
  if (p.type === 'CREDIT_LIMIT') {
    if (!(Number(p.maxAmount) > 0)) return 'Enter the approved amount the supervisor gave with the code.';
    if (Number(p.amountNeeded || 0) > Number(p.maxAmount) + 0.004) return `This order needs ${Number(p.amountNeeded).toFixed(2)} over the limit; the code allows ${Number(p.maxAmount).toFixed(2)}.`;
  }
  const expected = computeApprovalCode(kit.approvalKey, { type: p.type, customerId: p.customerId, maxAmount: p.type === 'CREDIT_LIMIT' ? p.maxAmount : null, validDate: uaeDate() });
  return expected === code ? null : 'The code does not match this customer, today, or the amount.';
}
