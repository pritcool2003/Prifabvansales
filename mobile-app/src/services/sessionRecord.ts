/**
 * M4.4.5B-S2.0a: the persisted session record (pure; NOT wired into the application yet).
 *
 * One secure-store value holds everything that must agree: the session id, the account the server paired with the credentials,
 * both tokens and the credential version. Writing it is a SINGLE-RECORD COMMIT (one value, verified by reading it back); it is not
 * a transaction and not crash-proof, so callers treat "write rejected" and "read-back failed" as distinct outcomes.
 *
 *  - minimal: no name or email (identity only; display data lives elsewhere);
 *  - size: the encoded record must stay at or under RECORD_BYTE_CAP (1,800 UTF-8 bytes), below the 2,048-byte SecureStore value limit,
 *    which expo-secure-store only warns about (an oversized value may be silently dropped);
 *  - tombstone: logout first overwrites the record with a tombstone, so a failed delete can never revive the session;
 *  - legacy keys (auth_token, refresh_token, auth_user) are only detected, never trusted for identity; the mirror builder produces the
 *    values written to them AFTER a committed record, for rollback compatibility. New code never reads them for identity.
 */

export const SESSION_RECORD_KEY = 'auth_session_v2'; // secure-store keys allow only alphanumerics, '.', '-' and '_'
export const LEGACY_KEYS = { accessToken: 'auth_token', refreshToken: 'refresh_token', profile: 'auth_user' } as const;
export const RECORD_BYTE_CAP = 1800;
export const SECURE_STORE_VALUE_LIMIT = 2048;

export type SessionRecord = {
  v: 2;
  sessionId: string;
  accountId: string;
  role: string;
  accessToken: string;
  refreshToken: string;
  credentialVersion: number;
  verifiedAt: string | null;
};

export type StoredSession =
  | { kind: 'none' }
  | { kind: 'record'; record: SessionRecord }
  | { kind: 'tombstone'; sessionId: string }
  | { kind: 'corrupt' };

export class SessionRecordError extends Error {
  code: string;
  constructor(code: 'SESSION_RECORD_INVALID' | 'SESSION_RECORD_TOO_LARGE', message: string) {
    super(message);
    this.name = 'SessionRecordError';
    this.code = code;
  }
}

/** Exact UTF-8 byte length (a lone surrogate counts as the 3-byte replacement character, as UTF-8 encoders emit). */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; i += 1; } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

function isRecordShape(r: any): r is SessionRecord {
  return !!r && r.v === 2 && nonEmpty(r.sessionId) && nonEmpty(r.accountId) && typeof r.role === 'string'
    && nonEmpty(r.accessToken) && nonEmpty(r.refreshToken)
    && Number.isInteger(r.credentialVersion) && r.credentialVersion >= 0
    && (r.verifiedAt === null || typeof r.verifiedAt === 'string');
}

/** Build a record in the fixed key order. Throws SESSION_RECORD_INVALID for any missing or malformed field. */
export function createRecord(fields: Omit<SessionRecord, 'v'>): SessionRecord {
  const record: SessionRecord = {
    v: 2,
    sessionId: fields.sessionId,
    accountId: fields.accountId,
    role: fields.role,
    accessToken: fields.accessToken,
    refreshToken: fields.refreshToken,
    credentialVersion: fields.credentialVersion,
    verifiedAt: fields.verifiedAt,
  };
  if (!isRecordShape(record)) throw new SessionRecordError('SESSION_RECORD_INVALID', 'The session record is incomplete or malformed.');
  return record;
}

/** Serialize; refuses (before anything is written) when the value would exceed RECORD_BYTE_CAP. */
export function encodeRecord(record: SessionRecord): string {
  if (!isRecordShape(record)) throw new SessionRecordError('SESSION_RECORD_INVALID', 'The session record is incomplete or malformed.');
  const raw = JSON.stringify(createRecord(record));
  const bytes = utf8ByteLength(raw);
  if (bytes > RECORD_BYTE_CAP) throw new SessionRecordError('SESSION_RECORD_TOO_LARGE', `The session record is ${bytes} bytes; the limit is ${RECORD_BYTE_CAP}.`);
  return raw;
}

export function encodeTombstone(sessionId: string, endedAt: string): string {
  return JSON.stringify({ v: 2, ended: true, sessionId, endedAt });
}

export function decodeStored(raw: string | null): StoredSession {
  if (raw === null || raw === undefined) return { kind: 'none' };
  let parsed: any;
  try { parsed = JSON.parse(raw); } catch { return { kind: 'corrupt' }; }
  if (parsed && parsed.v === 2 && parsed.ended === true && nonEmpty(parsed.sessionId)) return { kind: 'tombstone', sessionId: parsed.sessionId };
  if (isRecordShape(parsed)) return { kind: 'record', record: createRecord(parsed) };
  return { kind: 'corrupt' };
}

/** Legacy split keys are reported as present or absent only. A stored profile id never proves who owns the token. */
export function detectLegacy(values: { accessToken: string | null; refreshToken: string | null; profile: string | null }): { kind: 'absent' } | { kind: 'legacy-unverified' } {
  return values.accessToken || values.refreshToken || values.profile ? { kind: 'legacy-unverified' } : { kind: 'absent' };
}

/** The values written to the legacy keys AFTER a committed record, so an older app version resumes the CURRENT session. */
export function buildLegacyMirror(record: SessionRecord, display?: { name?: string; email?: string }): Array<{ key: string; value: string }> {
  return [
    { key: LEGACY_KEYS.accessToken, value: record.accessToken },
    { key: LEGACY_KEYS.refreshToken, value: record.refreshToken },
    { key: LEGACY_KEYS.profile, value: JSON.stringify({ id: record.accountId, role: record.role, name: display?.name ?? '', email: display?.email ?? '' }) },
  ];
}
