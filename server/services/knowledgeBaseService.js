/** Knowledge base (2026-12-25): role-filtered help articles with fast search in English and Arabic. */
const crypto = require('crypto');
const { Prisma } = require('@prisma/client');
const db = require('../database');

const ROLES = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'WAREHOUSE', 'SALESMAN', 'USER'];
const CATEGORIES = ['Getting started', 'On the road', 'Money', 'Stock', 'Office', 'Setup', 'Problems'];
const TEXT = Prisma.sql`(lower(t."title_en" || ' ' || coalesce(t."title_ar", '') || ' ' || t."keywords" || ' ' || t."body_en" || ' ' || coalesce(t."body_ar", '')))`;
const TITLE = Prisma.sql`lower(t."title_en" || ' ' || coalesce(t."title_ar", '') || ' ' || t."keywords")`;
// Words that say nothing about the topic: "how do I print an invoice" searches "print invoice".
const STOP = new Set('a an and are at be can cannot can\'t do does for from get how i in into is it my not of on or our the this to we what when where which who why with you your كيف ما هل في من على الى إلى أن هو هي هذا هذه لا'.split(' '));

class KbError extends Error { constructor(message, statusCode = 400, code = 'KB') { super(message); this.statusCode = statusCode; this.code = code; } }

let ready = null;
function ensureBuiltIns() {
  if (!ready) ready = loadBuiltIns().catch((e) => { ready = null; throw e; });
  return ready;
}
async function loadBuiltIns() {
  const articles = require('../content/knowledgeBase');
  const have = new Map((await db.prisma.kbArticle.findMany({ where: { slug: { in: articles.map((a) => a.slug) } }, select: { slug: true, contentHash: true, customised: true, builtIn: true } })).map((a) => [a.slug, a]));
  for (const a of articles) {
    const contentHash = crypto.createHash('sha256').update(JSON.stringify(a)).digest('hex');
    const cur = have.get(a.slug);
    if (cur && (cur.customised || !cur.builtIn || cur.contentHash === contentHash)) continue;
    const data = { category: a.category, titleEn: a.titleEn, titleAr: a.titleAr || null, bodyEn: a.bodyEn.trim(), bodyAr: a.bodyAr ? a.bodyAr.trim() : null, keywords: a.keywords || '', roles: a.roles || [], sort: a.sort || 100, builtIn: true, contentHash };
    await db.prisma.kbArticle.upsert({ where: { slug: a.slug }, create: { slug: a.slug, ...data }, update: data });
  }
}

