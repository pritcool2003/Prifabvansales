/**
 * App lock and offline-session policy (stakeholder spec gap #11), pure and dependency-free so it can be tested directly.
 *
 *  - Offline session: a signed-in salesman may keep working offline for at most OFFLINE_SESSION_MAX_MS (72 hours) since the
 *    server last confirmed the session (a successful sign-in, profile check or synchronisation). After that the app asks for a
 *    full password sign-in, which needs a connection. Work saved on the device is never deleted by this lock; it syncs after sign-in.
 *  - Inactivity lock: after the app has been in the background for LOCK_AFTER_BACKGROUND_MS, or on a cold start, the app is
 *    locked until the user unlocks it with biometrics (when enabled and enrolled) or signs in again with the password.
 *  - The policy never extends a session by itself: only `recordServerConfirmation` (called on a real server success) moves
 *    the 72-hour window. A device clock set backwards does not extend the window either (a future timestamp counts as expired).
 */
export const OFFLINE_SESSION_MAX_MS = 72 * 60 * 60 * 1000;
export const LOCK_AFTER_BACKGROUND_MS = 5 * 60 * 1000;
/** Tolerance for small clock differences before a confirmation in the future is treated as tampering. */
export const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

export interface LockState {
  /** epoch ms of the last server confirmation of this session, or null if never recorded on this device */
  lastServerConfirmationAt: number | null;
  /** epoch ms when the app went to the background, or null while in the foreground */
  backgroundedAt: number | null;
  biometricEnabled: boolean;
  locked: boolean;
}

export type LockDecision =
  | { kind: 'open' }
  | { kind: 'locked'; unlockWith: 'biometric' | 'password' }
  | { kind: 'session_expired'; offlineForMs: number };

export const initialLockState = (): LockState => ({ lastServerConfirmationAt: null, backgroundedAt: null, biometricEnabled: false, locked: false });

export function offlineSessionExpired(state: LockState, now: number): boolean {
  const at = state.lastServerConfirmationAt;
  if (at === null || !Number.isFinite(at)) return true;
  if (at - now > CLOCK_SKEW_TOLERANCE_MS) return true; // clock moved backwards: do not trust the window
  return now - at > OFFLINE_SESSION_MAX_MS;
}

export function remainingOfflineMs(state: LockState, now: number): number {
  if (offlineSessionExpired(state, now)) return 0;
  return Math.max(0, OFFLINE_SESSION_MAX_MS - (now - (state.lastServerConfirmationAt as number)));
}

/** Decide what the signed-in user sees now. `biometricAvailable` = hardware present and a biometric enrolled. */
export function decide(state: LockState, now: number, biometricAvailable: boolean): LockDecision {
  if (offlineSessionExpired(state, now)) {
    return { kind: 'session_expired', offlineForMs: state.lastServerConfirmationAt === null ? Infinity : Math.max(0, now - state.lastServerConfirmationAt) };
  }
  if (!state.locked) return { kind: 'open' };
  return { kind: 'locked', unlockWith: state.biometricEnabled && biometricAvailable ? 'biometric' : 'password' };
}

export function onBackground(state: LockState, now: number): LockState {
  return state.backgroundedAt === null ? { ...state, backgroundedAt: now } : state;
}

export function onForeground(state: LockState, now: number): LockState {
  const away = state.backgroundedAt === null ? 0 : now - state.backgroundedAt;
  // a negative interval (clock moved back) also locks
  const shouldLock = state.biometricEnabled && (away >= LOCK_AFTER_BACKGROUND_MS || away < 0);
  return { ...state, backgroundedAt: null, locked: state.locked || shouldLock };
}

/** Cold start of a signed-in session: lock when biometric unlock is enabled. */
export function onColdStart(state: LockState): LockState {
  return { ...state, backgroundedAt: null, locked: state.biometricEnabled };
}

export function onUnlocked(state: LockState): LockState {
  return { ...state, locked: false };
}

export function recordServerConfirmation(state: LockState, now: number): LockState {
  return { ...state, lastServerConfirmationAt: now };
}

export function setBiometricEnabled(state: LockState, enabled: boolean): LockState {
  return { ...state, biometricEnabled: enabled, locked: enabled ? state.locked : false };
}

/** Parses a persisted record defensively; anything unreadable becomes a state whose offline session is expired. */
export function parseLockState(raw: string | null): LockState {
  if (!raw) return initialLockState();
  try {
    const v = JSON.parse(raw);
    return {
      lastServerConfirmationAt: typeof v.lastServerConfirmationAt === 'number' ? v.lastServerConfirmationAt : null,
      backgroundedAt: typeof v.backgroundedAt === 'number' ? v.backgroundedAt : null,
      biometricEnabled: v.biometricEnabled === true,
      locked: v.locked === true,
    };
  } catch {
    return initialLockState();
  }
}
