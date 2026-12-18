/** Device wiring for the 30-second foreground synchronisation loop (see foregroundSyncLoop.ts). */
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { createForegroundSyncLoop } from './foregroundSyncLoop';
import { getSyncStatus } from './syncStatus';

let online = true;
let foreground = AppState.currentState === 'active';
let signedIn = false;
let wired = false;

const loop = createForegroundSyncLoop({
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as any),
  canRun: () => {
    if (!(online && foreground && signedIn)) return false;
    try { const { appLock } = require('./appLock'); return !appLock.getState().locked; } catch { return true; }
  },
  pendingCount: async () => {
    const { syncEngine } = require('./syncEngine');
    const summary = await syncEngine.getUnsyncedSummary();
    // work held for another account, of unknown owner, or in conflict waits for the user; it is not a reason to sync every 30 s
    return Math.max(0, Number(summary?.total ?? 0) - Number(summary?.heldOtherAccount ?? 0) - Number(summary?.heldUnknownOwner ?? 0) - Number(summary?.conflicts ?? 0));
  },
  lastSuccessAt: () => { const s = getSyncStatus(); return s.phase === 'ok' && typeof s.finishedAt === 'number' ? s.finishedAt : null; },
  runSync: async () => {
    const { syncEngine } = require('./syncEngine');
    await syncEngine.sync();
    return getSyncStatus().phase === 'ok';
  },
});

function wire() {
  if (wired) return;
  wired = true;
  AppState.addEventListener('change', (next) => {
    const was = foreground;
    foreground = next === 'active';
    if (foreground && !was) loop.poke(0);
  });
  NetInfo.addEventListener((state) => {
    const was = online;
    online = Boolean(state.isConnected) && state.isInternetReachable !== false;
    if (online && !was) loop.poke(0);
  });
}

export const foregroundSync = {
  /** Called by the auth layer when a user is signed in (true) or signed out (false). */
  setSignedIn(value: boolean) {
    signedIn = value;
    wire();
    if (value) loop.start(); else loop.stop();
  },
  /** Call after saving new work to the queue to push it without waiting for the next tick. */
  poke: () => loop.poke(),
  tick: () => loop.tick(),
};
