/**
 * M4.4.5B-S2.0a/b: the credential manager (pure; injected storage and transport).
 *
 * It makes the authenticated account, the credentials and the session epoch inseparable:
 *  - every credential mutation (login commit, refresh commit, logout clear, restore adoption) runs through ONE serialized writer;
 *  - a session change is announced SYNCHRONOUSLY first (beginSessionChange / endSession invalidate the S1 SessionBinding and bump a
 *    generation before anything is awaited), so work that started under an older session can see it is stale;
 *  - work is identified by a TICKET {sessionId, epoch, accountId, credentialVersion, accessToken}; a ticket is current only while the
 *    session id, the S1 epoch and the S1 account are unchanged. Stale work is refused with ACCOUNT_CHANGED and has no side effects;
 *  - refresh is SINGLE-FLIGHT per (sessionId, credentialVersion) and commits by compare-and-set (applyRefreshOutcome); a network
 *    failure never clears the session; only a refusal for the still-current session and credential version clears it;
 *  - writes are verified by reading the value back (a single-record commit, not a transaction);
 *  - refresh persistence failure (S2.0b): the server has already rotated the tokens, so the new credentials are kept IN MEMORY only,
 *    the state becomes 'persist-degraded' (never reported as saved), an "unsaved credentials" marker is written through the marker port,
 *    and the caller must pause background work until retryPersist() succeeds. The stale stored refresh token is never used again.
 *
 * Storage modes: by default the S2.0a session record (record key, tombstone, legacy mirror). Until S2.0c switches the app to the record,
 * the API client injects `store` (the existing split token keys) and adopts the live session with adoptLive().
 * The S1 SessionBinding is used as-is (its file is not changed).
 */
import {
  SESSION_RECORD_KEY, LEGACY_KEYS, SessionRecord, createRecord, encodeRecord, encodeTombstone, decodeStored, detectLegacy, buildLegacyMirror,
} from './sessionRecord';
import { AccountChangedError, SessionState } from './sessionBinding';

export type SecureKV = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
};

/** The subset of the S1 SessionBinding the manager relies on. */
export type SessionCore = {
  state(): SessionState;
  setAccount(id: string): void;
  invalidate(): void;
};

export type RefreshOutcome =
  | { kind: 'ok'; accessToken: string; refreshToken: string }
  | { kind: 'refused' }       // the server rejected the refresh token
  | { kind: 'unavailable' };  // network failure, timeout or server error: says nothing about the credentials

export type RefreshTransport = (refreshToken: string) => Promise<RefreshOutcome>;

/** The in-memory session. accountId is null only for a pre-account (identity check) session of the live store. */
export type LiveRecord = Omit<SessionRecord, 'accountId'> & { accountId: string | null };

export type Ticket = Readonly<{ sessionId: string; epoch: number; accountId: string | null; credentialVersion: number; accessToken: string }>;

export type ManagerStatus = 'none' | 'restored-unverified' | 'verified' | 'persist-degraded' | 'credential-unknown';

export type RefreshResult =
  | { kind: 'refreshed'; ticket: Ticket; persisted: boolean }
  | { kind: 'already'; ticket: Ticket }
  | { kind: 'refused' }
  | { kind: 'unavailable' }
  | { kind: 'credential-unknown' }
  | { kind: 'logout-pending' }; // C3.1: a logout has begun; no new refresh may start

/** C3.1: identifies ONE logout (its own guard object) and the session generation it was opened in. */
export type LogoutHandle = Readonly<{ id: number; openedAt: number }>;

export type LoadResult =
  | { kind: 'restored'; ticket: Ticket }
  | { kind: 'none' | 'tombstone' | 'corrupt' | 'legacy-unverified' | 'credential-unknown' | 'stale' };

export type EndResult = { kind: 'ended' | 'incomplete'; tombstoned: boolean; deleted: boolean };

export type LoginFields = { sessionId: string; accountId: string; role: string; accessToken: string; refreshToken: string };

/** Alternative persistence (S2.0b: the existing split token keys). commitRefresh throws CredentialWriteError / CredentialStateUnknownError. */
export type CredentialStore = {
  commitRefresh(next: LiveRecord): Promise<void>;
  clear(sessionId: string): Promise<EndResult>;
};

/** Durable, non-secret note that the stored credentials are older than the server's (refresh rotated but not saved). */
export type UnsavedMarker = {
  set(accountId: string | null): Promise<void>;
  clear(): Promise<void>;
};

