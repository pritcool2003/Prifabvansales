import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import storage, { isCredentialStorageError } from '../utils/storage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { activateAccount, deactivateAccount } from '../services/statementCache';
import { authAPI, apiClient } from '../services/api';
import { deviceService } from '../services/device';
import { setUserContext, trackEvent } from '../services/observability';
import { syncEngine } from '../services/syncEngine';
import { subscribeSessionExpired } from '../services/syncStatus';
import { createProfileCoordinator, tokenOwner, verifiedProfile } from '../services/profileStore';

interface User {
  id: string;
  email: string;
  name: string;
  role: string;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  /** Set when the server rejected the stored credentials; cleared on the next successful sign-in. */
  sessionExpired: boolean;
  /** True while a logout waits for the running synchronisation to finish (it never clears credentials while a request is in flight). */
  loggingOut: boolean;
  /** C1-Safe: secure storage could not be read at start-up; the saved sign-in was KEPT (nothing deleted). retryRestore() tries again. */
  credentialStorageUnavailable: boolean;
  /** C4.1: the saved sign-in could not be confirmed (no answer, server error, unknown credential state) and no cached profile was readable.
   *  The saved sign-in was KEPT (nothing deleted); the app is signed out in a retryable state. retryRestore() tries again. */
  restoreUnavailable: boolean;
  /** C4.2: the cached profile could not be saved and verified for the current session (separate from credentialStorageUnavailable).
   *  The session itself is fine online; offline restart and the offline statement cache wait until a later write verifies. */
  profilePersistenceUnavailable: boolean;
  retryRestore: () => Promise<void>;
  /** C1-Safe: what the last sign-out really achieved (never claims a removal or a server revocation that did not happen). */
  lastSignOut: SignOutReport | null;
}

export interface SignOutReport {
  credentialsCleared: boolean;
  notCleared: string[];
  /** The server replied successfully to the logout request (says nothing about revocation). */
  serverLogoutAccepted: boolean;
  /** The server EXPLICITLY confirmed revocation of the current session's refresh token; false = not confirmed (always, today). */
  serverRevoked: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// C4.2: every live write and deletion of the cached profile goes through this one serialized coordinator (profileStore.ts)
const profiles = createProfileCoordinator(storage, { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as any) });
const PROFILE_WAIT_LIMIT_MS = 5000; // login's write and logout's deletion wait at most this long; the queued operation itself still runs
// C4.2-F1: a sign-in advances the session epoch exactly this much (api.login: invalidate + beginSessionChange). Any other difference means
// another session change interleaved, so the epoch seen afterwards cannot be attributed to this sign-in.
const SIGN_IN_EPOCH_STEPS = 2;

