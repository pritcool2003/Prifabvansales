/**
 * M4.4.5B-S1: queue a piece of work together with its local business record without ever leaving an orphan.
 *
 * Two persistence systems are involved and they are NOT one atomic transaction:
 *   AsyncStorage      -> the ownership stamp (written first, outside the database);
 *   WatermelonDB      -> the business record(s) and the queue row (committed together in ONE database.batch).
 * Sequence and failure handling:
 *   1. the signed-in account must be known, otherwise nothing at all happens (no record is even prepared);
 *   2. if the request id already has a queue row the call is a no-op (no duplicate operation);
 *   3. the stamp is written (idempotent for the same account); a crash after this point leaves an unused stamp that owns nothing,
 *      because ownership only matters for existing queue rows;
 *   4. commit() builds the records and the queue row and commits them in a single batch, re-checking the account inside the writer;
 *      if the batch fails nothing is created.
 * Pure TypeScript with injected ports, unit-tested by transpiling it.
 */

export class NoAccountError extends Error {
  code = 'NO_ACCOUNT';
  constructor() {
    super('Sign in again before saving new work: the account is unknown, so it could not be tied to you. Nothing was saved.');
    this.name = 'NoAccountError';
  }
}

export type AtomicQueuePorts = {
  sessionAccountId: () => Promise<string | null>;
  newRequestId: (tableName: string) => string;
  stamp: (requestId: string, accountId: string) => Promise<void>;
  findExisting: (requestId: string) => Promise<{ recordId: string } | null>;
  /** Builds the business records and the queue row and commits them in one batch; resolves with the local record id. */
  commit: (requestId: string, accountId: string, build: () => Promise<{ recordId: string; models: any[] }>) => Promise<string>;
};

export async function queueRecordAtomically(
  ports: AtomicQueuePorts,
  args: {
    tableName: string;
    action: 'create' | 'update' | 'delete';
    payload: any;
    clientRequestId?: string;
    build: () => Promise<{ recordId: string; models: any[] }>;
  }
): Promise<{ requestId: string; recordId: string; created: boolean }> {
  const accountId = await ports.sessionAccountId();
  if (!accountId) throw new NoAccountError();
  const requestId = args.clientRequestId || args.payload?.clientRequestId || ports.newRequestId(args.tableName);
  const existing = await ports.findExisting(requestId);
  if (existing) return { requestId, recordId: existing.recordId, created: false };
  await ports.stamp(requestId, accountId);
  const recordId = await ports.commit(requestId, accountId, args.build);
  return { requestId, recordId, created: true };
}
