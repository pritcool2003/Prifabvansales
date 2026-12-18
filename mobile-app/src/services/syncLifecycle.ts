/**
 * M4.4.5B-S1: the synchronisation run gate and the wait-then-stop logout coordination.
 *
 *  - at most one run at a time; a run is bound to the account it started with (immutable handle);
 *  - while a logout is pending no new run can start;
 *  - stopForLogout: wait up to graceMs for the active run to finish; then request a graceful stop (honoured at the next item
 *    boundary, never in the middle of a request) and keep waiting for the in-flight request to settle, up to settleMs. It returns
 *    'timeout' when the run is still active after that: the caller must NOT clear credentials then.
 * Time is injected (sleep) so the behaviour is tested deterministically. Pure TypeScript, unit-tested by transpiling it.
 */

export type RunHandle = {
  readonly accountId: string;
  shouldStop(): boolean;
  finish(): void;
};

export type LogoutOutcome = 'idle' | 'finished' | 'stopped' | 'timeout';

export class SyncRunGate {
  private active: { handle: RunHandle; done: Promise<void> } | null = null;
  private stopRequested = false;
  private logoutPending = false;
  private logoutInFlight: Promise<LogoutOutcome> | null = null;

  isRunning(): boolean {
    return this.active !== null;
  }

  isLogoutPending(): boolean {
    return this.logoutPending;
  }

  /** Start a run for this account, or null when a run is already active, a logout is pending, or there is no account id. */
  tryStart(accountId: string): RunHandle | null {
    if (!accountId || this.active || this.logoutPending) return null;
    this.stopRequested = false;
    let finishRun: () => void = () => undefined;
    const done = new Promise<void>((resolve) => { finishRun = resolve; });
    const gate = this;
    const handle: RunHandle = Object.freeze({
      accountId,
      shouldStop: () => gate.stopRequested,
      finish: () => {
        if (gate.active && gate.active.handle === handle) gate.active = null;
        finishRun();
      },
    });
    this.active = { handle, done };
    return handle;
  }

  requestStop(): void {
    this.stopRequested = true;
  }

  /** Release the pending flag after a logout completed or was refused. */
  endLogout(): void {
    this.logoutPending = false;
    this.logoutInFlight = null;
  }

  stopForLogout(opts: { graceMs: number; settleMs: number; sleep: (ms: number) => Promise<void> }): Promise<LogoutOutcome> {
    this.logoutPending = true;
    if (this.logoutInFlight) return this.logoutInFlight; // repeated logout requests share one wait
    this.logoutInFlight = this.waitThenStop(opts);
    return this.logoutInFlight;
  }

  private async waitThenStop(opts: { graceMs: number; settleMs: number; sleep: (ms: number) => Promise<void> }): Promise<LogoutOutcome> {
    const current = this.active;
    if (!current) return 'idle';
    const TIMED_OUT = Symbol('timed out');
    const raceWith = async (ms: number) => Promise.race([current.done.then(() => 'done' as const), opts.sleep(ms).then(() => TIMED_OUT)]);
    if ((await raceWith(opts.graceMs)) === 'done') return 'finished';
    this.requestStop(); // graceful: the run stops before it starts the next item; the request in flight is never killed
    if ((await raceWith(opts.settleMs)) === 'done') return 'stopped';
    return 'timeout';
  }
}