const visible = (role) => (role === 'ADMIN' ? Prisma.sql`true` : Prisma.sql`(cardinality(t."roles") = 0 OR ${role} = ANY(t."roles"))`);
const visibleWhere = (role) => (role === 'ADMIN' ? {} : { OR: [{ roles: { isEmpty: true } }, { roles: { has: role } }] });
const SUMMARY = { id: true, slug: true, category: true, titleEn: true, titleAr: true, roles: true, published: true, builtIn: true, customised: true, helpful: true, notHelpful: true, updatedAt: true };
const like = (w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function list(role) {
  await ensureBuiltIns();
  const rows = await db.prisma.kbArticle.findMany({ where: { ...visibleWhere(role), ...(role === 'ADMIN' ? {} : { published: true }) }, select: SUMMARY, orderBy: [{ sort: 'asc' }, { titleEn: 'asc' }] });
  const rank = (c) => { const i = CATEGORIES.indexOf(c); return i < 0 ? 99 : i; };
  return rows.sort((a, b) => rank(a.category) - rank(b.category));
}

/** Every meaningful word must match; when nothing does, articles matching any word are returned instead (most words first). */
async function search(q, { role, take = 10 } = {}) {
  await ensureBuiltIns();
  const raw = String(q || '').toLowerCase().replace(/[?؟!.,"“”]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 12);
  const useful = raw.filter((w) => !STOP.has(w) && w.length > 1);
  const words = (useful.length ? useful : raw).slice(0, 6);
  if (!words.length) return [];
  // crude singular: "invoices" also finds "invoice"
  const forms = words.map((w) => (/^[a-z]{4,}s$/.test(w) && !w.endsWith('ss') ? w.slice(0, -1) : w));
  const hits = Prisma.join(forms.map((w) => Prisma.sql`(CASE WHEN ${TITLE} LIKE ${like(w)} THEN 5 WHEN ${TEXT} LIKE ${like(w)} THEN 1 ELSE 0 END)`), ' + ');
  const run = (glue) => db.prisma.$queryRaw`
    SELECT t."slug", t."category", t."title_en" AS "titleEn", t."title_ar" AS "titleAr", t."body_en" AS "bodyEn", t."body_ar" AS "bodyAr", (${hits})::int AS score
    FROM "kb_articles" t WHERE t."published" AND ${visible(role)} AND (${Prisma.join(forms.map((w) => Prisma.sql`${TEXT} LIKE ${like(w)}`), glue)})
    ORDER BY score DESC, t."sort", t."title_en" LIMIT ${take}`;
  let rows = await run(' AND ');
  if (!rows.length && forms.length > 1) rows = await run(' OR ');
  return rows.map(({ bodyEn, bodyAr, score, ...r }) => ({ ...r, snippet: snippet(bodyEn, forms), snippetAr: bodyAr ? snippet(bodyAr, forms) : null }));
}
function snippet(body, words) {
  const flat = String(body).replace(/^#+ /gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  const at = Math.max(0, Math.min(...words.map((w) => { const i = flat.toLowerCase().indexOf(w); return i < 0 ? Infinity : i; })));
  const from = Number.isFinite(at) ? Math.max(0, at - 50) : 0;
  return `${from > 0 ? '…' : ''}${flat.slice(from, from + 150).trim()}${flat.length > from + 150 ? '…' : ''}`;
}

async function get(slug, role) {
  await ensureBuiltIns();
  const a = await db.prisma.kbArticle.findFirst({ where: { slug: String(slug), ...visibleWhere(role), ...(role === 'ADMIN' ? {} : { published: true }) } });
  if (!a) throw new KbError('Article not found', 404, 'KB_NOT_FOUND');
  const { contentHash, updatedById, ...rest } = a;
  return rest;
}
/** Everything a role may read, for the phone's offline copy. */
async function bundle(role) {
  await ensureBuiltIns();
  const articles = await db.prisma.kbArticle.findMany({ where: { published: true, ...visibleWhere(role) }, select: { slug: true, category: true, titleEn: true, titleAr: true, bodyEn: true, bodyAr: true, keywords: true, sort: true, updatedAt: true }, orderBy: [{ sort: 'asc' }] });
  return { version: articles.reduce((m, a) => Math.max(m, a.updatedAt.getTime()), 0), articles };
}

function clean(body, creating) {
  const text = (k, max, required) => {
    if (body[k] === undefined) { if (creating && required) throw new KbError(`${k} is required`); return undefined; }
    if (body[k] !== null && typeof body[k] !== 'string') throw new KbError(`${k} must be text`);
    const v = (body[k] || '').trim();
    if (required && !v) throw new KbError(`${k} is required`);
    if (v.length > max) throw new KbError(`${k} is too long (at most ${max} characters)`);
    return v || (required ? v : null);
  };
  const data = { titleEn: text('titleEn', 200, true), titleAr: text('titleAr', 200), bodyEn: text('bodyEn', 30000, true), bodyAr: text('bodyAr', 30000), category: text('category', 60, true) };
  const kw = text('keywords', 500); if (kw !== undefined) data.keywords = kw || '';
  if (body.roles !== undefined) {
    if (!Array.isArray(body.roles) || body.roles.some((r) => !ROLES.includes(r))) throw new KbError('Unknown role');
    data.roles = [...new Set(body.roles)];
  }
  if (body.published !== undefined) { if (typeof body.published !== 'boolean') throw new KbError('published must be true or false'); data.published = body.published; }
  if (body.sort !== undefined) { const n = Number(body.sort); if (!Number.isInteger(n) || n < 0 || n > 10000) throw new KbError('sort must be 0 to 10000'); data.sort = n; }
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
}
async function create(body, userId) {
  await ensureBuiltIns();
  const data = clean(body || {}, true);
  const base = data.titleEn.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'article';
  const slug = (await db.prisma.kbArticle.findUnique({ where: { slug: base }, select: { id: true } })) ? `${base}-${crypto.randomBytes(3).toString('hex')}` : base;
  return db.prisma.kbArticle.create({ data: { ...data, slug, updatedById: userId } });
}
async function update(slug, body, userId) {
  await get(slug, 'ADMIN');
  return db.prisma.kbArticle.update({ where: { slug }, data: { ...clean(body || {}, false), customised: true, updatedById: userId } });
}
/** A built-in article is hidden rather than deleted (it would come back with the next start). */
async function remove(slug, userId) {
  const a = await get(slug, 'ADMIN');
  if (a.builtIn) { await db.prisma.kbArticle.update({ where: { slug }, data: { published: false, customised: true, updatedById: userId } }); return { slug, hidden: true }; }
  await db.prisma.kbArticle.delete({ where: { slug } });
  return { slug, deleted: true };
}
/** Puts a changed built-in article back to the text that ships with the app. */
async function restore(slug) {
  const a = await get(slug, 'ADMIN');
  if (!a.builtIn) throw new KbError('Only a built-in article can be restored');
  await db.prisma.kbArticle.update({ where: { slug }, data: { customised: false, contentHash: null, published: true } });
  ready = null; await ensureBuiltIns();
  return get(slug, 'ADMIN');
}
async function feedback(slug, helpful, role) {
  await get(slug, role);
  if (typeof helpful !== 'boolean') throw new KbError('helpful must be true or false');
  await db.prisma.kbArticle.update({ where: { slug }, data: helpful ? { helpful: { increment: 1 } } : { notHelpful: { increment: 1 } } });
  return { ok: true };
}
module.exports = { list, search, get, bundle, create, update, remove, restore, feedback, KbError, CATEGORIES, ROLES };