export class CredentialWriteError extends Error {
  code = 'CREDENTIAL_WRITE_FAILED';
  constructor(cause?: unknown) {
    super(`The sign-in details could not be saved on this device${cause instanceof Error && cause.message ? ` (${cause.message})` : ''}.`);
    this.name = 'CredentialWriteError';
  }
}

export class CredentialStateUnknownError extends Error {
  code = 'CREDENTIAL_STATE_UNKNOWN';
  constructor() {
    super('The saved sign-in details could not be read back, so their state is unknown.');
    this.name = 'CredentialStateUnknownError';
  }
}

/** Runs async tasks one at a time, in call order. */
class SerialLock {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task, task);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

export class CredentialManager {
  private readonly kv: SecureKV;
  private readonly session: SessionCore;
  private readonly transport: RefreshTransport;
  private readonly now: () => string;
  private readonly store: CredentialStore | null;
  private readonly marker: UnsavedMarker | null;
  private readonly onRefused: ((ticket: Ticket) => void) | null;
  private readonly lock = new SerialLock();
  private readonly flights = new Map<string, Promise<RefreshResult>>();
  private current: LiveRecord | null = null;
  private adoptedEpoch = -1;
  private generation = 0;
  private liveCounter = 0;
  private baseStatus: 'none' | 'restored-unverified' | 'verified' = 'none';
  private condition: 'ok' | 'persist-degraded' | 'credential-unknown' = 'ok';
  private mirrorError: unknown = null;
  private logoutGuard: { id: number; openedAt: number; endedAt: number | null; closed: boolean } | null = null; // C3.1
  private logoutSeq = 0;

  constructor(ports: {
    kv: SecureKV;
    session: SessionCore;
    refresh: RefreshTransport;
    now?: () => string;
    store?: CredentialStore;
    marker?: UnsavedMarker;
    onRefused?: (ticket: Ticket) => void;
  }) {
    this.kv = ports.kv;
    this.session = ports.session;
    this.transport = ports.refresh;
    this.now = ports.now || (() => new Date().toISOString());
    this.store = ports.store || null;
    this.marker = ports.marker || null;
    this.onRefused = ports.onRefused || null;
  }

  status(): ManagerStatus {
    if (this.condition !== 'ok') return this.condition;
    return this.baseStatus;
  }

  lastMirrorError(): unknown {
    return this.mirrorError;
  }

  /** Run a credential write (e.g. a sign-in storing tokens) in order with every other credential mutation. */
  runExclusive<T>(task: () => Promise<T>): Promise<T> {
    return this.lock.run(task);
  }

  /** The current session's ticket, or null when there is no usable session (none, unknown, or invalidated by S1 code). */
  ticket(): Ticket | null {
    const record = this.current;
    if (!record || this.condition === 'credential-unknown') return null;
    const s = this.session.state();
    if (s.epoch !== this.adoptedEpoch || s.accountId !== record.accountId) return null;
    return Object.freeze({ sessionId: record.sessionId, epoch: s.epoch, accountId: record.accountId, credentialVersion: record.credentialVersion, accessToken: record.accessToken });
  }

  /** True while the ticket's session is still the current one (credential version is deliberately not compared). */
  isCurrent(ticket: Ticket | null | undefined): boolean {
    const now = this.ticket();
    return !!ticket && !!now && now.sessionId === ticket.sessionId && now.epoch === ticket.epoch && now.accountId === ticket.accountId;
  }

  assertCurrent(ticket: Ticket | null | undefined): void {
    if (!this.isCurrent(ticket)) throw new AccountChangedError();
  }

  /**
   * M4.4.5B-S2.0 C2-C: what a ticket refers to. 'current': its session is the current one. 'unknown-same-session': its session is still
   * the current S1 session, but the credential state is unknown (a refresh was rotated and its save could not be read back), so nothing
   * may be refreshed, replayed or cleared for it. 'stale': any other session (the stale-401 rule is unchanged).
   */
  classify(ticket: Ticket | null | undefined): 'current' | 'stale' | 'unknown-same-session' {
    if (this.isCurrent(ticket)) return 'current';
    const record = this.current;
    if (!ticket || !record || this.condition !== 'credential-unknown') return 'stale';
    const s = this.session.state();
    const sameSession = s.epoch === this.adoptedEpoch && s.accountId === record.accountId
      && ticket.sessionId === record.sessionId && ticket.epoch === s.epoch && ticket.accountId === record.accountId;
    return sameSession ? 'unknown-same-session' : 'stale';
  }

