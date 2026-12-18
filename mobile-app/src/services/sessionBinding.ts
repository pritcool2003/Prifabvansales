/**
 * M4.4.5B-S1: the in-memory session identity that makes a request ACCOUNT-BOUND.
 *
 * The signed-in account id lives here (set by sign-in or session restore). Every event that can change which token the API client
 * reads (login storing new tokens, logout or session expiry clearing them) calls invalidate() SYNCHRONOUSLY BEFORE it touches
 * storage, which advances an epoch. A bound request captures (account, epoch) before it reads the token and checks again
 * immediately before it is dispatched, with nothing awaited in between: if the account or the epoch moved, it is refused and
 * nothing is sent. So a request selected for account A can never leave with account B's token. No credential passes through
 * this module. Pure TypeScript, unit-tested on the server side by transpiling it.
 */

export const ACCOUNT_CHANGED = 'ACCOUNT_CHANGED';

export class AccountChangedError extends Error {
  code = ACCOUNT_CHANGED;
  constructor() {
    super('The signed-in account changed, so this request was not sent.');
    this.name = 'AccountChangedError';
  }
}

export type SessionState = { accountId: string | null; epoch: number };

export class SessionBinding {
  private account: string | null = null;
  private epochCounter = 0;

  state(): SessionState {
    return { accountId: this.account, epoch: this.epochCounter };
  }

  accountId(): string | null {
    return this.account;
  }

  /** The account is now known (sign-in, session restore). Setting the same account again (token refresh) is not a change. */
  setAccount(id: string): void {
    if (!id) throw new Error('setAccount needs an account id');
    if (this.account !== id) {
      this.account = id;
      this.epochCounter += 1;
    }
  }

  /** Call BEFORE tokens are stored or cleared: the previous identity can no longer be used by any bound request. */
  invalidate(): void {
    this.account = null;
    this.epochCounter += 1;
  }

  /** True when nothing changed since `captured` was taken (and, when given, the captured account is the bound one). */
  isUnchanged(captured: SessionState, bound?: string | null): boolean {
    if (this.epochCounter !== captured.epoch || this.account !== captured.accountId) return false;
    return bound === undefined || bound === null || captured.accountId === bound;
  }

  /** Capture the session for a bound request. Throws at once when the session is not the bound account. */
  capture(bound?: string | null): { assertUnchanged(): void } {
    if (!bound) return { assertUnchanged: () => undefined };
    const captured = this.state();
    if (captured.accountId !== bound) throw new AccountChangedError();
    return {
      assertUnchanged: () => {
        if (!this.isUnchanged(captured, bound)) throw new AccountChangedError();
      },
    };
  }
}

/**
 * Reference implementation of the dispatch sequence used by ApiClient.request for a bound request (tested here with controlled
 * promises): capture, read the token, run the request interceptors, check again, send, with no await between the last check and send.
 */
export async function dispatchBound<T>(args: {
  binding: SessionBinding;
  boundAccountId?: string | null;
  readToken: () => Promise<string | null>;
  beforeSend?: () => Promise<void>;
  send: (token: string | null) => Promise<T>;
}): Promise<T> {
  const guard = args.binding.capture(args.boundAccountId);
  const token = await args.readToken();
  if (args.beforeSend) await args.beforeSend();
  guard.assertUnchanged();
  return args.send(token);
}
