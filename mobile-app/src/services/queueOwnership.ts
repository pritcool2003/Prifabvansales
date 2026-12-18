/**
 * M4.4.5B access control: who created each queued operation.
 *
 * The sync queue table has no owner column and adding one needs a local schema change and migration, which is out of scope.
 * Containment instead: when work is queued, the signed-in account id is recorded under the operation's request id in a small
 * side store (stampOwner, written BEFORE the queue row is created). A sync run sends only operations stamped with the account
 * that is signed in now. Operations stamped for another account, or not stamped at all (queued before this change), are NOT sent,
 * NOT changed and NOT deleted: they stay on the device and are reported as held back. Unknown ownership fails closed.
 * Pure TypeScript with an injected key-value store, unit-tested on the server side by transpiling this file.
 */

export type OwnerStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

const OWNER_PREFIX = 'queueOwner:v1:';
export const ownerKey = (requestKey: string) => `${OWNER_PREFIX}${requestKey}`;

export async function stampOwner(kv: OwnerStore, requestKey: string, accountId: string): Promise<void> {
  if (!requestKey || !accountId) throw new Error('stampOwner needs a request key and an account id');
  const existing = await kv.getItem(ownerKey(requestKey));
  if (existing && existing !== accountId) throw new Error('This request id already belongs to another account.');
  await kv.setItem(ownerKey(requestKey), accountId);
}

export type Ownership = { mine: Set<string>; others: Set<string>; unknown: Set<string> };

/** Split request keys into the signed-in account's own, another account's, and unknown (never stamped). */
export async function resolveOwnership(kv: OwnerStore, accountId: string | null, requestKeys: string[]): Promise<Ownership> {
  const result: Ownership = { mine: new Set(), others: new Set(), unknown: new Set() };
  for (const key of requestKeys) {
    const owner = await kv.getItem(ownerKey(key)).catch(() => null);
    if (!owner) result.unknown.add(key);
    else if (accountId && owner === accountId) result.mine.add(key);
    else result.others.add(key);
  }
  return result;
}

/** The stamp of one request id (null when never stamped, i.e. created before ownership stamping). */
export async function ownerOf(kv: OwnerStore, requestKey: string): Promise<string | null> {
  return (await kv.getItem(ownerKey(requestKey)).catch(() => null)) || null;
}

export type SubmissionVerdict = { ok: true } | { ok: false; reason: 'ACCOUNT_CHANGED' | 'OWNED_BY_OTHER_ACCOUNT' | 'OWNER_UNKNOWN' };

/**
 * M4.4.5B-S1: the check made immediately before EVERY submission. `runAccountId` is the account the run started with,
 * `sessionAccountId` the account signed in right now, `owner` the item's stamp. Anything but a full match is refused.
 */
export function evaluateSubmission(args: { runAccountId: string; sessionAccountId: string | null; owner: string | null }): SubmissionVerdict {
  if (!args.sessionAccountId || args.sessionAccountId !== args.runAccountId) return { ok: false, reason: 'ACCOUNT_CHANGED' };
  if (!args.owner) return { ok: false, reason: 'OWNER_UNKNOWN' };
  if (args.owner !== args.runAccountId) return { ok: false, reason: 'OWNED_BY_OTHER_ACCOUNT' };
  return { ok: true };
}

export type QueueDisplayState = 'queued' | 'in_progress' | 'failed' | 'conflict' | 'server_confirmed' | 'held_other_account' | 'held_unknown_owner';

/** What the user is told about a queue row. Other accounts' and unstamped rows are only ever "held"; no detail is derived for them. */
export function queueDisplayState(status: string, owner: 'mine' | 'other' | 'unknown'): QueueDisplayState {
  if (owner === 'other') return 'held_other_account';
  if (owner === 'unknown') return 'held_unknown_owner';
  if (status === 'syncing') return 'in_progress';
  if (status === 'failed') return 'failed';
  if (status === 'conflict') return 'conflict';
  if (status === 'synced') return 'server_confirmed';
  return 'queued';
}
