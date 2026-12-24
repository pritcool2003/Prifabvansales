import { notifySessionExpired } from './syncStatus';
import { Platform } from 'react-native';
import storage from '../utils/storage';
import { captureException, trackEvent } from './observability';
import { createClientRequestId } from './clientRequestId';
import { fetchStatementWithCache } from './statementCache';
import { SessionBinding, SessionState, AccountChangedError } from './sessionBinding';
import { CredentialManager, CredentialStateUnknownError, CredentialWriteError, LiveRecord, LogoutHandle, ManagerStatus, RefreshOutcome, RefreshResult, Ticket } from './credentialManager';
import { nextTemporaryDocumentNumber } from './offlineNumbers';
import { isExpoGo } from '../utils/runtime';
import { verifiedProfile } from './profileStore';

const IS_WEB = Platform.OS === 'web';
const IS_ONLINE_ONLY_RUNTIME = IS_WEB || isExpoGo;
import { assertSecureApiUrl, API_BASE_URL_VALUE } from './apiSecurity';
const API_BASE_URL = API_BASE_URL_VALUE;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRIES = 2;
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ACCESS_TOKEN_KEY = 'auth_token';
const MOBILE_CLIENT_HEADER = { 'X-Mobile-Client': 'vansales-native' };
const REFRESH_TOKEN_KEY = 'refresh_token';
/** M4.4.5B-S2.0b: non-secret note that the stored credentials are older than the server's (a refresh could not be saved). */
const UNSAVED_MARKER_KEY = 'credentialPersistDegraded:v1';
const MARKER_ATTEMPTS = 2; // every marker read / write / delete: one attempt plus one retry, never more

type MarkerState = { kind: 'absent' } | { kind: 'stale' } | { kind: 'obsolete' } | { kind: 'unknown'; reason: 'read-failed' | 'malformed' };

/** Non-secret FNV-1a (32-bit) fingerprint: identifies WHICH stored refresh token a marker refers to; not reversible, not a credential. */
const credentialFingerprint = (value: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
};

/**
 * The body read of one request attempt, bounded by that attempt's abort signal: it settles with the read, or rejects as an abort as soon
 * as the signal fires, whichever comes first. A read that finishes later is discarded (this promise is its only consumer). The abort
 * listener is removed by an idempotent cleanup that runs on whichever comes first, the abort or the read settling, so its removal never
 * depends on a body read that may never settle.
 */
const readWithin = <T>(read: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    let done = false;
    const finish = (): boolean => {
      if (done) return false;
      done = true;
      signal.removeEventListener('abort', onAbort);
      return true;
    };
    function onAbort() {
      if (finish()) reject(Object.assign(new Error('Request timeout'), { name: 'AbortError' }));
    }
    read.then(
      (value) => { if (finish()) resolve(value); },
      (error) => { if (finish()) reject(error); },
    ); // also the consumer of a late result or rejection, so nothing is left unhandled
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort);
  });

type RequestInterceptor = (ctx: {
  endpoint: string;
  normalizedEndpoint: string;
  url: string;
  options: RequestInit;
}) => Promise<void> | void;

type ResponseInterceptor = (ctx: {
  endpoint: string;
  normalizedEndpoint: string;
  url: string;
  response: Response;
}) => Promise<void> | void;

type ErrorInterceptor = (ctx: {
  endpoint: string;
  normalizedEndpoint: string;
  url: string;
  error: unknown;
}) => Promise<void> | void;

interface ApiRequestOptions extends RequestInit {
  retries?: number;
  timeoutMs?: number;
  _skipAuthRefresh?: boolean;
  silentStatuses?: number[];
  /** M4.4.5B-S1: the request is only sent while this account is still the signed-in session (see sessionBinding.ts). */
  boundAccountId?: string;
  /** M4.4.5B-S2.0b (internal): this is the single replay after a refresh; it may only go out in the same session. */
  _replayOf?: { sessionId: string; epoch: number };
  /**
   * M4.4.5B-S2.0 C3.1 (internal): the push-token cleanup request sent while logout is pending. Accepted ONLY for
   * DELETE /api/notifications/device-token; uses only the in-memory ticket; never refreshes, replays or ends the session.
   */
  _logoutCleanup?: boolean;
}

const LOGOUT_REFRESH_WAIT_MS = 10_000; // C3.1 (D-C3-1): the longest logout waits for a refresh that is already running
const LOGOUT_CLEANUP_TIMEOUT_MS = 5_000; // C3.1 (Q2): the push-token cleanup request during logout
const LOGOUT_CLEANUP_ENDPOINT = '/api/notifications/device-token';

export class ApiError extends Error {
  status?: number;
  endpoint: string;
  details?: any;

  constructor(message: string, endpoint: string, status?: number, details?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.endpoint = endpoint;
    this.details = details;
  }
}

/** M4.4.5B-S2.0 C2-A: whether a session exists; 'unavailable' (the store could not be read) is never treated as 'absent'. */
export type SessionPresence = 'present' | 'absent' | 'unavailable';
/** M4.4.5B-S2.0 C2-A: why the current credentials may or may not be used for synchronisation. */
export type SyncReadiness = 'ready' | 'not-saved' | 'state-unknown' | 'unavailable';

class ApiClient {
  private requestInterceptors: RequestInterceptor[] = [];
  private responseInterceptors: ResponseInterceptor[] = [];
  private errorInterceptors: ErrorInterceptor[] = [];
  private session = new SessionBinding(); // in-memory identity of the signed-in account; invalidated BEFORE tokens change
  /**
   * M4.4.5B-S2.0b: the credentials of the current session live here, bound to the session epoch (tickets). Until S2.0c moves the app to
   * the session record, the existing split token keys are the store; the live session is adopted from them once per session.
   */
  private credentials = new CredentialManager({
    kv: { getItem: (k) => storage.getItemAsync(k), setItem: (k, v) => storage.setItemAsync(k, v), deleteItem: (k) => storage.deleteItemAsync(k) },
    session: this.session,
    refresh: (refreshToken) => this.refreshTransport(refreshToken),
    store: { commitRefresh: (next) => this.commitRefreshedTokens(next), clear: () => this.deleteStoredTokens() },
    // C3.1 (R-3): while a logout is pending a new unsaved marker is DEFERRED; it is written only inside the logout's deletion task, and
    // only if the stored refresh token could not be deleted (finishLogoutDeletion)
    marker: {
      set: (accountId) => (this.credentials.isLogoutPending() ? this.deferMarker(accountId) : this.setUnsavedMarker(accountId)),
      clear: async () => { await this.clearUnsavedMarker(); },
    },
    // C3.1 (D-C3-6): a refusal that ends the session while its logout is pending belongs to that logout: no session-expired event, and the
    // logout keeps ownership of its cleanup (it is not a newer session)
    onRefused: (ticket) => { if (!this.credentials.attributeSessionEndToLogout()) notifySessionExpired(ticket.epoch, (ended) => this.isStillEnded(ended)); },
  });
  private deferredMarker: { accountId: string | null; handleId: number } | null = null; // C3.1 (R-3)
  private logoutAfterDeletes: ((notCleared: string[]) => Promise<string[]>) | null = null; // C3.1 (C-3): consumed by the next clearSession()
  private adopting: { epoch: number; accountId: string | null; promise: Promise<Ticket | null> } | null = null;

  private getSyncEngine() {
    return require('./syncEngine').syncEngine;
  }

  private getProductRepo() {
    const { ProductRepository } = require('../repositories/ProductRepository');
    return new ProductRepository();
  }

  private getCustomerRepo() {
    const { CustomerRepository } = require('../repositories/CustomerRepository');
    return new CustomerRepository();
  }

  private getOrderRepo() {
    const { OrderRepository } = require('../repositories/OrderRepository');
    return new OrderRepository();
  }

  private getFieldOpsRepo() {
    const { FieldOperationsRepository } = require('../repositories/FieldOperationsRepository');
    return new FieldOperationsRepository();
  }

  /** True when an access token is stored (used to avoid sending requests that are certain to be rejected). */
  async hasSession(): Promise<boolean> {
    return Boolean(await storage.getItemAsync(ACCESS_TOKEN_KEY));
  }

  /**
   * M4.4.5B-S2.0 C2-A: three-state session presence (hasSession() above is unchanged and still rejects when the store cannot be read).
   *  - 'present': the store was read and holds an access token;
   *  - 'absent': the store was read and holds none;
   *  - 'unavailable': the store could not be read, or the credential state is unknown and could not be reconciled. NEVER reported as
   *    absent: nothing may be adopted, refreshed, pushed or deleted on its account.
   * An unresolved credential-unknown state is reconciled first (exact match only; see reconcileUnknownCredentials).
   */
  async sessionPresence(): Promise<SessionPresence> {
    if (this.credentials.unknownState()) {
      try { await this.reconcileUnknownCredentials(); } catch { return 'unavailable'; }
      if (this.credentials.status() === 'credential-unknown') return 'unavailable';
    }
    try {
      return (await storage.getItemAsync(ACCESS_TOKEN_KEY)) ? 'present' : 'absent';
    } catch {
      return 'unavailable';
    }
  }