// Initial / post-login synchronisation (M4.1): a fresh install must not wait for a manual tap before the customer list,
// catalogue, prices, promotions and van stock are on the device. Failures are published through syncStatus.
const startBackgroundSync = () => {
  try {
    const { syncEngine } = require('../services/syncEngine');
    syncEngine.sync().catch((error: any) => console.warn('[AUTH] initial sync failed:', error?.message || error));
  } catch (error: any) {
    console.warn('[AUTH] could not start initial sync:', error?.message || error);
  }
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  console.log('🔐 [AUTH] AuthProvider rendering');
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [credentialStorageUnavailable, setCredentialStorageUnavailable] = useState(false);
  const [restoreUnavailable, setRestoreUnavailable] = useState(false);
  const [profilePersistenceUnavailable, setProfilePersistenceUnavailable] = useState(false);
  const [lastSignOut, setLastSignOut] = useState<SignOutReport | null>(null);
  const logoutInFlight = useRef<Promise<void> | null>(null); // one logout at a time; login waits for it
  const restoreSeq = useRef(0); // C4.1: only the latest restore may apply its result
  const sessionEndSeq = useRef(0); // C4.2: incremented synchronously whenever a logout is requested; a sign-in that saw it change is void
  const loginQueue = useRef<Promise<void>>(Promise.resolve()); // F-C42-3: one sign-in at a time; a later sign-in waits until the earlier one settled
  const signOutRequests = useRef(0); // A1: sign-outs the USER asked for (the context's logout); a sign-in requested before one never starts
  // C4.2-F1: who owns the session of exactly this epoch. Used ONLY to compare with a stamped profile's owner before deleting it; never to
  // authenticate, adopt, bind or authorise anything. Sources: a server answer (sign-in, /auth/me), a verified offline adoption, or the local
  // userId claim of the token a restore read in this session. Conflicting owners for one epoch make it unknown (null).
  const sessionOwner = useRef<{ owner: string | null; epoch: number } | null>(null);
  const noteSessionOwner = (owner: string | null | undefined, epoch: number) => {
    if (!owner) return;
    const known = sessionOwner.current;
    sessionOwner.current = { owner: known && known.epoch === epoch && known.owner !== owner ? null : owner, epoch };
  };
  const ownerOfSession = (epoch: number): string | null => (sessionOwner.current && sessionOwner.current.epoch === epoch ? sessionOwner.current.owner : null);

  // Credentials rejected (HTTP 401 after a failed refresh): show the sign-in screen with an explanation. Pending offline
  // work stays in the local queue and syncs after the next sign-in.
  useEffect(() => subscribeSessionExpired(() => {
    setSessionExpired(true);
    // C4.2-F1: the event is raised synchronously right after the API client's invalidation, so the rejected session is the previous epoch
    const endingOwner = ownerOfSession(apiClient.getSessionState().epoch - 1);
    apiClient.invalidateSessionAccount();
    sessionOwner.current = null;
    // C4.2: the ended session's profile is removed through the coordinator, and never once a newer session has started
    const ended = apiClient.getSessionState();
    profiles.deleteForEndingSession({ endingOwner, stillEnding: () => apiClient.isSessionUnchanged(ended) })
      .then((result) => { if (result !== 'deleted') console.warn(`[AUTH] session expired: cached profile not removed (${result})`); })
      .catch(() => undefined);
    setUser(null);
  }), []);

  useEffect(() => {
    // Immediately start checking auth, with a fallback timeout
    console.log('🔐 [AUTH] useEffect triggered');
    let mounted = true;

    const initAuth = async () => {
      console.log('🔐 [AUTH] Starting auth initialization');
      try {
        await syncEngine.initialize().catch((err) => console.warn('Sync recovery warning:', err));
        await checkAuthStatus();
        console.log('🔐 [AUTH] Auth check completed');
      } catch (error) {
        console.warn('❌ [AUTH] Auth init error:', error);
      } finally {
        if (mounted) {
          console.log('🔐 [AUTH] Setting loading to false');
          setLoading(false);
        }
      }
    };

    initAuth();

    // Safety timeout - exit loading state after 15 seconds if initialization hangs
    const timeout = setTimeout(() => {
      if (mounted) {
        console.log('⏰ [AUTH] Loading timeout reached, exiting loading state');
        setLoading(false);
      }
    }, 15000);

    return () => {
      mounted = false;
      clearTimeout(timeout);
    };
  }, []);

  useEffect(() => {
    deviceService.initializeNotificationListeners({
      onForeground: (payload) => {
        console.log('Foreground push payload:', payload.data);
      },
      onTap: (payload) => {
        console.log('Notification tap payload:', payload.data);
      },
    });

    return () => {
      deviceService.cleanupNotificationListeners();
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setUserContext(null);
      return;
    }

    setUserContext(user);
    trackEvent('auth_user_context_set', { role: user.role || 'UNKNOWN' });

    const registerDeviceForPush = async () => {
      const { token } = await deviceService.registerPush();
      if (token) {
        await deviceService.sendPushTokenToServer(token);
      }
    };

    registerDeviceForPush().catch((error) => {
      console.warn('Push registration failed:', error);
    });
  }, [user]);

  const AUTH_USER_KEY = 'auth_user';

  /**
   * C1-Safe: secure storage could not be read. The saved sign-in is KEPT (nothing is deleted) and the app stays signed out in a retryable
   * state (retryRestore, or the next start).
   * C4.2 (A3): the stored token could not be read, so a cached profile's owner cannot be verified: it is NEVER adopted. The profile is only
   * read to report whether one exists.
   * C4.1: the result is applied only while `owns()` holds (no newer restore, no session change, no logout begun).
   */
  const continueWithoutReadableCredentials = async (reason: unknown, owns: () => boolean) => {
    console.warn('🔐 [AUTH] Secure storage is unavailable; the saved sign-in is kept and nothing is deleted.', (reason as any)?.message || reason);
    let cachedRaw: string | null = null;
    try { cachedRaw = await storage.getItemAsync(AUTH_USER_KEY); } catch { cachedRaw = null; }
    if (!owns()) return; // C4.1: superseded (newer restore, session change or logout): apply nothing
    if (cachedRaw) console.warn('🔐 [AUTH] A cached profile exists but cannot be verified without the stored token; it is kept and not used');
    setCredentialStorageUnavailable(true);
    setRestoreUnavailable(true);
  };

  const checkAuthStatus = async () => {
    console.log('🔐 [AUTH] Checking auth status');
    // C4.1: a restore applies its result only to the session it started in, only if no newer restore began and never once a logout has
    // begun (beginLogout() precedes the session invalidation, so the session state alone cannot see it). Each side effect is preceded by
    // this check with no await in between.
    const started = apiClient.getSessionState();
    const seq = ++restoreSeq.current;
    const owns = () => apiClient.isSessionUnchanged(started) && restoreSeq.current === seq && logoutInFlight.current === null;
    try {
      let token: string | null;
      try {
        token = await storage.getItemAsync('auth_token');
      } catch (readError) {
        if (isCredentialStorageError(readError)) { await continueWithoutReadableCredentials(readError, owns); return; } // unreadable is NOT missing
        throw readError;
      }
      console.log('🔐 [AUTH] Token from storage:', token ? 'exists' : 'null');
      if (!token) {
        // C4.1: no stored sign-in: neither a stale authenticated user nor a bound session account may remain
        if (!owns()) return;
        setCredentialStorageUnavailable(false);
        setRestoreUnavailable(false);
        if (started.accountId) apiClient.invalidateSessionAccount();
        sessionOwner.current = null;
        setUser(null);
        return;
      }
      // C4.2-F1: the claim of the token read in THIS session (unchanged since the read began): a local comparison value only
      if (owns()) noteSessionOwner(tokenOwner(token), started.epoch);
      try {
        const userData = await authAPI.getCurrentUser();
        if (!owns()) return;
        setCredentialStorageUnavailable(false);
        setRestoreUnavailable(false);
        if (userData?.user?.id) { apiClient.setSessionAccount(userData.user.id); noteSessionOwner(userData.user.id, apiClient.getSessionState().epoch); }
        setUser(userData.user);
        startBackgroundSync();
        // C4.2 (D4/D6): this FRESH server answer may repair the cached profile, through the coordinator and only for the session it was
        // applied to (the binding above changed the session state, so the guard is re-captured here)
        if (userData?.user?.id) {
          const bound = apiClient.getSessionState();
          const current = () => apiClient.isSessionUnchanged(bound) && restoreSeq.current === seq && logoutInFlight.current === null;
          const repaired = await profiles.repair(userData.user, current);
          if (current()) setProfilePersistenceUnavailable(repaired !== 'ok' && repaired !== 'unchanged');
        }
      } catch (error: any) {
        const status = error?.status;
        const sessionRejected = status === 401; // 403 means a permission problem, not an expired session
        if (sessionRejected) {
          // The server rejected the current session's credentials: the only outcome that removes the saved sign-in
          console.warn('Failed to fetch user data:', error);
          if (!owns()) return;
          setSessionExpired(true); // cold start with a rejected token: explain why the sign-in screen appears
          // each removal is attempted on its own; a failure is reported, never claimed as done
          for (const key of ['auth_token', 'refresh_token']) {
            if (!owns()) return;
            await storage.deleteItemAsync(key).catch((e) => console.warn(`[AUTH] could not remove ${key}:`, e?.message || e));
          }
          if (!owns()) return;
          // C4.2: the rejected session's profile goes through the coordinator (never another owner's, never once superseded)
          const removed = await profiles.deleteForEndingSession({ endingOwner: tokenOwner(token), stillEnding: owns });
          if (removed === 'delete-failed') console.warn(`[AUTH] could not remove ${AUTH_USER_KEY}`);
          return;
        }
        // C4.1: every other failure is indeterminate (no answer, timeout, server error, 403, unknown credential state): the saved sign-in
        // is KEPT. A readable cached profile continues offline; otherwise the app is signed out in a retryable state.
        let cachedRaw: string | null = null;
        let profileUnreadable = false;
        try { cachedRaw = await storage.getItemAsync(AUTH_USER_KEY); } catch (readError) { profileUnreadable = isCredentialStorageError(readError); }
        // C4.2: only a stamped profile whose owner is the owner of the stored token is used (malformed, legacy or foreign counts as none)
        const cached = verifiedProfile(cachedRaw, token);
        if (!cached && (profileUnreadable || isCredentialStorageError(error))) {
          // C1-Safe: secure storage could not be read: never delete the saved sign-in because of that
          await continueWithoutReadableCredentials(error, owns);
          return;
        }
        if (!owns()) return;
        setCredentialStorageUnavailable(false);
        if (cached) {
          // Offline-first: no connectivity (or a server error) must not log a salesman out of a van full of
          // queued work. Keep the session; the server re-validates the token when sync next reaches it.
          console.warn('🔐 [AUTH] Could not reach the server; continuing offline with the cached profile');
          apiClient.setSessionAccount(cached.ownerUserId);
          noteSessionOwner(cached.ownerUserId, apiClient.getSessionState().epoch);
          setUser(cached.profile as unknown as User);
          setRestoreUnavailable(false);
        } else {
          console.warn('🔐 [AUTH] The saved sign-in could not be confirmed and no cached profile is available; it is kept for a retry');
          setRestoreUnavailable(true);
        }
      }
    } catch (error) {
      if (isCredentialStorageError(error)) { await continueWithoutReadableCredentials(error, owns); return; } // never delete because storage failed
      console.warn('Auth check failed; the saved sign-in is kept for a retry:', error);
      if (!owns()) return;
      setRestoreUnavailable(true);
    }
  };

  const retryRestore = async () => {
    await checkAuthStatus(); // C4.1: re-evaluates everything; a superseded retry changes nothing
  };

  // F-C42-3: sign-ins run one at a time, in the order they were requested. A later sign-in starts its whole session transition (server
  // sign-in, credentials, profile, activation, binding, published user, sync) only after the earlier one has completed or failed. The queue
  // promise never rejects and is released in `finally`, so a failed sign-in never blocks the next one; its error still reaches its own caller.
  // Logout is not queued: a sign-in never delays it, and a sign-in that a logout ends is void (sessionEndSeq) exactly as before.
  const inLoginQueue = async (signIn: () => Promise<void>) => {
    const earlier = loginQueue.current;
    let release!: () => void;
    loginQueue.current = new Promise<void>((resolve) => { release = resolve; });
    try {
      await earlier;
      await signIn();
    } finally {
      release();
    }
  };

  const login = async (email: string, password: string) => {
    const signOutsAtRequest = signOutRequests.current; // A1: read synchronously when the sign-in is requested, before it waits in the queue
    return inLoginQueue(() => signInTurn(email, password, signOutsAtRequest));
  };

  // A1: one sign-in's whole session transition; it runs only in its turn of the login queue (called from login only)
  const signInTurn = async (email: string, password: string, signOutsAtRequest: number) => {
    if (logoutInFlight.current) await logoutInFlight.current.catch(() => undefined); // never overlap with an unfinished logout
    // A1: the user asked to sign out after asking for this sign-in, so it ends here: nothing is sent, stored, activated, bound, published or
    // synced. Nothing is awaited between this check and endSeq0, so a sign-out requested later voids it through stillMine as before.
    if (signOutRequests.current !== signOutsAtRequest) throw Object.assign(new Error('Signed out while signing in. Sign in again if you meant to.'), { code: 'LOGIN_SUPERSEDED' });
    const endSeq0 = sessionEndSeq.current;
    const epochBefore = apiClient.getSessionState().epoch;
    const response = await authAPI.login(email, password);
    const afterLogin = apiClient.getSessionState();
    // C4.2-F1: server-confirmed owner of the session this sign-in created; not recorded if any other session change interleaved
    if (afterLogin.epoch === epochBefore + SIGN_IN_EPOCH_STEPS) noteSessionOwner(response.user?.id, afterLogin.epoch);
    trackEvent('auth_login_success');
    // C4.2: this sign-in stays the current one only while no logout was requested since it started, no logout is running and the session is
    // still the one its tokens created. Every side effect below is preceded by this check.
    const stillMine = () => sessionEndSeq.current === endSeq0 && logoutInFlight.current === null && apiClient.isSessionUnchanged(afterLogin);
    // C4.2 (D1/D2): a profile that cannot be saved and verified does not undo the sign-in; it is reported as degraded
    const persisted = stillMine() ? await profiles.write(response.user, stillMine, PROFILE_WAIT_LIMIT_MS) : 'stale';
    // M4.4.5B: a different account never inherits the previous account's cached financial figures
    if (stillMine()) await activateAccount(AsyncStorage, response.user.id).catch(() => undefined);
    if (!stillMine()) {
      // C4.2: a logout was requested while signing in. Let it finish; if it stood down because this sign-in's session was newer (its tokens
      // are still stored), complete the requested sign-out now, so the ended sign-in can never be restored later.
      if (logoutInFlight.current) await logoutInFlight.current.catch(() => undefined);
      if (apiClient.isSessionUnchanged(afterLogin)) await logout().catch(() => undefined);
      throw Object.assign(new Error('Signed out while signing in. Sign in again if you meant to.'), { code: 'LOGIN_SUPERSEDED' });
    }
    apiClient.setSessionAccount(response.user.id); // the account is now the bound identity of every request and sync run
    noteSessionOwner(response.user.id, apiClient.getSessionState().epoch);
    setSessionExpired(false);
    setRestoreUnavailable(false);
    setCredentialStorageUnavailable(false);
    setProfilePersistenceUnavailable(persisted !== 'ok');
    // spec gap #11: the server just accepted a password sign-in; this starts a new 72-hour offline window and clears the app lock
    try { require('../services/appLock').appLock.serverConfirmed(); } catch { /* lock unavailable: never blocks sign-in */ }
    setUser(response.user);
    startBackgroundSync();
  };

  const logout = async () => {
    sessionEndSeq.current += 1; // C4.2: synchronously, before anything else: a sign-in in progress is void from here on
    if (logoutInFlight.current) return logoutInFlight.current; // repeated logout requests share one wait
    setLoggingOut(true);
    const run = (async () => {
      try {
        // Wait-then-stop: let the running synchronisation finish (10 s), then stop it at the next item boundary and wait for the request in
        // flight to settle. Credentials are cleared only AFTER that; if the run cannot be stopped in time, nothing is cleared.
        const outcome = await syncEngine.stopForLogout();
        if (outcome === 'timeout') {
          throw new Error('Synchronisation is still finishing. You are still signed in; try signing out again in a moment.');
        }
        // C3.1: from here no new authenticated request, refresh or replay starts; a refresh already running may settle (at most 10 s)
        // C4.2-F1: the owner of exactly the session this logout takes over (nothing awaited before the API client opens its guard)
        const endingOwner = ownerOfSession(apiClient.getSessionState().epoch);
        const handle = await apiClient.beginLogout();
        // copied exactly from the API client: acceptance is not revocation, and only an explicit confirmation counts as revocation
        let serverLogoutAccepted = false;
        let serverRevoked = false;
        let apiCredentialsCleared = false;
        try {
          // best effort (D-C3-6): never refreshes, replays or raises session-expired; at most 5 s; a failure never stops the logout
          await deviceService.removePushTokenFromServer();
        } catch { /* best effort */ }
        try {
          const result: any = await authAPI.logout();
          serverLogoutAccepted = result?.serverLogoutAccepted === true;
          serverRevoked = result?.serverRevoked === true;
          apiCredentialsCleared = result?.credentialsCleared === true;
        } catch (error) {
          console.warn('Logout error:', error);
          serverLogoutAccepted = (error as any)?.logoutResult?.serverLogoutAccepted === true;
          serverRevoked = (error as any)?.logoutResult?.serverRevoked === true;
          apiCredentialsCleared = (error as any)?.logoutResult?.credentialsCleared === true;
        } finally {
          // C1-Safe: every removal is attempted on its own, and the local sign-out below always completes, even if a removal fails.
          // C3.1 (C-4): the destructive part runs in the credential lock and ONLY while this logout still owns cleanup (no newer session).
          const notCleared: string[] = [];
          const owned = await apiClient.runLogoutCleanup(handle, async () => {
            await storage.deleteItemAsync('auth_token').catch(() => { notCleared.push('auth_token'); });
            await storage.deleteItemAsync('refresh_token').catch(() => { notCleared.push('refresh_token'); });
            // C4.2: the profile goes through the coordinator, only while this logout still owns the cleanup
            const removed = await profiles.deleteForEndingSession({ endingOwner, stillEnding: () => apiClient.isLogoutOwner(handle) }, PROFILE_WAIT_LIMIT_MS);
            // C4.2-F1: only a proven removal, or a profile proven to be another account's, counts as cleared for this sign-out
            if (removed !== 'deleted' && removed !== 'kept-other-owner') notCleared.push(AUTH_USER_KEY);
            await deactivateAccount(AsyncStorage).catch(() => undefined); // M4.4.5B: sensitive statement cache is cleared at logout
          });
          // synchronous ownership re-check, nothing awaited before the binding and UI cleanup: a newer session is never signed out
          if (apiClient.isLogoutOwner(handle)) {
            apiClient.invalidateSessionAccount();
            sessionOwner.current = null;
            setUserContext(null);
            setUser(null);
            setRestoreUnavailable(false); // C4.2: a finished sign-out leaves no stale restore or storage state behind
            setCredentialStorageUnavailable(false);
            setProfilePersistenceUnavailable(false);
          }
          const credentialsCleared = owned ? notCleared.length === 0 : apiCredentialsCleared;
          const report: SignOutReport = { credentialsCleared, notCleared, serverLogoutAccepted, serverRevoked };
          setLastSignOut(report);
          trackEvent('auth_logout', { credentialsCleared: report.credentialsCleared, serverLogoutAccepted, serverRevoked });
          if (notCleared.length) {
            console.warn(`[AUTH] Signed out on this device, but these saved sign-in items could NOT be removed: ${notCleared.join(', ')}.`);
          }
        }
      } finally {
        syncEngine.endLogout();
        setLoggingOut(false);
        logoutInFlight.current = null;
      }
    })();
    logoutInFlight.current = run;
    return run;
  };

  const refreshUser = async () => {
    try {
      const userData = await authAPI.getCurrentUser();
      setUser(userData.user);
    } catch (error: any) {
      console.warn('Refresh user failed:', error);
      // Only a server-rejected 401 should end the session; preserve offline/transient sessions.
      if (error?.status === 401) {
        await logout();
      }
    }
  };

  // A1: the sign-out the user asks for (exposed as the context's logout). Counted synchronously, before the logout itself starts. Internal
  // sign-outs (a superseded sign-in completing a sign-out, refreshUser) call logout() directly and do not cancel queued sign-ins.
  const requestSignOut = () => { signOutRequests.current += 1; return logout(); };

  console.log('🔐 [AUTH] Rendering AuthContext.Provider, user:', user, 'loading:', loading);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout: requestSignOut, refreshUser, sessionExpired, loggingOut, credentialStorageUnavailable, restoreUnavailable, profilePersistenceUnavailable, retryRestore, lastSignOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
