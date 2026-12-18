/**
 * M4.4.5B-S2.0 C4.2: the cached profile (`auth_user`) — record format, ownership consistency and ONE serialized writer.
 *
 * Record (flat, format 2): { profileFormat: 2, ownerUserId, id, ...server profile fields }, valid only when profileFormat === 2,
 * ownerUserId is a non-empty string and id === ownerUserId. A record without the stamp is LEGACY (unknown owner) and is never adopted;
 * the owner is never inferred from the current token.
 *
 * Ownership: the `userId` claim of the stored access token is decoded locally and compared with the record's owner. This is a LOCAL
 * CONSISTENCY CHECK ONLY: no signature, expiry or issuer is checked and the decoded claim is never used as an identity. Only a fresh
 * authenticated server answer establishes who the user is.
 *
 * Writer: every live write and deletion of `auth_user` goes through one coordinator whose operations run strictly one after another
 * (an in-process queue). A write is reported 'ok' only after the token owner was checked before writing, the caller's session guard
 * held immediately before the write (nothing awaited in between), the stored record was read back identical, and the token owner and the
 * session guard were checked again afterwards. Storage calls cannot be cancelled; a caller may stop waiting after `limitMs` ('timeout'),
 * the queued operation still runs later under the same checks. No retries.
 *
 * Pure TypeScript with injected storage and timers (no imports), unit-tested on the server side by transpiling this file.
 */

export const PROFILE_KEY = 'auth_user';
export const ACCESS_TOKEN_KEY = 'auth_token';
export const PROFILE_FORMAT = 2;
const RESERVED = ['profileFormat', 'ownerUserId'];

export type ProfileStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export type ProfileTimers = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function base64UrlBytes(input: string): number[] | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input) || input.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of input) {
    buffer = (buffer << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return bytes;
}

/** Strict UTF-8 decoding; null on any invalid sequence. */
function utf8(bytes: number[]): string | null {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i];
    let cp: number;
    let extra: number;
    if (b < 0x80) { cp = b; extra = 0; }
    else if (b >= 0xc2 && b <= 0xdf) { cp = b & 0x1f; extra = 1; }
    else if (b >= 0xe0 && b <= 0xef) { cp = b & 0x0f; extra = 2; }
    else if (b >= 0xf0 && b <= 0xf4) { cp = b & 0x07; extra = 3; }
    else return null;
    for (let k = 1; k <= extra; k += 1) {
      const c = bytes[i + k];
      if (c === undefined || (c & 0xc0) !== 0x80) return null;
      cp = (cp << 6) | (c & 0x3f);
    }
    if ((extra === 2 && (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff))) || (extra === 3 && (cp < 0x10000 || cp > 0x10ffff))) return null;
    out += String.fromCodePoint(cp);
    i += extra + 1;
  }
  return out;
}

/**
 * The `userId` claim of a JWT-shaped token, decoded locally WITHOUT verification (ownership consistency only). Null for anything that is
 * not exactly three non-empty dot-separated parts with a base64url JSON-object payload carrying a non-empty string `userId`. Never throws.
 */
export function tokenOwner(token: string | null | undefined): string | null {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) return null;
  const bytes = base64UrlBytes(parts[1]);
  if (!bytes) return null;
  const json = utf8(bytes);
  if (json === null) return null;
  let payload: any;
  try { payload = JSON.parse(json); } catch { return null; }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const id = payload.userId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

export type ParsedProfile =
  | { kind: 'none' }
  | { kind: 'malformed' }
  | { kind: 'legacy' }
  | { kind: 'invalid-stamp' }
  | { kind: 'stamped'; ownerUserId: string; profile: Record<string, unknown> };