  /** M4.4.5B-S1: the signed-in account as known in memory (null when nobody is signed in or the session was invalidated). */
  getSessionAccountId(): string | null {
    return this.session.accountId();
  }

  getSessionState(): SessionState {
    return this.session.state();
  }

  isSessionUnchanged(state: SessionState, bound?: string | null): boolean {
    return this.session.isUnchanged(state, bound);
  }

  /** Called by the auth context after sign-in or session restore. The same account again (token refresh) is not a change. */
  setSessionAccount(accountId: string): void {
    this.session.setAccount(accountId);
  }

  /** Called after logout has finished clearing the credentials. */
  invalidateSessionAccount(): void {
    this.session.invalidate();
  }

  /**
   * The signed-in account. When the app runs without the auth context (background task) and nothing is known in memory, the account is
   * restored from the stored session (token AND stored profile must both exist); a session change during the read leaves it unknown.
   * C4.2: only a stamped profile whose owner is the owner of the stored access token is used (a local consistency check, not
   * authentication); a legacy, malformed or foreign profile leaves the account unknown, so nothing runs or is saved for it.
   */
  async ensureSessionAccount(): Promise<string | null> {
    const known = this.session.accountId();
    if (known) return known;
    const before = this.session.state();
    const [token, raw] = await Promise.all([storage.getItemAsync(ACCESS_TOKEN_KEY), storage.getItemAsync('auth_user')]);
    if (!token || !raw) return null;
    const id = verifiedProfile(raw, token)?.ownerUserId ?? null;
    if (!id || !this.session.isUnchanged(before)) return this.session.accountId();
    this.session.setAccount(id);
    return id;
  }

  /**
   * Ends the session locally. C1-Safe: never throws; both removals are attempted independently and the result says which items could
   * not be removed (the in-memory invalidation above them always happens first).
   */
  private async clearSession(): Promise<{ notCleared: string[]; error: unknown }> {
    // C3.1 (C-3): a one-shot post-deletion step handed over by logout() in the same synchronous block; taken here, before any await
    const afterDeletes = this.logoutAfterDeletes;
    this.logoutAfterDeletes = null;
    this.session.invalidate(); // before any token is removed: no bound request can use a token after this point
    this.credentials.beginSessionChange(); // S2.0b: every ticket of the ended session is stale from here on
    // S2.0b: in order with credential commits, so a refresh commit that is already writing can never re-store old tokens after this
    return this.credentials.runExclusive(async () => {
      let notCleared: string[] = [];
      let error: unknown = null;
      try { await storage.deleteItemAsync(ACCESS_TOKEN_KEY); } catch (e) { notCleared.push(ACCESS_TOKEN_KEY); error = error || e; }
      try { await storage.deleteItemAsync(REFRESH_TOKEN_KEY); } catch (e) { notCleared.push(REFRESH_TOKEN_KEY); error = error || e; }
      // C3.1 (C-3): a post-deletion step runs in this SAME lock task (it must never take the lock itself)
      if (afterDeletes) notCleared = await afterDeletes(notCleared);
      return { notCleared, error };
    });
  }

  private async setSessionTokens(accessToken: string, refreshToken?: string) {
    await this.credentials.runExclusive(async () => { // S2.0b: in order with refresh commits and clearing
      await storage.setItemAsync(ACCESS_TOKEN_KEY, accessToken);
      if (refreshToken) {
        await storage.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
      }
    });
  }

  /** S2.0b store port: save refreshed tokens (runs inside the credential lock) and confirm them by reading them back. */
  private async commitRefreshedTokens(next: LiveRecord): Promise<void> {
    let writeError: unknown = null;
    try {
      await storage.setItemAsync(ACCESS_TOKEN_KEY, next.accessToken);
      await storage.setItemAsync(REFRESH_TOKEN_KEY, next.refreshToken);
    } catch (error) {
      writeError = error;
    }
    let access: string | null;
    let refresh: string | null;
    try {
      access = await storage.getItemAsync(ACCESS_TOKEN_KEY);
      refresh = await storage.getItemAsync(REFRESH_TOKEN_KEY);
    } catch {
      throw new CredentialStateUnknownError();
    }
    if (access !== next.accessToken || refresh !== next.refreshToken) throw new CredentialWriteError(writeError);
  }

  /** S2.0b store port: remove the stored tokens of a refused session (runs inside the credential lock). */
  private async deleteStoredTokens() {
    try {
      await storage.deleteItemAsync(ACCESS_TOKEN_KEY);
      await storage.deleteItemAsync(REFRESH_TOKEN_KEY);
      return { kind: 'ended' as const, tombstoned: false, deleted: true };
    } catch {
      return { kind: 'incomplete' as const, tombstoned: false, deleted: false };
    }
  }

  private asyncStore() {
    return require('@react-native-async-storage/async-storage').default;
  }

  /**
   * S2.0b corrective: the unsaved-credentials marker FAILS CLOSED.
   * The marker names WHICH stored refresh token is stale (a non-secret fingerprint), so it can never block credentials written later
   * (a new sign-in or a successful save), even if clearing it failed. Every access is bounded (MARKER_ATTEMPTS, no loop beyond that).
   *  - write: retried once; if it still fails, the known-stale stored refresh token is removed instead (the server already rotated it),
   *    so it can never be sent after a restart; the in-memory 'persist-degraded' state keeps background work paused meanwhile;
   *  - read: 'absent' | 'stale' (names the stored refresh token) | 'obsolete' (names an older token) | 'unknown' (read failed after the
   *    retry, or the value is malformed/indeterminate). 'stale' and 'unknown' both refuse use of the stored credentials and background
   *    sync; 'unknown' never clears the session (it is reported without a 401) and is checked again on the next request.
   */
  private async setUnsavedMarker(accountId: string | null) {
    let stored: string | null = null;
    let storedKnown = true;
    try { stored = await storage.getItemAsync(REFRESH_TOKEN_KEY); } catch { storedKnown = false; }
    // '*' when the stored refresh token cannot be read: then ANY stored refresh token is treated as stale until a verified sign-in
    const value = JSON.stringify({ v: 2, accountId, staleRef: storedKnown ? credentialFingerprint(stored || '') : '*', at: Date.now() });
    for (let attempt = 0; attempt < MARKER_ATTEMPTS; attempt += 1) {
      try { await this.asyncStore().setItem(UNSAVED_MARKER_KEY, value); return; } catch { /* retried once below */ }
    }
    try { await storage.deleteItemAsync(REFRESH_TOKEN_KEY); } catch { /* nothing more can be done: in-memory state still pauses sync */ }
    throw new Error('The unsaved-credentials marker could not be recorded; the stale stored refresh token was removed instead.');
  }

  /**
   * C2-C: record the marker for the stored refresh token that reconciliation has just READ (bounded, like every marker access). Unlike
   * setUnsavedMarker it never deletes anything: if the marker cannot be recorded the caller stays credential-unknown.
   */
  private async recordReconcileMarker(accountId: string | null, storedRefreshToken: string | null): Promise<boolean> {
    const value = JSON.stringify({ v: 2, accountId, staleRef: credentialFingerprint(storedRefreshToken || ''), at: Date.now() });
    for (let attempt = 0; attempt < MARKER_ATTEMPTS; attempt += 1) {
      try { await this.asyncStore().setItem(UNSAVED_MARKER_KEY, value); return true; } catch { /* retried once */ }
    }
    return false;
  }

  /**
   * C2-C: resolve a credential-unknown state of the current session (a refresh was rotated by the server but reading its save back
   * failed). Runs in order with every other credential mutation. The store is READ, never written or deleted here:
   *  - store unreadable: stays credential-unknown; the read error (CREDENTIAL_STORAGE_UNAVAILABLE, no status) is passed on;
   *  - store holds EXACTLY the in-memory access and refresh token: verified, the manager returns to 'ok';
   *  - store holds anything else (older values): the stored values are NEVER adopted. Once the unsaved-credentials marker for the stored
   *    refresh token is recorded, the in-memory credentials continue as persist-degraded (sync stays paused until they are saved); if the
   *    marker cannot be recorded, it stays credential-unknown (CREDENTIAL_PERSISTENCE_UNKNOWN, no status).
   * A logout, sign-in or refresh in between makes the resolution a no-op (generation, session and credential version are checked).
   */
  private async reconcileUnknownCredentials(): Promise<Ticket | null> {
    return this.credentials.runExclusive(async () => {
      const snapshot = this.credentials.unknownState();
      if (!snapshot) return this.credentials.ticket(); // resolved (or ended) meanwhile
      const accountId = this.session.accountId();
      const accessToken = await storage.getItemAsync(ACCESS_TOKEN_KEY);
      const refreshToken = await storage.getItemAsync(REFRESH_TOKEN_KEY);
      if (this.credentials.compareUnknown({ accessToken, refreshToken }) === 'match') return this.credentials.resolveUnknown(snapshot, 'match');
      if (!(await this.recordReconcileMarker(accountId, refreshToken))) {
        throw new ApiError('Whether the saved sign-in details are current could not be confirmed on this device. Try again shortly.', '', undefined, { code: 'CREDENTIAL_PERSISTENCE_UNKNOWN' });
      }
      return this.credentials.resolveUnknown(snapshot, 'degraded');
    });
  }

