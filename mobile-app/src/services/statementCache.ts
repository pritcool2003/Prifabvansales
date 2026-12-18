/**
 * M4.4.5B access control: the offline customer-statement cache.
 *
 * Rules:
 *  - entries belong to ONE signed-in account (the key contains the account id and the customer id);
 *  - the cache is never served after HTTP 401, 403 or 404 (the server has just refused or hidden the data) and such an entry is removed;
 *  - it is served only after a network failure or a server (5xx) error, for the same account;
 *  - logout clears it; signing in as a different account clears it before that account is activated;
 *  - the legacy, account-less keys (customerStatement:v1:*) are always removed.
 * Pure TypeScript with an injected key-value store, so it is unit-tested on the server side by transpiling this file.
 */

export type KeyValueStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[] | string[]>;
};

export const STATEMENT_PREFIX = 'customerStatement:v2:';
const LEGACY_PREFIXES = ['customerStatement:v1:', 'customerLedger:v1:'];
const SENSITIVE_PREFIXES = [STATEMENT_PREFIX, 'customerLedger:v2:', ...LEGACY_PREFIXES];
const ACTIVE_ACCOUNT_KEY = 'financialCache:activeAccount';

export const statementKey = (accountId: string, customerId: string) => `${STATEMENT_PREFIX}${accountId}:${customerId}`;

/** Remove every cached statement or ledger entry, of every account, including the legacy account-less keys. */
export async function clearFinancialCache(kv: KeyValueStore): Promise<number> {
  const keys = Array.from(await kv.getAllKeys());
  let removed = 0;
  for (const key of keys) {
    if (SENSITIVE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      await kv.removeItem(key);
      removed += 1;
    }
  }
  return removed;
}

/** Sign-in: if this is not the account that used the cache last, the previous account's figures are removed first. */
export async function activateAccount(kv: KeyValueStore, accountId: string): Promise<void> {
  if (!accountId) throw new Error('activateAccount needs an account id');
  const previous = await kv.getItem(ACTIVE_ACCOUNT_KEY);
  if (previous !== accountId) await clearFinancialCache(kv);
  else for (const key of Array.from(await kv.getAllKeys())) if (LEGACY_PREFIXES.some((p) => key.startsWith(p))) await kv.removeItem(key);
  await kv.setItem(ACTIVE_ACCOUNT_KEY, accountId);
}

/** Logout: sensitive cache and the active-account marker are removed. */
export async function deactivateAccount(kv: KeyValueStore): Promise<void> {
  await clearFinancialCache(kv);
  await kv.removeItem(ACTIVE_ACCOUNT_KEY);
}

const MAY_FALL_BACK = (status: unknown) => status === undefined || status === null || (typeof status === 'number' && status >= 500);

export async function fetchStatementWithCache(args: {
  kv: KeyValueStore;
  accountId: string | null;
  customerId: string;
  fetcher: () => Promise<any>;
}): Promise<{ statement: any; cached: boolean; asOf: string | null }> {
  const { kv, accountId, customerId, fetcher } = args;
  const key = accountId ? statementKey(accountId, customerId) : null;
  try {
    const statement = await fetcher();
    if (key) await kv.setItem(key, JSON.stringify(statement)).catch(() => undefined);
    return { statement, cached: false, asOf: statement?.asOf || new Date().toISOString() };
  } catch (error: any) {
    const status = error?.status;
    if (key && (status === 401 || status === 403 || status === 404)) await kv.removeItem(key).catch(() => undefined); // refused or hidden by the server: forget it
    if (!key || !MAY_FALL_BACK(status)) throw error;
    const raw = await kv.getItem(key).catch(() => null);
    if (raw) {
      try {
        const statement = JSON.parse(raw);
        return { statement, cached: true, asOf: statement?.asOf || null };
      } catch (_parseError) {
        await kv.removeItem(key).catch(() => undefined);
      }
    }
    throw error;
  }
}