  /** C2-C: the identity of an unresolved credential-unknown state of the CURRENT session (null when there is none). */
  unknownState(): { generation: number; credentialVersion: number } | null {
    const record = this.current;
    if (!record || this.condition !== 'credential-unknown') return null;
    const s = this.session.state();
    if (s.epoch !== this.adoptedEpoch || s.accountId !== record.accountId) return null;
    return { generation: this.generation, credentialVersion: record.credentialVersion };
  }

  /** C2-C: does the store hold EXACTLY the in-memory credentials of the unknown state (access AND refresh token)? Values are only compared. */
  compareUnknown(stored: { accessToken: string | null; refreshToken: string | null }): 'match' | 'differs' {
    const record = this.current;
    if (!record || this.condition !== 'credential-unknown') return 'differs';
    return !!stored.accessToken && stored.accessToken === record.accessToken && (stored.refreshToken || '') === record.refreshToken ? 'match' : 'differs';
  }

  /**
   * C2-C: leave credential-unknown. 'match' (the store was read and equals memory exactly) restores 'ok'. 'degraded' (the store holds
   * older values and the caller HAS recorded the unsaved-credentials marker) keeps the in-memory credentials as persist-degraded; the
   * stored values are never adopted. A no-op (null) unless the same unknown state is still current: same generation, same session and
   * same credential version (a logout, sign-in or refresh in between wins).
   */
  resolveUnknown(snapshot: { generation: number; credentialVersion: number }, verdict: 'match' | 'degraded'): Ticket | null {
    const now = this.unknownState();
    if (!now || now.generation !== snapshot.generation || now.credentialVersion !== snapshot.credentialVersion) return null;
    this.condition = verdict === 'match' ? 'ok' : 'persist-degraded';
    return this.ticket();
  }

  /**
   * M4.4.5B-S2.0 C3.1: the logout guard. Each logout gets its OWN guard object (C-5) recording the generation it was opened in. While it
   * is pending no new refresh may start (refresh() below) and the API client refuses new authenticated requests. Ownership is EXACT
   * (C-2): the guard owns cleanup only while no session change other than its own invalidation (markLogoutEnded) has happened, so a
   * later sign-in releases it automatically and an old logout can never act on a newer session.
   */
  beginLogout(): LogoutHandle {
    this.logoutSeq += 1;
    this.logoutGuard = { id: this.logoutSeq, openedAt: this.generation, endedAt: null, closed: false };
    return Object.freeze({ id: this.logoutSeq, openedAt: this.generation });
  }

  /** C3.1: the handle of the logout guard that has not been closed yet (null when there is none). */
  openLogoutHandle(): LogoutHandle | null {
    const g = this.logoutGuard;
    return g && !g.closed ? Object.freeze({ id: g.id, openedAt: g.openedAt }) : null;
  }

  /** C3.1: the logout's own invalidation (beginSessionChange) has happened: record the generation it produced. */
  markLogoutEnded(handle: LogoutHandle): void {
    const g = this.logoutGuard;
    if (g && g.id === handle.id) g.endedAt = this.generation;
  }

  /** C3.1 (C-2): the handle's logout still owns cleanup: no session change since it began, other than its own invalidation. */
  ownsCleanup(handle: LogoutHandle | null | undefined): boolean {
    const g = this.logoutGuard;
    return !!g && !!handle && g.id === handle.id && this.generation === (g.endedAt !== null ? g.endedAt : g.openedAt);
  }

  /** C3.1: a logout is in progress for the current session generation (requests, refreshes and replays are refused). */
  isLogoutPending(): boolean {
    const g = this.logoutGuard;
    return !!g && !g.closed && this.generation === (g.endedAt !== null ? g.endedAt : g.openedAt);
  }

  /**
   * C3.1: called synchronously right after a refusal ended the session (endLocked / expire call onRefused immediately after their
   * beginSessionChange). If that session's logout was pending, the end belongs to the logout: it keeps ownership and stays pending.
   * True when attributed (the caller then raises no session-expired event). A sign-in never comes through here.
   */
  attributeSessionEndToLogout(): boolean {
    const g = this.logoutGuard;
    if (!g || g.closed || g.endedAt !== null || g.openedAt !== this.generation - 1) return false;
    g.endedAt = this.generation;
    return true;
  }

  /** C3.1 (C-5): close ONLY this handle's guard; an older handle can never close a newer logout's guard. */
  closeLogout(handle: LogoutHandle | null | undefined): void {
    const g = this.logoutGuard;
    if (g && handle && g.id === handle.id) g.closed = true;
  }

