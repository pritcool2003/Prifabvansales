/**
 * M4.4.5B-S2.0 C2: credential availability, shared by the sync engine and its status consumers.
 *
 * Only these explicitly classified failures may pause synchronisation; every other error stays visible as an error:
 *  - CREDENTIAL_STORAGE_UNAVAILABLE  the secure store could not be read (utils/storage.ts, also when wrapped by the API client);
 *  - CREDENTIAL_PERSISTENCE_UNKNOWN  the unsaved-credentials marker could not be read or recorded;
 *  - CREDENTIAL_STATE_UNKNOWN        a refresh was rotated by the server but its save could not be read back.
 * An error that carries an HTTP status (a server answer such as 401) is never classified here.
 * None of them may cause credential deletion, marker removal, session expiry, a refresh or account adoption.
 * Pure TypeScript (no imports); the texts are fixed and never contain credential material.
 */

export type SyncPauseReason = 'sign_in_required' | 'credentials_not_saved' | 'credential_state_unknown' | 'storage_unavailable';

export const SYNC_PAUSE_TEXT: Readonly<Record<SyncPauseReason, string>> = Object.freeze({
  sign_in_required: 'Sign-in required. Your offline work is safe and will sync after you sign in.',
  credentials_not_saved: 'The sign-in details could not be saved on this device, so synchronisation is paused. Your offline work is kept; sign in again if this continues.',
  credential_state_unknown: 'Synchronisation is paused because the saved sign-in details could not be confirmed on this device. Your offline work is kept; try again shortly.',
  storage_unavailable: 'Synchronisation is paused because secure storage on this device could not be read. Your offline work is kept; try again shortly.',
});

const AVAILABILITY_CODES: Readonly<Record<string, SyncPauseReason>> = Object.freeze({
  CREDENTIAL_STORAGE_UNAVAILABLE: 'storage_unavailable',
  CREDENTIAL_PERSISTENCE_UNKNOWN: 'credential_state_unknown',
  CREDENTIAL_STATE_UNKNOWN: 'credential_state_unknown',
});

/** The pause reason for an explicitly classified credential-availability failure, or null for anything else. */
export function credentialAvailabilityReason(error: unknown): SyncPauseReason | null {
  const e = error as any;
  if (!e || typeof e !== 'object') return null;
  if (e.status !== undefined && e.status !== null) return null; // a server answer is never a local availability failure
  const code = e.code || e.details?.code;
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(AVAILABILITY_CODES, code) ? AVAILABILITY_CODES[code] : null;
}

/** Failures raised BEFORE a request was dispatched (nothing was sent): a queue item can be restored exactly. */
export function isPreDispatchAvailabilityFailure(error: unknown): boolean {
  const e = error as any;
  const code = e?.code || e?.details?.code;
  return credentialAvailabilityReason(error) !== null && (code === 'CREDENTIAL_STORAGE_UNAVAILABLE' || code === 'CREDENTIAL_PERSISTENCE_UNKNOWN');
}
