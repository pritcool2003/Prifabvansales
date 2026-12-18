/**
 * M4.4.5B-S2.0a: restore, login and logout orchestration over the credential manager (pure; NOT wired into the application yet).
 *
 *  - restore: a result that arrives after any session change has NO effect (no adoption, no refresh, no write, no delete);
 *  - identity verification ("who owns this access token") is used only when `identityProofAvailable` is true. It stays false until
 *    cookie isolation is verified on the device or the server ignores cookies for native clients: until then a restored session is
 *    only "restored-unverified", never "verified";
 *  - login: the session change is announced before the request; an older login whose answer arrives after a newer change is discarded;
 *  - logout: delegated to the manager (immediate invalidation, tombstone, ordered clearing).
 * The transports are injected; this module performs no network or storage access of its own.
 */
import { CredentialManager, Ticket } from './credentialManager';

export type IdentityAnswer = { kind: 'user'; id: string } | { kind: 'unauthorized' } | { kind: 'unavailable' };

export type RestoreOutcome =
  | { kind: 'verified'; accountId: string | null } // a stored record always carries an account; null only exists for live pre-account tickets (S2.0b)
  | { kind: 'restored-unverified'; accountId: string | null }
  | { kind: 'signed-out'; reason: 'none' | 'tombstone' | 'corrupt' | 'refused' | 'rejected' }
  | { kind: 'legacy-unverified' }
  | { kind: 'credential-unknown' }
  | { kind: 'mismatch' }
  | { kind: 'stale' };

const isAccountChanged = (error: any) => error?.code === 'ACCOUNT_CHANGED' || error?.details?.code === 'ACCOUNT_CHANGED';

export async function restoreSession(deps: {
  manager: CredentialManager;
  verifyIdentity?: (accessToken: string) => Promise<IdentityAnswer>;
  identityProofAvailable: boolean;
}): Promise<RestoreOutcome> {
  const { manager } = deps;
  const loaded = await manager.load();
  if (loaded.kind === 'stale') return { kind: 'stale' };
  if (loaded.kind === 'credential-unknown') return { kind: 'credential-unknown' };
  if (loaded.kind === 'legacy-unverified') return { kind: 'legacy-unverified' };
  if (loaded.kind !== 'restored') return { kind: 'signed-out', reason: loaded.kind };

  let ticket: Ticket = loaded.ticket;
  if (!deps.identityProofAvailable || !deps.verifyIdentity) return { kind: 'restored-unverified', accountId: ticket.accountId };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let answer: IdentityAnswer;
    try { answer = await deps.verifyIdentity(ticket.accessToken); } catch { answer = { kind: 'unavailable' }; }
    if (!manager.isCurrent(ticket)) return { kind: 'stale' }; // a session change happened meanwhile: this answer has no effect
    if (answer.kind === 'unavailable') return { kind: 'restored-unverified', accountId: ticket.accountId };
    if (answer.kind === 'user') {
      try {
        const verdict = await manager.markVerified(ticket, answer.id);
        return verdict === 'verified' ? { kind: 'verified', accountId: ticket.accountId } : { kind: 'mismatch' };
      } catch (error) {
        if (isAccountChanged(error)) return { kind: 'stale' };
        throw error;
      }
    }
    if (attempt === 1) {
      await manager.endSession(); // rejected again with freshly refreshed credentials
      return { kind: 'signed-out', reason: 'rejected' };
    }
    let refreshed;
    try { refreshed = await manager.refresh(ticket); } catch (error) {
      if (isAccountChanged(error)) return { kind: 'stale' };
      throw error;
    }
    if (refreshed.kind === 'refused') return { kind: 'signed-out', reason: 'refused' };
    if (refreshed.kind === 'unavailable') return { kind: 'restored-unverified', accountId: ticket.accountId };
    if (refreshed.kind === 'credential-unknown') return { kind: 'credential-unknown' };
    ticket = refreshed.ticket;
  }
  return { kind: 'restored-unverified', accountId: ticket.accountId };
}

export type LoginAnswer = { user: { id: string; role?: string; name?: string; email?: string }; token: string; refreshToken: string };

export async function loginSession(deps: {
  manager: CredentialManager;
  transport: () => Promise<LoginAnswer>;
  newSessionId: () => string;
}): Promise<{ kind: 'signed-in'; ticket: Ticket } | { kind: 'stale' }> {
  const { manager } = deps;
  const generation = manager.beginSessionChange(); // the previous session ends before the request is sent
  const answer = await deps.transport();
  if (!manager.isGenerationCurrent(generation)) return { kind: 'stale' };
  try {
    const ticket = await manager.commitLogin(generation, {
      sessionId: deps.newSessionId(),
      accountId: answer.user.id,
      role: answer.user.role || '',
      accessToken: answer.token,
      refreshToken: answer.refreshToken,
    }, { name: answer.user.name, email: answer.user.email });
    return { kind: 'signed-in', ticket };
  } catch (error) {
    if (isAccountChanged(error)) return { kind: 'stale' };
    throw error;
  }
}

export function logoutSession(deps: { manager: CredentialManager }) {
  return deps.manager.endSession();
}