  /**
   * C3.1 (D-C3-1): wait, at most `ms`, for the refresh flights of the CURRENT session that are already running. Never starts a flight.
   * True when they settled (or there were none); false on timeout (the server-side rotation outcome is then unknown).
   */
  async awaitActiveRefresh(ms: number, sleep: (ms: number) => Promise<void>): Promise<boolean> {
    const record = this.current;
    if (!record) return true;
    const running = Array.from(this.flights.entries()).filter(([key]) => key.startsWith(`${record.sessionId}:`)).map(([, flight]) => flight);
    if (!running.length) return true;
    return Promise.race([Promise.all(running.map((f) => f.then(() => undefined, () => undefined))).then(() => true), sleep(ms).then(() => false)]);
  }

  /** C3.1: the refresh token of the current session's in-memory credentials (any condition); memory only, never read from storage. */
  liveRefreshToken(): string | null {
    const record = this.current;
    const s = this.session.state();
    if (!record || s.epoch !== this.adoptedEpoch || s.accountId !== record.accountId) return null;
    return record.refreshToken || null;
  }

  isGenerationCurrent(generation: number): boolean {
    return generation === this.generation;
  }

  /** SYNCHRONOUS: the previous session ends for every holder of its tickets before anything is awaited. Returns the new generation. */
  beginSessionChange(): number {
    this.session.invalidate();
    this.generation += 1;
    this.current = null;
    this.baseStatus = 'none';
    this.condition = 'ok';
    return this.generation;
  }

  /**
   * S2.0b (live store): adopt credentials that the existing sign-in / restore path stored, for EXACTLY the session state `expected`
   * (same epoch and account). Synchronous; returns null if the session moved on. The account may be null only for the identity check
   * made before the account is known.
   */
  adoptLive(fields: { accountId: string | null; accessToken: string; refreshToken: string }, expected: SessionState): Ticket | null {
    const s = this.session.state();
    if (s.epoch !== expected.epoch || s.accountId !== expected.accountId || fields.accountId !== expected.accountId || !fields.accessToken) return null;
    this.liveCounter += 1;
    this.current = { v: 2, sessionId: `live-${this.generation}-${this.liveCounter}`, accountId: fields.accountId, role: '', accessToken: fields.accessToken, refreshToken: fields.refreshToken || '', credentialVersion: 0, verifiedAt: null };
    this.adoptedEpoch = s.epoch;
    this.baseStatus = 'restored-unverified';
    this.condition = 'ok';
    return this.ticket();
  }

  /** Commit a sign-in whose tokens and account came together in ONE server login answer. */
  commitLogin(generation: number, fields: LoginFields, display?: { name?: string; email?: string }): Promise<Ticket> {
    const record = createRecord({ ...fields, credentialVersion: 0, verifiedAt: this.now() });
    const raw = encodeRecord(record); // size and shape refused here, before anything is written
    return this.lock.run(async () => {
      if (generation !== this.generation) throw new AccountChangedError();
      for (const key of Object.values(LEGACY_KEYS)) await this.kv.deleteItem(key); // stale legacy values never survive a new sign-in
      await this.writeVerified(raw);
      if (generation !== this.generation) throw new AccountChangedError(); // a newer change began while writing: do not adopt
      this.adopt(record, 'verified');
      await this.writeMirror(record, display);
      return this.ticket() as Ticket;
    });
  }

  /** Startup read of the stored session. Adopts a record only if no session change happened meanwhile; never reads legacy keys when a record exists. */
  load(): Promise<LoadResult> {
    const generation = this.generation;
    return this.lock.run(async () => {
      if (generation !== this.generation) return { kind: 'stale' } as LoadResult;
      let raw: string | null;
      try { raw = await this.kv.getItem(SESSION_RECORD_KEY); } catch {
        if (generation === this.generation) this.condition = 'credential-unknown';
        return { kind: 'credential-unknown' } as LoadResult;
      }
      if (generation !== this.generation) return { kind: 'stale' } as LoadResult;
      const stored = decodeStored(raw);
      if (stored.kind === 'record') {
        this.adopt(stored.record, 'restored-unverified');
        return { kind: 'restored', ticket: this.ticket() as Ticket };
      }
      if (stored.kind === 'tombstone' || stored.kind === 'corrupt') return { kind: stored.kind } as LoadResult;
      let legacy: { accessToken: string | null; refreshToken: string | null; profile: string | null };
      try {
        legacy = {
          accessToken: await this.kv.getItem(LEGACY_KEYS.accessToken),
          refreshToken: await this.kv.getItem(LEGACY_KEYS.refreshToken),
          profile: await this.kv.getItem(LEGACY_KEYS.profile),
        };
      } catch {
        if (generation === this.generation) this.condition = 'credential-unknown';
        return { kind: 'credential-unknown' } as LoadResult;
      }
      if (generation !== this.generation) return { kind: 'stale' } as LoadResult;
      return detectLegacy(legacy).kind === 'legacy-unverified' ? { kind: 'legacy-unverified' } as LoadResult : { kind: 'none' } as LoadResult;
    });
  }

