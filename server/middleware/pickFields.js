/**
 * Security review (2026-12-25): copy only named fields from a request body into a database write. Passing the raw body to
 * Prisma let a caller set any column (credit limit, balance, blocked flag) and even write related tables.
 */
function pickFields(body, allowed) {
  const out = {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) return out;
  for (const key of allowed) {
    if (!Object.prototype.hasOwnProperty.call(body, key) || body[key] === undefined) continue;
    const v = body[key];
    // Scalars only: an object would be read by Prisma as an operation ({ increment: 1 }) or a nested write.
    if (v !== null && typeof v === 'object') continue;
    out[key] = v;
  }
  return out;
}
module.exports = { pickFields };