export function parseProfileRecord(raw: string | null | undefined): ParsedProfile {
  if (raw === null || raw === undefined) return { kind: 'none' };
  let value: any;
  try { value = JSON.parse(raw); } catch { return { kind: 'malformed' }; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { kind: 'malformed' };
  if (!('profileFormat' in value) && !('ownerUserId' in value)) return { kind: 'legacy' };
  if (value.profileFormat !== PROFILE_FORMAT || typeof value.ownerUserId !== 'string' || !value.ownerUserId || value.id !== value.ownerUserId) {
    return { kind: 'invalid-stamp' };
  }
  const profile: Record<string, unknown> = {};
  for (const key of Object.keys(value)) if (!RESERVED.includes(key)) profile[key] = value[key];
  return { kind: 'stamped', ownerUserId: value.ownerUserId, profile };
}

/** The stamped record for a profile returned by the server (reserved fields removed first); null if the profile has no usable id. */
export function stampProfile(profile: unknown): { raw: string; ownerUserId: string } | null {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return null;
  const source = profile as Record<string, unknown>;
  const id = source.id;
  if (typeof id !== 'string' || !id) return null;
  const record: Record<string, unknown> = { profileFormat: PROFILE_FORMAT, ownerUserId: id };
  for (const key of Object.keys(source)) if (!RESERVED.includes(key)) record[key] = source[key];
  return { raw: JSON.stringify(record), ownerUserId: id };
}

/** A cached profile that may be used for this session: stamped, and its owner is the owner of the given stored access token. */
export function verifiedProfile(raw: string | null | undefined, accessToken: string | null | undefined): { ownerUserId: string; profile: Record<string, unknown> } | null {
  const parsed = parseProfileRecord(raw);
  if (parsed.kind !== 'stamped') return null;
  const owner = tokenOwner(accessToken);
  if (!owner || owner !== parsed.ownerUserId) return null;
  return { ownerUserId: parsed.ownerUserId, profile: parsed.profile };
}

export type ProfileWriteResult =
  | 'ok' | 'unchanged' | 'invalid-profile' | 'token-unreadable' | 'no-token' | 'token-malformed' | 'owner-mismatch' | 'stale'
  | 'write-failed' | 'verify-failed' | 'verify-unreadable' | 'owner-changed-after-write' | 'stale-after-write' | 'timeout';

export type ProfileDeleteResult = 'deleted' | 'delete-failed' | 'stale' | 'kept-other-owner' | 'kept-owner-unknown' | 'timeout';

export type ProfileCoordinator = {
  /** W1–W9: write the server profile for the session guarded by `isCurrent`. */
  write(profile: unknown, isCurrent: () => boolean, limitMs?: number): Promise<ProfileWriteResult>;
  /** Restore repair: as `write`, but an identical verified record is left alone ('unchanged'). */
  repair(profile: unknown, isCurrent: () => boolean, limitMs?: number): Promise<ProfileWriteResult>;
  /** D1–D4: remove the ending session's profile; never a stamped record of another or (owner unknown) of any owner, never once `stillEnding` fails. */
  deleteForEndingSession(args: { endingOwner: string | null; stillEnding: () => boolean }, limitMs?: number): Promise<ProfileDeleteResult>;
};

export function createProfileCoordinator(storage: ProfileStorage, timers?: ProfileTimers): ProfileCoordinator {
  let tail: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.then(() => undefined, () => undefined);
    return run;
  };
  const bounded = <T>(run: Promise<T>, limitMs: number | undefined, onTimeout: T): Promise<T> => {
    if (!limitMs || !timers) return run;
    return new Promise<T>((resolve) => {
      let settled = false;
      const handle = timers.setTimeout(() => { if (!settled) { settled = true; resolve(onTimeout); } }, limitMs);
      run.then((result) => { if (!settled) { settled = true; timers.clearTimeout(handle); resolve(result); } });
    });
  };

  const writeTask = async (profile: unknown, isCurrent: () => boolean, skipIfIdentical: boolean): Promise<ProfileWriteResult> => {
    const stamped = stampProfile(profile); // W2: the owner comes only from the fresh server profile
    if (!stamped) return 'invalid-profile';
    let token: string | null; // W3: the stored token must belong to that owner (local consistency check)
    try { token = await storage.getItemAsync(ACCESS_TOKEN_KEY); } catch { return 'token-unreadable'; }
    if (!token) return 'no-token';
    const owner = tokenOwner(token);
    if (!owner) return 'token-malformed';
    if (owner !== stamped.ownerUserId) return 'owner-mismatch';
    if (skipIfIdentical) {
      let current: string | null | undefined;
      try { current = await storage.getItemAsync(PROFILE_KEY); } catch { current = undefined; }
      if (current === stamped.raw) return isCurrent() ? 'unchanged' : 'stale';
    }
    if (!isCurrent()) return 'stale'; // W4, and W5 is issued with nothing awaited in between
    try { await storage.setItemAsync(PROFILE_KEY, stamped.raw); } catch { return 'write-failed'; }
    let back: string | null; // W6
    try { back = await storage.getItemAsync(PROFILE_KEY); } catch { return 'verify-unreadable'; }
    if (back !== stamped.raw) return 'verify-failed';
    let after: string | null; // W7
    try { after = await storage.getItemAsync(ACCESS_TOKEN_KEY); } catch { return 'owner-changed-after-write'; }
    if (tokenOwner(after) !== stamped.ownerUserId) return 'owner-changed-after-write';
    if (!isCurrent()) return 'stale-after-write'; // W8
    return 'ok'; // W9
  };

  const deleteTask = async (endingOwner: string | null, stillEnding: () => boolean): Promise<ProfileDeleteResult> => {
    let parsed: ParsedProfile | null = null; // D2; null: the record could not be read
    try { parsed = parseProfileRecord(await storage.getItemAsync(PROFILE_KEY)); } catch { parsed = null; }
    // C4.2-F1: an unknown ending owner never removes a profile that is (or, unreadable, may be) stamped for somebody
    if (!endingOwner && (parsed === null || parsed.kind === 'stamped')) return 'kept-owner-unknown';
    if (parsed !== null && parsed.kind === 'stamped' && parsed.ownerUserId !== endingOwner) return 'kept-other-owner';
    if (!stillEnding()) return 'stale'; // D3, and D4 is issued with nothing awaited in between
    try { await storage.deleteItemAsync(PROFILE_KEY); return 'deleted'; } catch { return 'delete-failed'; }
  };

  return {
    write: (profile, isCurrent, limitMs) => bounded(enqueue(() => writeTask(profile, isCurrent, false)), limitMs, 'timeout' as ProfileWriteResult),
    repair: (profile, isCurrent, limitMs) => bounded(enqueue(() => writeTask(profile, isCurrent, true)), limitMs, 'timeout' as ProfileWriteResult),
    deleteForEndingSession: ({ endingOwner, stillEnding }, limitMs) =>
      bounded(enqueue(() => deleteTask(endingOwner, stillEnding)), limitMs, 'timeout' as ProfileDeleteResult),
  };
}