  /** Bounded; true when the marker is gone. A failure is safe: the marker names an older refresh token than the one now stored. */
  private async clearUnsavedMarker(): Promise<boolean> {
    for (let attempt = 0; attempt < MARKER_ATTEMPTS; attempt += 1) {
      try { await this.asyncStore().removeItem(UNSAVED_MARKER_KEY); return true; } catch { /* retried once */ }
    }
    return false;
  }

  private async readUnsavedMarker(storedRefreshToken: string | null): Promise<MarkerState> {
    let raw: unknown;
    let readOk = false;
    for (let attempt = 0; attempt < MARKER_ATTEMPTS && !readOk; attempt += 1) {
      try { raw = await this.asyncStore().getItem(UNSAVED_MARKER_KEY); readOk = true; } catch { /* retried once */ }
    }
    if (!readOk) return { kind: 'unknown', reason: 'read-failed' };
    if (raw === null) return { kind: 'absent' };
    if (typeof raw !== 'string') return { kind: 'unknown', reason: 'malformed' };
    let marker: any;
    try { marker = JSON.parse(raw); } catch { return { kind: 'unknown', reason: 'malformed' }; }
    if (!marker || marker.v !== 2 || typeof marker.staleRef !== 'string' || !marker.staleRef) return { kind: 'unknown', reason: 'malformed' };
    if (marker.staleRef === '*' || !storedRefreshToken) return { kind: 'stale' };
    return credentialFingerprint(storedRefreshToken) === marker.staleRef ? { kind: 'stale' } : { kind: 'obsolete' };
  }

  /** The tokens just written for a sign-in are really in the store (read back). */
  private async storedTokensEqual(accessToken: string, refreshToken?: string): Promise<boolean> {
    try {
      if ((await storage.getItemAsync(ACCESS_TOKEN_KEY)) !== accessToken) return false;
      return !refreshToken || (await storage.getItemAsync(REFRESH_TOKEN_KEY)) === refreshToken;
    } catch {
      return false;
    }
  }

  /** The session that ended at `ended` is still the latest state (nobody signed in since): its expiry may be announced. */
  private isStillEnded(ended: number): boolean {
    const s = this.session.state();
    return s.accountId === null && s.epoch === ended + 1;
  }

  /**
   * S2.0b: the ticket of the current session. When the session has no credentials in memory yet, they are adopted ONCE from the store
   * for exactly this session state (concurrent callers share the adoption). `allowPreAccount` admits the identity check made before
   * the account is known (/auth/me during the existing restore).
   */
  private async requestTicket(allowPreAccount: boolean): Promise<Ticket | null> {
    const existing = this.credentials.ticket();
    if (existing) return existing;
    // C2-C: an unresolved credential-unknown session is reconciled (exact match only), never re-adopted from the store
    if (this.credentials.unknownState()) return this.reconcileUnknownCredentials();
    const state = this.session.state();
    if (!state.accountId && !allowPreAccount) return null;
    const pending = this.adopting;
    if (pending && pending.epoch === state.epoch && pending.accountId === state.accountId) return pending.promise;
    const promise = (async (): Promise<Ticket | null> => {
      const accessToken = await storage.getItemAsync(ACCESS_TOKEN_KEY);
      const refreshToken = await storage.getItemAsync(REFRESH_TOKEN_KEY);
      if (!accessToken) return null;
      const marker = await this.readUnsavedMarker(refreshToken);
      if (marker.kind === 'stale') {
        throw new ApiError('The sign-in details on this device are out of date because they could not be saved. Sign in again.', '', 401, { code: 'CREDENTIALS_NOT_SAVED' });
      }
      if (marker.kind === 'unknown') {
        // fail closed WITHOUT a 401: the stored credentials are not used, but nothing is cleared; the next request checks again
        throw new ApiError('Whether the saved sign-in details are current could not be confirmed on this device. Try again shortly.', '', undefined, { code: 'CREDENTIAL_PERSISTENCE_UNKNOWN' });
      }
      const ticket = this.credentials.ticket() || this.credentials.adoptLive({ accountId: state.accountId, accessToken, refreshToken: refreshToken || '' }, state);
      if (ticket && marker.kind === 'obsolete') await this.clearUnsavedMarker(); // it names an older token; removal is best effort
      return ticket;
    })();
    this.adopting = { epoch: state.epoch, accountId: state.accountId, promise };
    const done = () => { if (this.adopting && this.adopting.promise === promise) this.adopting = null; };
    promise.then(done, done);
    return promise;
  }

  /** S2.0b: the ticket a synchronisation run works with, captured once for the run account. */
  async captureTicket(accountId: string): Promise<Ticket> {
    if (this.credentials.isLogoutPending()) throw this.logoutInProgress('sync'); // C3.1 (D-C3-2)
    const before = this.session.state();
    const ticket = await this.requestTicket(false);
    if (this.credentials.isLogoutPending()) throw this.logoutInProgress('sync');
    if (before.accountId !== accountId || !this.session.isUnchanged(before) || (ticket && ticket.accountId !== accountId)) throw new AccountChangedError();
    if (!ticket) throw new ApiError('Sign in required: there is no usable session on this device.', 'sync', 401, { code: 'NO_SESSION' });
    return ticket;
  }

  /**
   * S2.0b: request options for a raw fetch made under `runTicket` (synchronous, so it can sit directly after a session assertion).
   * Uses the newest credentials of the SAME session (a refresh may have happened); any other session is refused.
   */
  ticketRequestInit(runTicket: Ticket): RequestInit & { headers: Record<string, string> } {
    if (this.credentials.isLogoutPending()) throw this.logoutInProgress('sync'); // C3.1 (D-C3-2): no raw sync fetch once logout began
    const ticket = this.credentials.ticket();
    if (!ticket && this.credentials.classify(runTicket) === 'unknown-same-session') {
      // C2-C: the same session, but its credential state is unknown: not an account change; nothing is sent
      throw new ApiError('The saved sign-in details could not be confirmed on this device. Try again shortly.', 'sync', undefined, { code: 'CREDENTIAL_STATE_UNKNOWN' });
    }
    if (!ticket || ticket.sessionId !== runTicket.sessionId || ticket.epoch !== runTicket.epoch || ticket.accountId !== runTicket.accountId) throw new AccountChangedError();
    return { headers: { 'Content-Type': 'application/json', ...MOBILE_CLIENT_HEADER, Authorization: `Bearer ${ticket.accessToken}` }, credentials: 'omit' };
  }

  /** S2.0b: false while the current credentials are not saved on this device (after retrying the save once) or their state is unknown. */
  async credentialsReadyForSync(): Promise<boolean> {
    return (await this.syncReadiness()) === 'ready'; // C2-A: the same answer as before for every state; syncReadiness names the reason
  }

  /**
   * C2-A: may the current credentials be used for synchronisation, and if not, why.
   *  'not-saved': a rotated refresh could not be saved (retried once now), or the marker names the stored refresh token as stale;
   *  'state-unknown': the credential state or the marker cannot be established; 'unavailable': the store could not be read.
   */
  async syncReadiness(): Promise<SyncReadiness> {
    const status = this.credentials.status();
    if (status === 'credential-unknown') return 'state-unknown';
    if (status === 'persist-degraded') return (await this.credentials.retryPersist()) ? 'ready' : 'not-saved';
    if (this.credentials.ticket()) return 'ready'; // credentials adopted in this process: their persistence state is tracked in memory
    // nothing adopted yet (e.g. a background start): the stored credentials may only be used if the marker says they are current
    let storedRefreshToken: string | null;
    try { storedRefreshToken = await storage.getItemAsync(REFRESH_TOKEN_KEY); } catch { return 'unavailable'; }
    const marker = await this.readUnsavedMarker(storedRefreshToken);
    if (marker.kind === 'absent' || marker.kind === 'obsolete') return 'ready';
    return marker.kind === 'stale' ? 'not-saved' : 'state-unknown';
  }

  /** S2.0b: credential health without reading a token from storage. */
  credentialHealth(): { present: boolean; persisted: boolean; state: ManagerStatus } {
    const state = this.credentials.status();
    return { present: Boolean(this.credentials.ticket()), persisted: state !== 'persist-degraded' && state !== 'credential-unknown', state };
  }

  private isIdentityEndpoint(normalizedEndpoint: string): boolean {
    return normalizedEndpoint === '/api/auth/me' || normalizedEndpoint.startsWith('/api/auth/me?');
  }

  private isAuthEndpoint(normalizedEndpoint: string): boolean {
    return (
      normalizedEndpoint.includes('/auth/login') ||
      normalizedEndpoint.includes('/auth/register') ||
      normalizedEndpoint.includes('/auth/refresh-token') ||
      normalizedEndpoint.includes('/auth/logout')
    );
  }