  /** Record the server's answer to "who owns this access token" for the current session; a different account ends the session. */
  async markVerified(ticket: Ticket, serverAccountId: string): Promise<'verified' | 'mismatch'> {
    this.assertCurrent(ticket);
    if (serverAccountId !== ticket.accountId) {
      await this.endSession();
      return 'mismatch';
    }
    this.baseStatus = 'verified';
    return 'verified';
  }

  /** Refresh for a 401 seen with `ticket`. Single flight per (session, credential version); stale tickets are refused. */
  async refresh(ticket: Ticket): Promise<RefreshResult> {
    // C2-C refresh guard: while the credential state is unknown no refresh may start (whether the stored refresh token is the live one
    // cannot be established). A ticket of another session is still refused below (stale-401 rule unchanged).
    if (this.classify(ticket) === 'unknown-same-session') return { kind: 'credential-unknown' };
    // C3.1 refresh guard: once a logout has begun no new refresh may start (a flight already running may settle)
    if (this.isLogoutPending()) return { kind: 'logout-pending' };
    this.assertCurrent(ticket);
    const record = this.current as LiveRecord;
    if (ticket.credentialVersion < record.credentialVersion) return { kind: 'already', ticket: this.ticket() as Ticket };
    const key = `${record.sessionId}:${record.credentialVersion}`;
    const existing = this.flights.get(key);
    if (existing) return existing;
    const refreshToken = record.refreshToken;
    const flight = (async (): Promise<RefreshResult> => {
      let outcome: RefreshOutcome;
      if (!refreshToken) outcome = { kind: 'refused' }; // nothing to refresh with: the session cannot be renewed
      else {
        try { outcome = await this.transport(refreshToken); } catch { outcome = { kind: 'unavailable' }; }
      }
      return this.applyRefreshOutcome(ticket, outcome);
    })();
    this.flights.set(key, flight);
    flight.then(() => this.flights.delete(key), () => this.flights.delete(key));
    return flight;
  }

  /**
   * The commit contract (compare-and-set): an outcome obtained for `ticket` is applied only while the ticket's session is current AND the
   * stored credential version still equals the ticket's version. Otherwise it is discarded: ACCOUNT_CHANGED for another session,
   * 'already' (the current ticket, nothing written) for an older version of the same session.
   */
  applyRefreshOutcome(ticket: Ticket, outcome: RefreshOutcome): Promise<RefreshResult> {
    return this.lock.run(async () => {
      if (!this.isCurrent(ticket)) throw new AccountChangedError(); // the session changed while the refresh was in flight: discard it
      const now = this.current as LiveRecord;
      if (now.credentialVersion !== ticket.credentialVersion) return { kind: 'already', ticket: this.ticket() as Ticket } as RefreshResult;
      if (outcome.kind === 'unavailable') return { kind: 'unavailable' } as RefreshResult; // never clears on a network problem
      if (outcome.kind === 'refused') {
        await this.endLocked(ticket, now.sessionId);
        return { kind: 'refused' } as RefreshResult;
      }
      const next: LiveRecord = { ...now, accessToken: outcome.accessToken, refreshToken: outcome.refreshToken, credentialVersion: now.credentialVersion + 1 };
      let persisted = true;
      try {
        await this.persist(next);
      } catch (error) {
        if (error instanceof CredentialStateUnknownError) {
          if (this.isCurrent(ticket)) { this.current = next; this.condition = 'credential-unknown'; }
          return { kind: 'credential-unknown' } as RefreshResult;
        }
        persisted = false; // the server has rotated the tokens: keep them in memory only; the stored ones are now stale
      }
      if (!this.isCurrent(ticket)) throw new AccountChangedError(); // a session change began while writing: do not adopt
      this.current = next;
      if (persisted) {
        if (this.condition === 'persist-degraded') { this.condition = 'ok'; await this.clearMarker(); }
        if (!this.store) await this.writeMirror(next as SessionRecord);
      } else {
        this.condition = 'persist-degraded';
        await this.setMarker(next.accountId);
      }
      return { kind: 'refreshed', ticket: this.ticket() as Ticket, persisted } as RefreshResult;
    });
  }

