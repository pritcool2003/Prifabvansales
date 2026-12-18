/**
 * Local and server customer identifiers are NOT interchangeable.
 *  - `id` of a WatermelonDB record is a random id that only exists on this device.
 *  - `serverId` is the identifier the API, the ledger/pricing/statement endpoints and server-side orders use.
 * Every request payload, URL and cross-record reference that leaves the device must use the server id.
 * A customer created offline has no server id until it has synced; transactions for it must wait.
 */
export type CustomerLike = { id?: string; serverId?: string | null; server_id?: string | null } | null | undefined;

export function getServerCustomerId(customer: CustomerLike): string | null {
  if (!customer) return null;
  const value = customer.serverId || customer.server_id || '';
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Throws a user-presentable error when the customer has not been synced yet. */
export function requireServerCustomerId(customer: CustomerLike): string {
  const id = getServerCustomerId(customer);
  if (!id) throw new Error('This customer has not been synchronised with the server yet. Sync first, then create the order.');
  return id;
}

/**
 * Server reference of a picker row, which may be either a local WatermelonDB record (has a `serverId` field, possibly
 * empty) or a plain API row (no such field; its `id` already is the server id). Returns null for a record that has
 * never synchronised: such a record must not be used in a server-bound payload.
 */
export function getServerRef(row: any): string | null {
  if (!row) return null;
  const sid = row.serverId ?? row.server_id;
  if (typeof sid === 'string') return sid.trim() || null;
  return typeof row.id === 'string' && row.id ? row.id : null;
}
