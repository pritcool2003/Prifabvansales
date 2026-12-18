/**
 * Foreground synchronisation loop (stakeholder spec gap #12: field work reaches the server within 30 seconds).
 *
 * While the app is in the foreground, signed in and online, a tick runs every INTERVAL_MS (30 s):
 *  - queued work on the device (orders, collections, returns, ...) is pushed at once, so a transaction saved online reaches the
 *    server within one interval;
 *  - with nothing queued, a pull runs only when the last successful synchronisation is older than IDLE_PULL_MS, to keep the
 *    catalogue, prices and stock current without polling the server every 30 s for nothing.
 * Coming back online or to the foreground runs a tick immediately. Ticks never overlap (the sync engine also refuses duplicate
 * runs) and a failing run backs off up to MAX_BACKOFF_MS. Pure: the platform hooks are injected, so the logic is tested directly.
 * The OS background task (backgroundSync.ts, ~15 min minimum on iOS/Android) still covers the app while it is closed.
 */
export const INTERVAL_MS = 30 * 1000;
export const IDLE_PULL_MS = 5 * 60 * 1000;
export const MAX_BACKOFF_MS = 5 * 60 * 1000;
/** Delay after new work is queued, so a screen can finish its follow-up writes before the push. */
export const POKE_DELAY_MS = 3 * 1000;

export interface LoopDeps {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  canRun: () => boolean; // foreground && signed in && online && not locked
  pendingCount: () => Promise<number>;
  lastSuccessAt: () => number | null;
  runSync: () => Promise<boolean>; // true = the run succeeded
}

export function createForegroundSyncLoop(deps: LoopDeps) {
  let timer: unknown = null;
  let running = false;
  let stopped = true;
  let failures = 0;

  const nextDelay = () => (failures === 0 ? INTERVAL_MS : Math.min(MAX_BACKOFF_MS, INTERVAL_MS * 2 ** failures));
  const schedule = (ms: number) => {
    if (stopped) return;
    if (timer !== null) deps.clearTimer(timer);
    timer = deps.setTimer(() => { timer = null; void tick(); }, ms);
  };

  async function tick(): Promise<'ran' | 'skipped' | 'busy'> {
    if (running) return 'busy';
    if (!deps.canRun()) { schedule(INTERVAL_MS); return 'skipped'; }
    running = true;
    try {
      const pending = await deps.pendingCount().catch(() => 1); // unknown queue state: try to push
      const last = deps.lastSuccessAt();
      const stale = last === null || deps.now() - last >= IDLE_PULL_MS;
      if (pending === 0 && !stale) return 'skipped';
      const ok = await deps.runSync().catch(() => false);
      failures = ok ? 0 : failures + 1;
      return 'ran';
    } finally {
      running = false;
      schedule(nextDelay());
    }
  }

  return {
    start() { if (!stopped) return; stopped = false; schedule(0); },
    stop() { stopped = true; if (timer !== null) deps.clearTimer(timer); timer = null; },
    /** App returned to the foreground, came back online, or new work was queued: tick now. */
    poke(delayMs: number = POKE_DELAY_MS) { failures = 0; schedule(delayMs); },
    tick,
    get failures() { return failures; },
    get isStarted() { return !stopped; },
  };
}