  /** Try again to save in-memory credentials that a refresh could not save. True when the credentials are saved (or never were unsaved). */
  retryPersist(): Promise<boolean> {
    return this.lock.run(async () => {
      if (this.condition === 'credential-unknown') return false;
      if (this.condition !== 'persist-degraded' || !this.current) return true;
      try { await this.persist(this.current); } catch { return false; }
      this.condition = 'ok';
      await this.clearMarker();
      return true;
    });
  }

  /**
   * The server rejected even the current credentials (e.g. a 401 right after a successful refresh). Ends the session only if `ticket`
   * is still the current session and credential version; otherwise nothing happens. Returns whether the session was ended.
   */
  expire(ticket: Ticket): Promise<boolean> {
    if (!this.isCurrent(ticket) || (this.current as LiveRecord).credentialVersion !== ticket.credentialVersion) return Promise.resolve(false);
    const sessionId = (this.current as LiveRecord).sessionId;
    this.beginSessionChange();
    if (this.onRefused) this.onRefused(ticket);
    return this.lock.run(() => this.clearWith(sessionId)).then(() => true);
  }

  /** Logout (or a refused / mismatched session): ends the session at once, then clears storage in order. */
  endSession(): Promise<EndResult> {
    const sessionId = this.current?.sessionId || 'ended';
    this.beginSessionChange();
    return this.lock.run(() => this.clearWith(sessionId));
  }

  private async endLocked(ticket: Ticket, sessionId: string) {
    this.beginSessionChange();
    if (this.onRefused) this.onRefused(ticket); // synchronous, right after the invalidation: nothing can interleave
    await this.clearWith(sessionId);
  }

  private adopt(record: SessionRecord, status: 'restored-unverified' | 'verified') {
    this.current = record;
    this.session.setAccount(record.accountId);
    this.adoptedEpoch = this.session.state().epoch;
    this.baseStatus = status;
    this.condition = 'ok';
  }

  private persist(next: LiveRecord): Promise<void> {
    if (this.store) return this.store.commitRefresh(next);
    return this.writeVerified(encodeRecord(createRecord(next as SessionRecord)));
  }

  private clearWith(sessionId: string): Promise<EndResult> {
    return this.store ? this.store.clear(sessionId) : this.clearStorage(sessionId);
  }

  private async setMarker(accountId: string | null) {
    if (this.marker) { try { await this.marker.set(accountId); } catch { /* best effort: the in-memory state still blocks background work */ } }
  }

  private async clearMarker() {
    if (this.marker) { try { await this.marker.clear(); } catch { /* best effort */ } }
  }

  /** Write the session value and confirm it by reading it back. Committed only if the read-back equals what was written. */
  private async writeVerified(raw: string): Promise<void> {
    let writeError: unknown = null;
    try { await this.kv.setItem(SESSION_RECORD_KEY, raw); } catch (error) { writeError = error; }
    let back: string | null;
    try { back = await this.kv.getItem(SESSION_RECORD_KEY); } catch { throw new CredentialStateUnknownError(); }
    if (back !== raw) throw new CredentialWriteError(writeError);
  }

  private async writeMirror(record: SessionRecord, display?: { name?: string; email?: string }) {
    for (const entry of buildLegacyMirror(record, display)) {
      try { await this.kv.setItem(entry.key, entry.value); } catch (error) { this.mirrorError = error; }
    }
  }

  private async clearStorage(sessionId: string): Promise<EndResult> {
    let tombstoned = false;
    try { await this.writeVerified(encodeTombstone(sessionId, this.now())); tombstoned = true; } catch { tombstoned = false; }
    let legacyCleared = true;
    for (const key of Object.values(LEGACY_KEYS)) {
      try { await this.kv.deleteItem(key); } catch { legacyCleared = false; }
    }
    let deleted = false;
    if (legacyCleared || !tombstoned) {
      try { await this.kv.deleteItem(SESSION_RECORD_KEY); deleted = true; } catch { deleted = false; }
    }
    return { kind: tombstoned || deleted ? 'ended' : 'incomplete', tombstoned, deleted };
  }
}
