/**
 * Search (2026-12-25). One place for product, customer, order and invoice search, used by the list endpoints and the top bar.
 *   - Every typed word must match, in any order and any field: "juice oasis 1l" finds "Oasis Orange Juice 1L".
 *   - Best match first: exact code or barcode, then code prefix, then name prefix, then the rest by name.
 *   - Uses the trigram indexes of migration 20261225100000_fast_search. SEARCH_TEXT must equal the index expressions.
 */
const { Prisma } = require('@prisma/client');
const db = require('../database');

const SEARCH_TEXT = {
  products: Prisma.sql`(lower(t."name" || ' ' || coalesce(t."item_code", '') || ' ' || coalesce(t."sku", '') || ' ' || coalesce(t."barcode", '')))`,
  customers: Prisma.sql`(lower(t."name" || ' ' || coalesce(t."customer_code", '') || ' ' || coalesce(t."phone", '') || ' ' || coalesce(t."email", '')))`,
};
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const normalize = (q) => String(q || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 100);
const wordsOf = (q) => normalize(q).split(' ').filter(Boolean).slice(0, 6);
const allWords = (expr, words) => Prisma.join(words.map((w) => Prisma.sql`${expr} LIKE ${`%${likeEscape(w)}%`}`), ' AND ');

async function rankedIds(table, codeColumns, q, { conditions = [], skip = 0, take = 50 }) {
  const words = wordsOf(q); const full = normalize(q); const prefix = `${likeEscape(full)}%`;
  const from = Prisma.raw(`"${table}" t`);
  const where = Prisma.join([Prisma.sql`t."deleted_at" IS NULL`, allWords(SEARCH_TEXT[table], words), ...conditions], ' AND ');
  const col = (c) => Prisma.raw(`lower(t."${c}")`);
  const exact = Prisma.join(codeColumns.map((c) => Prisma.sql`${col(c)} = ${full}`), ' OR ');
  const starts = Prisma.join(codeColumns.map((c) => Prisma.sql`${col(c)} LIKE ${prefix}`), ' OR ');
  const rank = Prisma.sql`CASE WHEN ${exact} THEN 0 WHEN ${starts} THEN 1 WHEN lower(t."name") LIKE ${prefix} THEN 2 ELSE 3 END`;
  const [rows, count] = await Promise.all([
    db.prisma.$queryRaw`SELECT t."id" FROM ${from} WHERE ${where} ORDER BY ${rank}, t."name", t."id" LIMIT ${take} OFFSET ${skip}`,
    db.prisma.$queryRaw`SELECT count(*)::int AS n FROM ${from} WHERE ${where}`,
  ]);
  return { ids: rows.map((r) => r.id), total: count[0].n };
}
const inOrder = (ids, rows) => { const m = new Map(rows.map((r) => [r.id, r])); return ids.map((id) => m.get(id)).filter(Boolean); };

async function searchProducts(q, { status, categoryId, skip, take, include, select } = {}) {
  const conditions = [...(status ? [Prisma.sql`t."status" = ${status}`] : []), ...(categoryId ? [Prisma.sql`t."category_id" = ${categoryId}`] : [])];
  const { ids, total } = await rankedIds('products', ['barcode', 'item_code', 'sku'], q, { conditions, skip, take });
  const rows = ids.length ? await db.prisma.product.findMany({ where: { id: { in: ids } }, ...(select ? { select } : { include }) }) : [];
  return { rows: inOrder(ids, rows), total };
}

/** territoryId: undefined = no limit; a value (or null) = only that territory (salesman scope). */
async function searchCustomers(q, { scope = {}, skip, take, select } = {}) {
  const conditions = await scopeConditions(scope);
  const { ids, total } = await rankedIds('customers', ['customer_code', 'phone'], q, { conditions, skip, take });
  const rows = ids.length ? await db.prisma.customer.findMany({ where: { id: { in: ids } }, ...(select ? { select } : {}) }) : [];
  return { rows: inOrder(ids, rows), total };
}
/** The salesman scope is a Prisma filter; territory scopes are translated, anything else falls back to an id list. */
async function scopeConditions(scope) {
  const keys = Object.keys(scope || {});
  if (!keys.length) return [];
  if (keys.length === 1 && typeof scope.territoryId === 'string') return [Prisma.sql`t."territory_id" = ${scope.territoryId}`];
  const ids = (await db.prisma.customer.findMany({ where: { deletedAt: null, ...scope }, select: { id: true } })).map((r) => r.id);
  return [ids.length ? Prisma.sql`t."id" IN (${Prisma.join(ids)})` : Prisma.sql`false`];
}

/**
 * Condition for document lists: the number contains the text, or the customer matches every word.
 * Customers are resolved first (indexed) and capped, so a very common word does not build a huge list.
 */
async function documentMatch(q) {
  const words = wordsOf(q); const full = normalize(q);
  if (!words.length) return null;
  const customers = await db.prisma.$queryRaw`SELECT t."id" FROM "customers" t WHERE ${allWords(SEARCH_TEXT.customers, words)} LIMIT 2000`;
  return { number: full, customerIds: customers.map((r) => r.id) };
}
const orderWhere = (m) => ({ OR: [{ orderNumber: { contains: m.number, mode: 'insensitive' } }, ...(m.customerIds.length ? [{ customerId: { in: m.customerIds } }] : [])] });
/** Order numbers are resolved first, so the invoice query uses its indexes instead of joining every order. */
async function invoiceWhere(m) {
  const orders = await db.prisma.order.findMany({ where: { orderNumber: { contains: m.number, mode: 'insensitive' } }, select: { id: true }, take: 2000 });
  return { OR: [{ invoiceNo: { contains: m.number, mode: 'insensitive' } }, ...(orders.length ? [{ orderId: { in: orders.map((o) => o.id) } }] : []), ...(m.customerIds.length ? [{ order: { customerId: { in: m.customerIds } } }] : [])] };
}

module.exports = { searchProducts, searchCustomers, documentMatch, orderWhere, invoiceWhere, normalize, wordsOf };
