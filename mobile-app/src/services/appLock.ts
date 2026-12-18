/**
 * Device side of the app lock (spec gap #11): persists the lock state, listens to the app going to the background and to
 * successful synchronisations, and talks to the platform biometrics (expo-local-authentication). Policy lives in appLockPolicy.ts.
 * Biometrics only unlock the app on this device; they never replace the server session and never reach the server.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, AppStateStatus } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import {
  LockDecision, LockState, decide, initialLockState, onBackground, onColdStart, onForeground, onUnlocked, parseLockState,
  recordServerConfirmation, remainingOfflineMs, setBiometricEnabled,
} from './appLockPolicy';
import { getSyncStatus, loadPersistedSyncStatus, subscribeSyncStatus } from './syncStatus';

const KEY = 'vansales.appLock:v1';
let state: LockState = initialLockState();
let loaded = false;
const listeners = new Set<() => void>();

const persist = () => AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => undefined);
const update = (next: LockState) => { state = next; persist(); listeners.forEach((fn) => fn()); };

export async function biometricAvailable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch { return false; }
}

async function promptBiometric(promptMessage: string): Promise<boolean> {
  try {
    const result = await LocalAuthentication.authenticateAsync({ promptMessage, disableDeviceFallback: false, cancelLabel: 'Cancel' });
    return result.success === true;
  } catch { return false; }
}

export const appLock = {
  async load() {
    if (loaded) return;
    const raw = await AsyncStorage.getItem(KEY).catch(() => null);
    state = onColdStart(parseLockState(raw));
    if (raw === null) {
      // first start after this feature shipped: the last recorded successful synchronisation seeds the 72-hour window
      await loadPersistedSyncStatus().catch(() => undefined);
      const last = getSyncStatus();
      if (last.phase === 'ok' && typeof last.finishedAt === 'number') state = recordServerConfirmation(state, last.finishedAt);
    }
    loaded = true;
    persist();
    listeners.forEach((fn) => fn());
    AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'background' || next === 'inactive') update(onBackground(state, Date.now()));
      else if (next === 'active') update(onForeground(state, Date.now()));
    });
    // a completed synchronisation is a server confirmation of the session
    subscribeSyncStatus((s) => { if (s.phase === 'ok' && s.finishedAt) update(recordServerConfirmation(state, s.finishedAt)); });
  },
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  getState: () => state,
  async decision(): Promise<LockDecision> { return decide(state, Date.now(), await biometricAvailable()); },
  remainingOfflineMs: () => remainingOfflineMs(state, Date.now()),
  /** Call after the server accepted a password sign-in. */
  serverConfirmed() { update(onUnlocked(recordServerConfirmation(state, Date.now()))); },
  async unlockWithBiometric(promptMessage: string): Promise<boolean> {
    const ok = await promptBiometric(promptMessage);
    if (ok) update(onUnlocked(state));
    return ok;
  },
  /** Enabling asks for one successful biometric check first, so a user cannot enable a lock they cannot open. */
  async setBiometric(enabled: boolean, promptMessage: string): Promise<boolean> {
    if (enabled) {
      if (!(await biometricAvailable())) return false;
      if (!(await promptBiometric(promptMessage))) return false;
    }
    update(setBiometricEnabled(state, enabled));
    return true;
  },
};
