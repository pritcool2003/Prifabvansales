import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SyncPauseReason } from './credentialAvailability';

/**
 * Visible synchronisation status (M4.1). The sync engine writes one record per run; screens subscribe to show
 * "Syncing...", the last success with what was pulled, or the last failure with a Retry action.
 */
export type SyncPhase = 'idle' | 'syncing' | 'ok' | 'error' | 'auth_required';
export interface SyncStatus {
  phase: SyncPhase;
  startedAt?: number;
  finishedAt?: number;
  message?: string;
  error?: string;
  counts?: Record<string, number>;
  step?: string;
  /**
   * M4.4.5B-S2.0 C2-D (additive): why synchronisation is paused while phase is 'auth_required' (sign-in required, credentials not
   * saved, credential state unknown, secure storage unavailable). Absent in older persisted records, which mean sign-in required.
   */
  reason?: SyncPauseReason;
}

const KEY = 'syncStatus:v1';
let current: SyncStatus = { phase: 'idle' };
const listeners = new Set<(s: SyncStatus) => void>();

export const getSyncStatus = () => current;
export const subscribeSyncStatus = (fn: (s: SyncStatus) => void) => { listeners.add(fn); fn(current); return () => { listeners.delete(fn); }; };

export async function loadPersistedSyncStatus() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw && current.phase === 'idle') { current = { ...JSON.parse(raw), phase: JSON.parse(raw).phase === 'syncing' ? 'idle' : JSON.parse(raw).phase }; listeners.forEach((l) => l(current)); }
  } catch { /* status is informational only */ }
}

export function setSyncStatus(patch: Partial<SyncStatus>) {
  current = { ...current, ...patch };
  // C2-D: the pause reason belongs to the 'auth_required' phase only: a later phase clears it, and an 'auth_required' published without
  // one means sign-in required (the patch merge would otherwise carry an older reason forward)
  if (patch.phase && !('reason' in patch)) current.reason = patch.phase === 'auth_required' ? 'sign_in_required' : undefined;
  listeners.forEach((l) => l(current));
  if (current.phase !== 'syncing') AsyncStorage.setItem(KEY, JSON.stringify(current)).catch(() => undefined);
}

/**
 * Session-expiry notification (M4.2.1). The API client publishes it once when the server rejects the credentials
 * (HTTP 401 after a failed token refresh). The auth context turns it into a sign-in-required screen; the local
 * offline queue is NOT touched. 403 (permission) never raises this event.
 */
const sessionListeners = new Set<() => void>();
export const subscribeSessionExpired = (fn: () => void) => { sessionListeners.add(fn); return () => { sessionListeners.delete(fn); }; };
/**
 * M4.4.5B-S2.0b: epoch-filtered. `endedEpoch` is the epoch of the session that expired; `stillLatest(endedEpoch)` must confirm that no
 * newer session exists yet, otherwise the event is dropped (a stale expiry can never sign out a newer session). An unqualified call
 * (no epoch) notifies as before.
 */
export const notifySessionExpired = (endedEpoch?: number, stillLatest?: (endedEpoch: number) => boolean) => {
  if (endedEpoch !== undefined && stillLatest && !stillLatest(endedEpoch)) return;
  sessionListeners.forEach((l) => l());
};