  /**
   * S2.0b refresh transport: one call to the refresh endpoint with the refresh token of the ticket's session. It never writes or clears
   * credentials itself; the credential manager commits by compare-and-set. 401/403 is a refusal; anything else says nothing about the
   * credentials (network failure, timeout, server error).
   */
  private async refreshTransport(refreshToken: string): Promise<RefreshOutcome> {
    try {
      const response = await this.request('/auth/refresh-token', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
        retries: 0,
        _skipAuthRefresh: true,
      });
      if (response?.token && response?.refreshToken) return { kind: 'ok', accessToken: response.token, refreshToken: response.refreshToken };
      return { kind: 'unavailable' };
    } catch (error: any) {
      return error?.status === 401 || error?.status === 403 ? { kind: 'refused' } : { kind: 'unavailable' };
    }
  }

  /** S2.0b: the stale-401 rule. A 401 changes something only for the session (and credential version) that received it. */
  private async handleUnauthorized(endpoint: string, options: ApiRequestOptions, ticket: Ticket, normalizedEndpoint: string, noFurtherRefresh: boolean) {
    const stale = () => new ApiError('The signed-in account changed, so this request was not sent again.', normalizedEndpoint, undefined, { code: 'ACCOUNT_CHANGED' });
    // C2-D: an unknown credential state is not a rejected session: NO HTTP status (so no caller treats it as a 401 and clears anything)
    const unknown = () => new ApiError('The saved sign-in details could not be confirmed on this device. Try again shortly.', normalizedEndpoint, undefined, { code: 'CREDENTIAL_STATE_UNKNOWN' });
    // C3.1 (D-C3-2): once logout has begun a 401 changes nothing: no refresh, no replay, no expiry, no session-expired event
    if (this.credentials.isLogoutPending()) throw this.logoutInProgress(normalizedEndpoint);
    // C2-C refresh guard: the same session with an unknown credential state: no refresh, no replay, no clear, no session-expired event
    if (this.credentials.classify(ticket) === 'unknown-same-session') throw unknown();
    if (!this.credentials.isCurrent(ticket)) throw stale(); // no refresh, no replay, no clear, no session-expired event
    if (noFurtherRefresh) {
      await this.credentials.expire(ticket); // only if this is still the current session and credential version
      throw new ApiError('Authentication required', normalizedEndpoint, 401);
    }
    let result: RefreshResult;
    try {
      result = await this.credentials.refresh(ticket); // single flight per session and credential version
    } catch (error: any) {
      if (error?.code === 'ACCOUNT_CHANGED') throw stale();
      throw error;
    }
    if (result.kind === 'refreshed' || result.kind === 'already') {
      return this.request(endpoint, { ...options, retries: 0, _replayOf: { sessionId: ticket.sessionId, epoch: ticket.epoch } });
    }
    if (result.kind === 'refused') throw new ApiError('Authentication required', normalizedEndpoint, 401);
    if (result.kind === 'logout-pending') throw this.logoutInProgress(normalizedEndpoint); // C3.1
    if (result.kind === 'unavailable') {
      throw new ApiError('Network request failed while renewing the sign-in; nothing was cleared. Try again.', normalizedEndpoint, undefined, { code: 'REFRESH_UNAVAILABLE' });
    }
    throw unknown();
  }

  private async isOnline(): Promise<boolean> {
    if (IS_ONLINE_ONLY_RUNTIME) return true;

    try {
      const NetInfo = require('@react-native-community/netinfo').default;
      const state = await NetInfo.fetch();
      return state.isConnected === true;
    } catch {
      return true;
    }
  }

  private normalizeEndpoint(endpoint: string): string {
    if (/^https?:\/\//i.test(endpoint)) return endpoint;

    const withSlash = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    if (withSlash.startsWith('/api/')) return withSlash;
    return `/api${withSlash}`;
  }

  private buildUrl(normalizedEndpoint: string): string {
    if (/^https?:\/\//i.test(normalizedEndpoint)) return normalizedEndpoint;
    return `${API_BASE_URL}${normalizedEndpoint}`;
  }

  private mergeHeaders(base: Record<string, string>, extra?: HeadersInit): Record<string, string> {
    if (!extra) return base;

    if (extra instanceof Headers) {
      const merged = { ...base };
      extra.forEach((value, key) => {
        merged[key] = value;
      });
      return merged;
    }

    if (Array.isArray(extra)) {
      const merged = { ...base };
      for (const [key, value] of extra) {
        merged[key] = value;
      }
      return merged;
    }

    return { ...base, ...(extra as Record<string, string>) };
  }

  private isRetriableStatus(status?: number): boolean {
    if (!status) return false;
    return status === 408 || status === 425 || status === 429 || status >= 500;
  }

  private isRetriableError(error: unknown): boolean {
    if (error instanceof ApiError) {
      return this.isRetriableStatus(error.status);
    }

    if (error instanceof Error) {
      const msg = error.message.toLowerCase();
      return msg.includes('timeout') || msg.includes('network');
    }

    return false;
  }

  private async sleep(ms: number) {
    return new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  addRequestInterceptor(interceptor: RequestInterceptor) {
    this.requestInterceptors.push(interceptor);
    return () => {
      this.requestInterceptors = this.requestInterceptors.filter((x) => x !== interceptor);
    };
  }

  addResponseInterceptor(interceptor: ResponseInterceptor) {
    this.responseInterceptors.push(interceptor);
    return () => {
      this.responseInterceptors = this.responseInterceptors.filter((x) => x !== interceptor);
    };
  }

  addErrorInterceptor(interceptor: ErrorInterceptor) {
    this.errorInterceptors.push(interceptor);
    return () => {
      this.errorInterceptors = this.errorInterceptors.filter((x) => x !== interceptor);
    };
  }

  async request(endpoint: string, options: ApiRequestOptions = {}) {
    assertSecureApiUrl(API_BASE_URL);
    const normalizedEndpoint = this.normalizeEndpoint(endpoint);
    const url = this.buildUrl(normalizedEndpoint);
    const method = (options.method || 'GET').toUpperCase();
    // C3.1 (Q1): the logout-cleanup option is accepted ONLY for the push-token DELETE; anything else is refused before any work
    const logoutCleanup = options._logoutCleanup === true;
    if (logoutCleanup && !(normalizedEndpoint === LOGOUT_CLEANUP_ENDPOINT && method === 'DELETE')) {
      throw new ApiError('This request may not use the logout-cleanup option.', normalizedEndpoint, undefined, { code: 'LOGOUT_CLEANUP_NOT_ALLOWED' });
    }
    const safeDefaultRetries = IDEMPOTENT_METHODS.has(method) ? DEFAULT_RETRIES : 0;
    const retries = logoutCleanup ? 0 : Math.max(0, options.retries ?? safeDefaultRetries);
    const timeoutMs = logoutCleanup ? Math.min(options.timeoutMs ?? LOGOUT_CLEANUP_TIMEOUT_MS, LOGOUT_CLEANUP_TIMEOUT_MS) : options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const skipAuthRefresh = options._skipAuthRefresh === true;
    const boundAccountId = options.boundAccountId;
    const replayOf = options._replayOf;
    const authEndpoint = this.isAuthEndpoint(normalizedEndpoint);
    const identityEndpoint = this.isIdentityEndpoint(normalizedEndpoint);
    let lastError: unknown;

    const silentStatuses = new Set(options.silentStatuses || []);
    const { retries: _retries, timeoutMs: _timeoutMs, _skipAuthRefresh: _skip, silentStatuses: _silentStatuses, boundAccountId: _bound, _replayOf: _replay, _logoutCleanup: _cleanup, ...fetchOptions } = options;

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const guard = this.session.capture(boundAccountId); // bound request: refuses at once when the session is not that account
      const started = this.session.state(); // S2.0b: every non-authentication request belongs to the session it started in (D-1)
      let ticket: Ticket | null = null;

      try {
        // C3.1 (D-C3-2): once logout has begun no new authenticated request starts (checked again right before dispatch below)
        if (!authEndpoint && !logoutCleanup && this.credentials.isLogoutPending()) throw this.logoutInProgress(normalizedEndpoint);
        if (!authEndpoint) {
          if (logoutCleanup) {
            // C3.1 (Q1): only the in-memory ticket of the session being signed out; never adopted from the store or reconciled
            ticket = this.credentials.isLogoutPending() ? this.credentials.ticket() : null;
            if (!ticket) throw new ApiError('Push-token cleanup skipped: no signed-in session in memory.', normalizedEndpoint, undefined, { code: 'LOGOUT_CLEANUP_SKIPPED' });
          } else {
            ticket = await this.requestTicket(identityEndpoint); // the token comes from the session ticket, not from a fresh store read
          }
          guard.assertUnchanged();
          if (!this.session.isUnchanged(started) || (ticket && ticket.epoch !== started.epoch)) throw new AccountChangedError();
          if (replayOf && (!ticket || ticket.sessionId !== replayOf.sessionId || ticket.epoch !== replayOf.epoch)) throw new AccountChangedError();
          if (!ticket) throw new ApiError('Sign in required: there is no usable session on this device.', normalizedEndpoint, 401, { code: 'NO_SESSION' });
        }
        // authentication endpoints (login, refresh, logout) carry no Authorization header; cookies are never sent or stored
        const authHeaders: Record<string, string> = { ...MOBILE_CLIENT_HEADER, ...(ticket ? { Authorization: `Bearer ${ticket.accessToken}` } : {}) };
        const mergedHeaders = this.mergeHeaders(authHeaders, fetchOptions.headers);
        const hasContentType =
          Object.keys(mergedHeaders).some((key) => key.toLowerCase() === 'content-type');
        const isFormDataBody =
          typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData;

        if (!hasContentType && !isFormDataBody) {
          mergedHeaders['Content-Type'] = 'application/json';
        }
        const requestOptions: RequestInit = {
          ...fetchOptions,
          headers: mergedHeaders,
          credentials: 'omit',
        };

        for (const interceptor of this.requestInterceptors) {
          await interceptor({ endpoint, normalizedEndpoint, url, options: requestOptions });
        }

        if (ticket) this.credentials.assertCurrent(ticket); // S2.0b: the ticket's session is still the current one
        // C3.1: synchronous re-check right before dispatch (a logout may have begun while the ticket or interceptors were awaited)
        if (!authEndpoint && !logoutCleanup && this.credentials.isLogoutPending()) throw this.logoutInProgress(normalizedEndpoint);
        guard.assertUnchanged();
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await fetch(url, {
            ...requestOptions,
            signal: controller.signal,
          });

          for (const interceptor of this.responseInterceptors) {
            await interceptor({ endpoint, normalizedEndpoint, url, response });
          }

          if (response.status === 401) {
            clearTimeout(timeoutId); // this response's body is never read; the refresh and the replay are separate requests with their own timers
            // an authentication endpoint's 401 (wrong password, refused refresh) is reported to its caller; it clears nothing here
            if (authEndpoint || !ticket) throw new ApiError('Authentication required', normalizedEndpoint, 401);
            // C3.1 (D-C3-6): the push-token cleanup during logout never refreshes, replays or ends the session
            if (logoutCleanup) throw new ApiError('Authentication required', normalizedEndpoint, 401);
            return await this.handleUnauthorized(endpoint, options, ticket, normalizedEndpoint, skipAuthRefresh || !!replayOf);
          }

          if (!response.ok) {
            const errorPayload = await readWithin(response.json(), controller.signal)
              .catch(async () => ({ error: await readWithin(response.text(), controller.signal).catch(() => '') }));
            throw new ApiError(
              errorPayload?.error || `HTTP ${response.status}`,
              normalizedEndpoint,
              response.status,
              errorPayload
            );
          }

          if (response.status === 204) return null;

          const contentType = response.headers.get('content-type') || '';
          if (contentType.includes('application/json')) {
            trackEvent('api_request_success', {
              endpoint: normalizedEndpoint,
              method,
              status: response.status,
            });
            return await readWithin(response.json(), controller.signal); // `return await`: the finally below runs only after the body
          }

          trackEvent('api_request_success', {
            endpoint: normalizedEndpoint,
            method,
            status: response.status,
          });
          return await readWithin(response.text(), controller.signal);
        } finally {
          clearTimeout(timeoutId); // every outcome: success, HTTP error, timeout, network failure
        }
      } catch (error: any) {
        const normalizedError =
          error?.name === 'AbortError'
            ? new ApiError('Request timeout', normalizedEndpoint)
            : error?.code === 'ACCOUNT_CHANGED'
              ? new ApiError(error.message, normalizedEndpoint, undefined, { code: 'ACCOUNT_CHANGED' })
            : error?.code === 'CREDENTIAL_STORAGE_UNAVAILABLE'
              // C1-Safe: secure storage could not be used; keep the code (no status: never treated as a rejected session)
              ? new ApiError(error.message, normalizedEndpoint, undefined, { code: 'CREDENTIAL_STORAGE_UNAVAILABLE', operation: error.operation })
            : error instanceof ApiError
              ? error
              : error instanceof Error
                ? new ApiError(error.message || 'Network error', normalizedEndpoint)
                : new ApiError('Network error', normalizedEndpoint);

        lastError = normalizedError;

        for (const interceptor of this.errorInterceptors) {
          await interceptor({ endpoint, normalizedEndpoint, url, error: normalizedError });
        }

        const status = normalizedError instanceof ApiError ? normalizedError.status || 0 : 0;
        const isSilentStatus = silentStatuses.has(status);
        if (!isSilentStatus) {
          trackEvent('api_request_error', {
            endpoint: normalizedEndpoint,
            method,
            status,
            attempt,
          });
          captureException(normalizedError, {
            endpoint: normalizedEndpoint,
            method,
            attempt,
          });
        }

        if (attempt < retries && this.isRetriableError(normalizedError)) {
          const jitter = Math.floor(Math.random() * 150);
          const backoffMs = 300 * Math.pow(2, attempt) + jitter;
          await this.sleep(backoffMs);
          continue;
        }

        throw normalizedError;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new ApiError('Network error', normalizedEndpoint);
  }

  // Auth endpoints (always online)
  async login(email: string, password: string) {
    const response = await this.request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      retries: 0,
    });

    if (response?.token) {
      this.session.invalidate(); // before the new tokens are stored: no bound request can pick them up for the previous account
      this.credentials.beginSessionChange(); // S2.0b: the previous session's tickets are stale from here on
      await this.setSessionTokens(response.token, response.refreshToken);
      // fresh credentials: an earlier "could not be saved" marker is cleared only once they are verified in the store (read back)
      if (await this.storedTokensEqual(response.token, response.refreshToken)) await this.clearUnsavedMarker();
    }

    return response;
  }

  async getCurrentUser() {
    return this.request('/auth/me', { retries: 0 });
  }

  /**
   * C1-Safe D-1: can the STORED refresh token be taken as the current session's persisted refresh token?
   *  - persist-degraded: no; the live token exists only in memory, the stored one is stale;
   *  - credential-unknown: no; whether the stored token is the live one cannot be known;
   *  - a session adopted in this process (otherwise): yes; store and memory agree;
   *  - no session in memory (e.g. after a restart): only if the existing unsaved-credentials marker does not name it as stale and is
   *    readable (read only; the marker is never changed here).
   */
  private async storedRefreshTokenIsCurrent(storedRefreshToken: string): Promise<boolean> {
    const status = this.credentials.status();
    if (status === 'persist-degraded' || status === 'credential-unknown') return false;
    if (this.credentials.ticket()) return true;
    const marker = await this.readUnsavedMarker(storedRefreshToken);
    return marker.kind === 'absent' || marker.kind === 'obsolete';
  }

  /**
   * Option A: does a successful logout reply EXPLICITLY confirm that the submitted refresh token was revoked? The current
   * /api/auth/logout reply never does (server/index.js:781-805: a constant { message } with HTTP 200, even when its deleteMany matches no
   * token or fails), so this is false. Only a future, separately approved server contract may define the confirmation, here.
   */
  private serverConfirmedRevocation(_reply: unknown): boolean {
    return false;
  }

  /**
   * C1-Safe: logout never stops before the local clearing. Reporting contract (Option A):
   *  - `serverLogoutAccepted`: the logout request got a successful reply (says nothing about revocation);
   *  - `serverRevoked`: the server EXPLICITLY confirmed the revocation (serverConfirmedRevocation) AND the token sent is confirmably the
   *    current session's persisted refresh token (storedRefreshTokenIsCurrent, D-1). Under the current server it is always false:
   *    false means "current-session revocation not confirmed", not "the server revoked nothing";
   *  - an unreadable stored refresh token is treated as unavailable: the server is asked to log out without one;
   *  - both token removals are attempted and the session is invalidated even if one fails; a removal failure is surfaced AFTER that,
   *    as the storage error carrying `logoutResult`; a server failure is surfaced the same way (as before, the call rejects).
   */
  async logout(): Promise<{ serverLogoutAccepted: boolean; serverRevoked: boolean; credentialsCleared: boolean }> {
    // C3.1: the logout guard AuthContext opened before the push-token cleanup (or a new one); waits up to 10 s for a running refresh.
    // Guard-close ownership: a guard opened by the CALLER (AuthContext) stays pending until the caller's runLogoutCleanup has finished;
    // only a guard this call created itself is closed when this call completes.
    const opened = this.credentials.openLogoutHandle();
    const createdHere = !opened;
    const handle = opened || (await this.beginLogout());
    try {
      // C-1: exact ownership before anything is captured, sent or deleted (a newer session is never touched)
      if (!this.credentials.ownsCleanup(handle)) throw this.sessionReplaced();
      // D-C3-3: the live in-memory refresh token first (it is the server's latest issue, also when persist-degraded / credential-unknown);
      // the stored one only when the existing C2 checks prove it current; otherwise null. Ownership is re-checked after every await.
      let refreshToken: string | null = this.credentials.liveRefreshToken();
      let tokenConfirmedCurrent = refreshToken !== null;
      if (refreshToken === null) {
        let stored: string | null = null;
        try { stored = await storage.getItemAsync(REFRESH_TOKEN_KEY); } catch { stored = null; } // unreadable: never aborts the logout
        if (!this.credentials.ownsCleanup(handle)) throw this.sessionReplaced();
        const current = stored ? await this.storedRefreshTokenIsCurrent(stored) : false;
        if (!this.credentials.ownsCleanup(handle)) throw this.sessionReplaced();
        if (stored && current) { refreshToken = stored; tokenConfirmedCurrent = true; }
      }
      // D-C3-5 / R-1, ONE synchronous block: invalidate locally, queue both deletions (with the deferred-marker step, C-3) in the
      // credential lock, and record the logout's own invalidation. Any later sign-in's writes are queued after these deletions.
      this.logoutAfterDeletes = (notCleared) => this.finishLogoutDeletion(handle, notCleared);
      const deletion = this.clearSession();
      this.credentials.markLogoutEnded(handle);
      let serverLogoutAccepted = false;
      let serverRevoked = false;
      let serverReply: unknown = null;
      let serverError: unknown = null;
      try {
        serverReply = await this.request('/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ refreshToken, invalidateAll: false }), // D-C3-4: other devices keep their sessions
          retries: 0,
          _skipAuthRefresh: true,
        });
        serverLogoutAccepted = true;
      } catch (error) {
        serverError = error;
      }
      // Option A: a 2xx is acceptance, never revocation; revocation needs an explicit confirmation (none today) for a confirmed-current token
      if (serverLogoutAccepted && refreshToken && tokenConfirmedCurrent && this.serverConfirmedRevocation(serverReply)) serverRevoked = true;
      const cleared = await deletion;
      const credentialsCleared = cleared.notCleared.length === 0;
      if (!credentialsCleared) {
        // keep the original storage error (and its code); an object check, so it also holds for errors created in another realm
        const error: any = cleared.error && typeof cleared.error === 'object' ? cleared.error : new Error('The saved sign-in details could not be removed from this device.');
        error.logoutResult = { serverLogoutAccepted, serverRevoked, credentialsCleared, notCleared: cleared.notCleared };
        throw error;
      }
      if (serverError) {
        const error: any = serverError && typeof serverError === 'object' ? serverError : new Error('The server could not be told about the sign-out.');
        error.logoutResult = { serverLogoutAccepted: false, serverRevoked: false, credentialsCleared };
        throw error;
      }
      return { serverLogoutAccepted, serverRevoked, credentialsCleared };
    } finally {
      if (this.deferredMarker && this.deferredMarker.handleId === handle.id) this.deferredMarker = null;
      if (createdHere) this.credentials.closeLogout(handle); // C-5: only this logout's own guard, and only if this call created it
    }
  }

  /**
   * C3.1: begin (or join) the logout of the current session. The guard is set SYNCHRONOUSLY, so from this call on no new authenticated
   * request, refresh or replay starts; then it waits at most 10 s for a refresh that is already running (D-C3-1). Returns the handle.
   */
  async beginLogout(): Promise<LogoutHandle> {
    const open = this.credentials.openLogoutHandle();
    const handle = open && this.credentials.ownsCleanup(open) ? open : this.credentials.beginLogout();
    await this.credentials.awaitActiveRefresh(LOGOUT_REFRESH_WAIT_MS, (ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
    return handle;
  }

  /**
   * C3.1 (C-4): run AuthContext's destructive logout cleanup inside the credential lock, and only while `handle` still owns cleanup (no
   * newer session). Any later sign-in's credential writes are queued behind it. Closes the handle's own guard. True when it ran.
   */
  async runLogoutCleanup(handle: LogoutHandle, cleanup: () => Promise<void>): Promise<boolean> {
    return this.credentials.runExclusive(async () => {
      try {
        if (!this.credentials.ownsCleanup(handle)) return false;
        await cleanup();
        return true;
      } finally {
        if (this.deferredMarker && this.deferredMarker.handleId === handle.id) this.deferredMarker = null;
        this.credentials.closeLogout(handle);
      }
    });
  }

  /** C3.1 (C-4): synchronous ownership check right before session-binding and UI cleanup. */
  isLogoutOwner(handle: LogoutHandle): boolean {
    return this.credentials.ownsCleanup(handle);
  }

  /** C3.1 (R-3): record a marker request made while logout is pending; written (or dropped) by finishLogoutDeletion. */
  private async deferMarker(accountId: string | null): Promise<void> {
    const open = this.credentials.openLogoutHandle();
    if (open) this.deferredMarker = { accountId, handleId: open.id };
  }

  /**
   * C3.1 (C-3): runs INSIDE the logout's deletion lock task (never takes the lock itself). Writes the deferred marker only if the stored
   * refresh token could not be deleted (it can only be this session's stale token: any later sign-in writes after this task), then
   * re-checks whether that token really remains, so `notCleared` is reported honestly. An existing marker is never removed.
   */
  private async finishLogoutDeletion(handle: LogoutHandle, notCleared: string[]): Promise<string[]> {
    const deferred = this.deferredMarker && this.deferredMarker.handleId === handle.id ? this.deferredMarker : null;
    if (deferred) this.deferredMarker = null;
    if (!deferred || !notCleared.includes(REFRESH_TOKEN_KEY)) return notCleared;
    try { await this.setUnsavedMarker(deferred.accountId); } catch { /* its fallback already attempted to delete the stale token */ }
    try {
      if ((await storage.getItemAsync(REFRESH_TOKEN_KEY)) === null) return notCleared.filter((key) => key !== REFRESH_TOKEN_KEY);
    } catch { /* cannot be confirmed: it stays reported */ }
    return notCleared;
  }

  private logoutInProgress(endpoint: string): ApiError {
    return new ApiError('Signing out: this request was not sent.', endpoint, undefined, { code: 'LOGOUT_IN_PROGRESS' });
  }

  /** C3.1 (U-1): a newer session started before this logout invalidated: nothing was captured, sent or removed. */
  private sessionReplaced(): ApiError {
    const error: any = new ApiError('A newer session replaced this one; nothing was signed out or removed.', '/api/auth/logout', undefined, { code: 'SESSION_REPLACED' });
    error.logoutResult = { serverLogoutAccepted: false, serverRevoked: false, credentialsCleared: false, notCleared: [] };
    return error;
  }

  async registerDeviceToken(token: string) {
    return this.request('/notifications/device-token', {
      method: 'POST',
      body: JSON.stringify({ token }),
      retries: 0,
    });
  }

  async unregisterDeviceToken() {
    if (this.credentials.isLogoutPending()) {
      // C3.1 (Q1/Q2): the ONE authenticated request allowed during logout: in-memory ticket only, at most 5 s, never refreshes or replays
      return this.request('/notifications/device-token', { method: 'DELETE', retries: 0, timeoutMs: LOGOUT_CLEANUP_TIMEOUT_MS, _logoutCleanup: true });
    }
    return this.request('/notifications/device-token', {
      method: 'DELETE',
      retries: 0,
    });
  }

  // Dashboard (online only)
  async getDashboardStats() {
    return this.request('/mobile/dashboard');
  }

  // ========== OFFLINE-FIRST METHODS ==========

  async getCustomers() {
    if (IS_ONLINE_ONLY_RUNTIME) {
      const response = await this.request('/mobile/customers');
      return Array.isArray(response?.data) ? response.data : response;
    }

    const syncEngine = this.getSyncEngine();
    const customers = await this.getCustomerRepo().getAll();
    if (await this.isOnline()) {
      syncEngine.sync().catch(console.error);
    }
    return customers;
  }

  async createCustomer(customerData: any) {
    if (IS_ONLINE_ONLY_RUNTIME) {
      return this.request('/customers', {
        method: 'POST',
        headers: { 'X-Client-Request-Id': customerData.clientRequestId || createClientRequestId('customers') },
        body: JSON.stringify(customerData),
      });
    }

    const syncEngine = this.getSyncEngine();
    const customerRepo = this.getCustomerRepo();
    const queued = await syncEngine.queueWithRecords({
      tableName: 'customers',
      action: 'create',
      payload: {
        name: customerData.name,
        email: customerData.email,
        phone: customerData.phone,
        address: customerData.address,
        city: customerData.city,
        credit_limit: customerData.creditLimit,
        status: customerData.status,
        trn: customerData.trn,
      },
      prepare: () => customerRepo.prepareCustomer({
        serverId: '',
        name: customerData.name,
        email: customerData.email,
        phone: customerData.phone,
        address: customerData.address,
        city: customerData.city,
        creditLimit: customerData.creditLimit || 0,
        currentBalance: 0,
        status: customerData.status || 'active',
        emirate: customerData.emirate || 'Dubai',
        trn: customerData.trn,
      }),
    });
    const customer = await customerRepo.getById(queued.recordId);

    if (await this.isOnline()) {
      syncEngine.sync().catch(console.error);
    }

    return customer;
  }

  async updateCustomer(id: string, customerData: any) {
    if (IS_ONLINE_ONLY_RUNTIME) {
      return this.request(`/customers/${id}`, {
        method: 'PUT',
        body: JSON.stringify(customerData),
      });
    }

    const syncEngine = this.getSyncEngine();
    const customerRepo = this.getCustomerRepo();
    const customer = await customerRepo.getById(id);
    await syncEngine.queueWithRecords({
      tableName: 'customers',
      action: 'update',
      payload: { id: customer.serverId, ...customerData },
      prepare: () => customerRepo.prepareCustomerUpdate(customer, customerData),
    });

    if (await this.isOnline()) {
      syncEngine.sync().catch(console.error);
    }

    return customer;
  }

  async getProducts() {
    if (IS_ONLINE_ONLY_RUNTIME) {
      const response = await this.request('/mobile/products');
      return Array.isArray(response?.data) ? response.data : response;
    }

    const syncEngine = this.getSyncEngine();
    const products = await this.getProductRepo().getAll();
    if (await this.isOnline()) {
      syncEngine.sync().catch(console.error);
    }
    return products;
  }

  async getOrders() {
    if (IS_ONLINE_ONLY_RUNTIME) {
      const response = await this.request('/mobile/orders');
      return Array.isArray(response?.data) ? response.data : response;
    }

    const syncEngine = this.getSyncEngine();
    const orders = await this.getOrderRepo().getAll();
    if (await this.isOnline()) {
      syncEngine.sync().catch(console.error);
    }
    return orders;
  }

  async createOrder(orderData: any) {
    const clientRequestId = orderData.clientRequestId || createClientRequestId('orders');

    if (IS_ONLINE_ONLY_RUNTIME) {
      return this.request('/orders', {
        method: 'POST',
        headers: { 'X-Client-Request-Id': clientRequestId },
        body: JSON.stringify({ ...orderData, clientRequestId }),
      });
    }

    const syncEngine = this.getSyncEngine();
    await this.assertLocalVanStock(orderData, syncEngine);
    const orderRepo = this.getOrderRepo();
    const orderNumber = await nextTemporaryDocumentNumber('SO');
    const queued = await syncEngine.queueWithRecords({
      tableName: 'orders',
      action: 'create',
      clientRequestId,
      payload: { ...orderData, clientRequestId },
      prepare: () => orderRepo.prepareOrder({
        customerId: orderData.customer_id,
        clientRequestId,
        orderNumber,
        totalAmount: orderData.total_amount || 0,
        status: orderData.status || 'PENDING',
        items: orderData.order_items || [],
      }),
    });
    const order = await orderRepo.getById(queued.recordId);

    if (await this.isOnline()) {
      syncEngine.sync().catch(console.error);
    }

    return order;
  }

  /**
   * Inventory conflict policy, device side: do not let a van sale exceed the stock this device knows about
   * (last van-stock snapshot minus van sales already queued). The server re-checks at sync time and parks conflicts
   * for a supervisor, so this guard is a convenience for the salesman, not the only line of defence.
   */
  private async assertLocalVanStock(orderData: any, syncEngine: any) {
    const type = orderData.order_type || orderData.orderType || 'VAN_SALE';
    if (type !== 'VAN_SALE' || (orderData.status || 'PENDING') !== 'CONFIRMED') return;
    if (orderData.skip_local_stock_check === true && __DEV__) return; // dev harness only: used to provoke a server-side conflict
    try {
      const { loadVanLines } = require('./stockOps'); // lazy: stockOps imports this module
      if (await this.isOnline()) await loadVanLines().catch(() => undefined); // refresh the snapshot when we can
      const { lines } = await loadVanLines();
      const known: Record<string, number> = {};
      const names: Record<string, string> = {};
      for (const l of lines) { known[l.productId] = (known[l.productId] || 0) + l.quantity; names[l.productId] = l.productName; }
      const pending = await syncEngine.getPendingVanSaleQuantities();
      const wanted: Record<string, number> = {};
      for (const line of orderData.order_items || []) {
        const pid = line.product_id || line.productId;
        wanted[pid] = (wanted[pid] || 0) + Number(line.quantity || 0);
      }
      for (const pid of Object.keys(wanted)) {
        if (!(pid in known)) continue; // product not on the van snapshot: let the server decide
        const available = known[pid] - (pending[pid] || 0);
        if (wanted[pid] > available) {
          const err: any = new Error(`Only ${Math.max(available, 0)} of ${names[pid] || 'this product'} available on your van (including sales waiting to sync). Requested ${wanted[pid]}.`);
          err.code = 'INSUFFICIENT_LOCAL_STOCK';
          throw err;
        }
      }
    } catch (error: any) {
      if (error?.code === 'INSUFFICIENT_LOCAL_STOCK') throw error;
      // no snapshot yet (never loaded online): cannot check locally, the server will
    }
  }

  async updateOrder(id: string, orderData: any) {
    if (IS_ONLINE_ONLY_RUNTIME) {
      return this.request(`/orders/${id}`, {
        method: 'PUT',
        headers: { 'X-Client-Request-Id': orderData.clientRequestId || createClientRequestId('orders') },
        body: JSON.stringify(orderData),
      });
    }

    const syncEngine = this.getSyncEngine();
    await syncEngine.queueSync('orders', id, 'update', {
      id,
      ...orderData,
    });

    if (await this.isOnline()) {
      syncEngine.sync().catch(console.error);
    }

    return { success: true };
  }

  async createCollection(collectionData: any) {
    const clientRequestId = collectionData.clientRequestId || createClientRequestId('collections');
    const payload = {
      customer_id: collectionData.customer_id || collectionData.customerId,
      invoice_id: collectionData.invoice_id || collectionData.invoiceId,
      method: collectionData.method || 'CASH',
      amount: Number(collectionData.amount || 0),
      ref_no: collectionData.ref_no || collectionData.refNo || collectionData.referenceNumber,
      collected_at: collectionData.collected_at || collectionData.collectedAt || new Date().toISOString(),
      notes: collectionData.notes,
      clientRequestId,
      deviceTimestamp: new Date().toISOString(),
    };

    if (IS_ONLINE_ONLY_RUNTIME) {
      return this.request('/collections', {
        method: 'POST',
        headers: { 'X-Client-Request-Id': clientRequestId },
        body: JSON.stringify(payload),
      });
    }

    const syncEngine = this.getSyncEngine();
    const fieldOps = this.getFieldOpsRepo();
    const queued = await syncEngine.queueWithRecords({
      tableName: 'collections',
      action: 'create',
      clientRequestId,
      payload,
      prepare: () => fieldOps.prepareCollection({
        clientRequestId,
        customerId: payload.customer_id,
        invoiceId: payload.invoice_id,
        method: payload.method,
        amount: payload.amount,
        refNo: payload.ref_no,
        notes: payload.notes,
        collectedAt: payload.collected_at,
      }),
    });
    if (await this.isOnline()) syncEngine.sync().catch(console.error);
    return { id: queued.recordId, ...payload, status: 'PENDING_SYNC', offline: true };
  }

  async createReturn(returnData: any) {
    const clientRequestId = returnData.clientRequestId || createClientRequestId('returns');
    const payload = {
      customer_id: returnData.customer_id || returnData.customerId,
      order_id: returnData.order_id || returnData.orderId,
      invoice_id: returnData.invoice_id || returnData.invoiceId,
      reason: returnData.reason,
      notes: returnData.notes,
      items: returnData.items || returnData.return_items || [],
      total_amount: returnData.total_amount || returnData.totalAmount,
      photo_url: returnData.photo_url || returnData.photoUrl,
      clientRequestId,
      deviceTimestamp: new Date().toISOString(),
    };

    if (IS_ONLINE_ONLY_RUNTIME) {
      return this.request('/returns', {
        method: 'POST',
        headers: { 'X-Client-Request-Id': clientRequestId },
        body: JSON.stringify(payload),
      });
    }

    const syncEngine = this.getSyncEngine();
    const fieldOps = this.getFieldOpsRepo();
    const queued = await syncEngine.queueWithRecords({
      tableName: 'sales_returns',
      action: 'create',
      clientRequestId,
      payload,
      prepare: () => fieldOps.prepareReturn({
        clientRequestId,
        customerId: payload.customer_id,
        orderId: payload.order_id,
        invoiceId: payload.invoice_id,
        reason: payload.reason,
        notes: payload.notes,
        photoUrl: payload.photo_url,
        totalAmount: Number(payload.total_amount || 0),
        items: payload.items,
      }),
    });
    if (await this.isOnline()) syncEngine.sync().catch(console.error);
    return { id: queued.recordId, ...payload, status: 'PENDING_SYNC', offline: true };
  }

  async submitSettlement(settlementData: any) {
    const clientRequestId = settlementData.clientRequestId || createClientRequestId('settlements');
    const payload = {
      ...settlementData,
      actualCountedCash: Number(settlementData.actualCountedCash ?? settlementData.actual_counted_cash ?? 0),
      businessDate: settlementData.businessDate || new Date().toISOString().slice(0, 10),
      submit: settlementData.submit !== false,
      clientRequestId,
      deviceTimestamp: new Date().toISOString(),
    };

    if (IS_ONLINE_ONLY_RUNTIME) {
      const created = await this.request('/settlements', {
        method: 'POST',
        headers: { 'X-Client-Request-Id': clientRequestId },
        body: JSON.stringify(payload),
      });
      if (payload.submit === false) return created;
      return this.request(`/settlements/${created.id}/submit`, { method: 'POST' });
    }

    const syncEngine = this.getSyncEngine();
    const fieldOps = this.getFieldOpsRepo();
    const queued = await syncEngine.queueWithRecords({
      tableName: 'settlements',
      action: 'create',
      clientRequestId,
      payload,
      prepare: () => fieldOps.prepareSettlement({
        clientRequestId,
        businessDate: payload.businessDate,
        expectedCash: Number(payload.expectedCash ?? payload.expected_cash ?? 0),
        actualCash: Number(payload.actualCountedCash ?? payload.actual_cash ?? 0),
        notes: payload.notes,
        payload,
        stockCounts: payload.inventoryItems || payload.stockCounts || [],
      }),
    });
    if (await this.isOnline()) syncEngine.sync().catch(console.error);
    return { id: queued.recordId, ...payload, status: 'PENDING_SYNC', offline: true };
  }

  async getCustomer(id: string) {
    return this.request(`/customers/${id}`);
  }

  async getOrder(id: string) {
    return this.request(`/orders/${id}`);
  }

  async getPrintPreview(kind: 'invoices' | 'collections' | 'returns', id: string, format = 'a4') {
    return this.request(`/mobile/print/${kind}/${id}?format=${encodeURIComponent(format)}`);
  }

  async getVanStock() {
    const response = await this.request('/mobile/van-stock');
    return Array.isArray(response?.data) ? response.data : response;
  }

  async getCreditAging(customerId: string) {
    return this.request(`/credit/aging?customerId=${customerId}`);
  }

  async getCustomerLedger(customerId: string) {
    return this.request(`/mobile/customers/${customerId}/ledger`);
  }

  async getCustomerPricing(customerId: string) {
    const response = await this.request(`/mobile/customers/${customerId}/pricing`);
    return Array.isArray(response?.data) ? response.data : response;
  }

  async registerPDC(data: any) {
    return this.request('/credit/pdc', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getWarehouses() {
    return this.request('/warehouse');
  }

  async getWarehouseStock(id: string) {
    return this.request(`/warehouse/${id}/stock`);
  }

  async getOptimalLoad(routeId?: string) {
    const response = await this.request('/load-balancing/predict', {
      method: 'POST',
      body: JSON.stringify({
        routeId: routeId || 'default-route',
        date: new Date().toISOString(),
      }),
    });

    return {
      ...response,
      load: {
        items: response.predictedLoad || [],
      },
    };
  }

  async createLoadRequest(data: any) {
    // A load request asks the warehouse for stock; it is not a van-to-van transfer.
    return this.request('/inventory/load-requests', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getPromotions() {
    const response = await this.request('/mobile/promotions').catch(() => this.request('/promotions'));
    return Array.isArray(response?.data) ? response.data : response;
  }

  async getBeatPlan(date?: string) {
    if (date) {
      return this.request(`/journey-plans?date=${date}`);
    }
    return this.request('/journey-plans?today=true');
  }

  async getTodayRoutePlans() {
    return this.request('/mobile/route/today');
  }

  async resequenceJourneyPlan(
    planId: string,
    stops: Array<{ customerId: string; dayOfWeek: string; sequence: number }>
  ) {
    return this.request(`/journey-plans/${planId}/stops/resequence`, {
      method: 'PUT',
      body: JSON.stringify({ stops }),
      retries: 0,
    });
  }

  async visitCheckIn(payload: { customerId: string; latitude: number; longitude: number; approvalCode?: string }) {
    if (!IS_ONLINE_ONLY_RUNTIME) {
      const syncEngine = this.getSyncEngine();
      const clientRequestId = createClientRequestId('visits');
      const checkInTime = new Date().toISOString();
      const fieldOps = this.getFieldOpsRepo();
      const queued = await syncEngine.queueWithRecords({
        tableName: 'customer_visits',
        action: 'create',
        clientRequestId,
        payload: {
          customerId: payload.customerId,
          checkInTime,
          checkInLat: payload.latitude,
          checkInLng: payload.longitude,
          clientRequestId,
          deviceTimestamp: new Date().toISOString(),
          // competitor coverage: supervisor code for a check-in outside the geofence (redeemed by the server on sync)
          ...(payload.approvalCode ? { approvalCode: payload.approvalCode } : {}),
        },
        prepare: () => fieldOps.prepareVisit({
          clientRequestId,
          customerId: payload.customerId,
          checkInTime,
          checkInLat: payload.latitude,
          checkInLng: payload.longitude,
        }),
      });
      if (await this.isOnline()) syncEngine.sync().catch(console.error);
      return { id: clientRequestId, localId: queued.recordId, offline: true };
    }

    return this.request('/visits/check-in', {
      method: 'POST',
      body: JSON.stringify(payload),
      retries: 0,
    });
  }

  async visitCheckOut(payload: {
    visitId: string;
    latitude: number;
    longitude: number;
    notes?: string;
  }) {
    if (!IS_ONLINE_ONLY_RUNTIME) {
      const syncEngine = this.getSyncEngine();
      await syncEngine.assertOwnQueuedRequest(payload.visitId); // M4.4.5B-S1: refuse BEFORE the local visit is changed, so the queue and the visit never diverge
      await this.getFieldOpsRepo().completeVisit(payload.visitId, {
        checkOutTime: new Date().toISOString(),
        checkOutLat: payload.latitude,
        checkOutLng: payload.longitude,
        notes: payload.notes,
      });
      await syncEngine.amendQueuedPayload(payload.visitId, {
        checkOutTime: new Date().toISOString(),
        checkOutLat: payload.latitude,
        checkOutLng: payload.longitude,
        notes: payload.notes,
      });
      if (await this.isOnline()) syncEngine.sync().catch(console.error);
      return { id: payload.visitId, offline: true };
    }

    return this.request('/visits/check-out', {
      method: 'POST',
      body: JSON.stringify(payload),
      retries: 0,
    });
  }
}

export const apiClient = new ApiClient();
export const api = apiClient;

export const shiftsAPI = {
  getActive: async () => {
    try {
      return await apiClient.request('/shifts/active', { retries: 0, silentStatuses: [404] });
    } catch (e: any) {
      if (e.status === 404) return null;
      if (e.message && e.message.includes('404')) return null;
      throw e;
    }
  },
  getActiveQuiet: async () => {
    try {
      return await apiClient.request('/shifts/active', { retries: 0, silentStatuses: [404] });
    } catch (e: any) {
      if (e.status === 404) return null;
      if (e.message && e.message.includes('404')) return null;
      throw e;
    }
  },
  start: async (data: { vanId?: string; startOdometer: number; notes?: string }) => {
    return apiClient.request('/shifts/start', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  end: async (data: { endOdometer: number; cashCollected: number; notes?: string }) => {
    return apiClient.request('/shifts/end', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
};

export const authAPI = {
  login: (email: string, password: string) => apiClient.login(email, password),
  getCurrentUser: () => apiClient.getCurrentUser(),
  logout: () => apiClient.logout(),
};

export const notificationsAPI = {
  registerDeviceToken: (token: string) => apiClient.registerDeviceToken(token),
  unregisterDeviceToken: () => apiClient.unregisterDeviceToken(),
};

export const dashboardAPI = {
  getStats: () => apiClient.getDashboardStats(),
};

export const customersAPI = {
  getAll: () => apiClient.getCustomers(),
  create: (data: any) => apiClient.createCustomer(data),
  update: (id: string, data: any) => apiClient.updateCustomer(id, data),
};

export const productsAPI = {
  getAll: () => apiClient.getProducts(),
};

export const ordersAPI = {
  getAll: () => apiClient.getOrders(),
  create: (data: any) => apiClient.createOrder(data),
  update: (id: string, data: any) => apiClient.updateOrder(id, data),
};

export const collectionsAPI = {
  create: (data: any) => apiClient.createCollection(data),
};

export const returnsAPI = {
  create: (data: any) => apiClient.createReturn(data),
};

export const settlementsAPI = {
  submit: (data: any) => apiClient.submitSettlement(data),
};

export const printAPI = {
  preview: (kind: 'invoices' | 'collections' | 'returns', id: string, format: 'thermal' | 'a4' = 'a4') =>
    apiClient.getPrintPreview(kind, id, format),
};

export const vanStockAPI = {
  getAll: () => apiClient.getVanStock(),
};

export const creditAPI = {
  getAging: (customerId: string) => apiClient.getCreditAging(customerId),
  /**
   * Authoritative receivable statement (server-side calculation, same as the web Receivables screen). The last good
   * statement is cached per customer so the screen still works offline; `cached` + `asOf` tell the UI how old it is.
   */
  getStatement: async (customerId: string): Promise<{ statement: any; cached: boolean; asOf: string | null }> => {
    // M4.4.5B: the cache is per account, never served after 401/403/404, cleared at logout and account switch (statementCache.ts)
    const AsyncStorage = require('@react-native-async-storage/async-storage').default;
    // C4.2: the cache belongs to the account BOUND to this session (sign-in, verified restore), never to whatever the cached profile says
    const accountId: string | null = apiClient.getSessionAccountId();
    return fetchStatementWithCache({ kv: AsyncStorage, accountId, customerId, fetcher: () => apiClient.request(`/mobile/customers/${customerId}/statement`) });
  },
  getLedger: (customerId: string) => apiClient.getCustomerLedger(customerId),
  getCustomerPricing: (customerId: string) => apiClient.getCustomerPricing(customerId),
  registerPDC: (data: any) => apiClient.registerPDC(data),
};

export const warehouseAPI = {
  getAll: () => apiClient.getWarehouses(),
  getStock: (id: string) => apiClient.getWarehouseStock(id),
};
