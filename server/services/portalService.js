/**
 * B2B self-service portal (competitor coverage, 2026-12-24): WINIT "B2B Self Service": online ordering portal, product
 * catalog with account-specific pricing, promotions, custom home page and banners, order templates, recurring orders.
 *
 * Security model
 *  - Portal accounts (portal_users) are not staff users. Their tokens are signed with a key derived from JWT_SECRET for the
 *    portal only, so a portal token fails staff authentication everywhere, and a staff token fails portal authentication.
 *  - Every portal query is scoped to the account's customer; ids from the request never widen that.
 *  - Prices are always computed on the server (customer special price, else list price). The portal never sends prices.
 *  - Orders are created PENDING (type PORTAL) for the office to confirm, through the normal order service (credit limit,
 *    price rules, numbering and totals all apply). Retries with the same clientRequestId return the same order.
 *  - Login: bcrypt, lockout after 5 failed attempts for 15 minutes, first login forces a password change.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('../database');
const auditService = require('./auditService');
const pricing = require('./pricingService');

class PortalError extends Error {
  constructor(message, statusCode = 400, code = 'PORTAL_ERROR', details) { super(message); this.statusCode = statusCode; this.code = code; this.details = details; }
}

const TOKEN_TTL = '8h';
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60 * 1000;
const UAE_OFFSET_MS = 4 * 3600 * 1000;
const FREQUENCIES = { WEEKLY: 7, BIWEEKLY: 14, MONTHLY: null };
let DUMMY_HASH = null;
const dummyHash = () => (DUMMY_HASH ||= bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10));

function portalSecret() {
  if (!process.env.JWT_SECRET) throw new PortalError('Portal is not configured', 503, 'PORTAL_NOT_CONFIGURED');
  return crypto.createHmac('sha256', process.env.JWT_SECRET).update('vansales-b2b-portal-token-v1').digest('hex');
}
const uaeDate = (d = new Date()) => new Date(new Date(d).getTime() + UAE_OFFSET_MS).toISOString().slice(0, 10);

function validatePassword(pw) {
  const p = String(pw || '');
  if (p.length < 10 || !/[A-Za-z]/.test(p) || !/\d/.test(p)) throw new PortalError('The password needs at least 10 characters with letters and digits', 400, 'WEAK_PASSWORD');
  return p;
}

/* ---------------------------------------------------------------- auth */

async function login(emailRaw, password) {
  const email = String(emailRaw || '').trim().toLowerCase();
  const generic = new PortalError('Email or password is incorrect', 401, 'PORTAL_LOGIN_FAILED');
  const account = await db.prisma.portalUser.findUnique({ where: { email }, include: { customer: { select: { id: true, deletedAt: true, isBlocked: true, status: true } } } });
  if (!account) { await bcrypt.compare(String(password || ''), dummyHash()); throw generic; } // same work as a real check: no account enumeration by timing
  if (account.lockedUntil && account.lockedUntil > new Date()) throw new PortalError('Too many failed attempts; try again later', 423, 'PORTAL_LOCKED');
  const ok = await bcrypt.compare(String(password || ''), account.passwordHash);
  if (!ok) {
    const failed = account.failedAttempts + 1;
    await db.prisma.portalUser.update({ where: { id: account.id }, data: { failedAttempts: failed >= MAX_FAILED ? 0 : failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MS) : null } });
    throw generic;
  }
  if (!account.isActive || !account.customer || account.customer.deletedAt) throw new PortalError('This portal account is disabled', 403, 'PORTAL_DISABLED');
  await db.prisma.portalUser.update({ where: { id: account.id }, data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } });
  const token = jwt.sign({ typ: 'portal', pid: account.id, cid: account.customerId }, portalSecret(), { expiresIn: TOKEN_TTL, audience: 'vansales-portal' });
  return { token, mustChangePassword: account.mustChangePassword, name: account.name };
}

/** Express middleware: Authorization: Bearer <portal token> or the httpOnly portal_token cookie (cookie writes pass the server-wide double-submit CSRF check). */
function authenticatePortal({ allowPasswordChangePending = false } = {}) {
  return async (req, res, next) => {
    const header = req.headers.authorization;
    const bearer = header && header.startsWith('Bearer ') ? header.slice(7) : null;
    const token = bearer || req.cookies?.portal_token;
    if (!token) return res.status(401).json({ error: 'Sign in to the portal', code: 'PORTAL_AUTH_REQUIRED' });
    let claims;
    try { claims = jwt.verify(token, portalSecret(), { audience: 'vansales-portal', algorithms: ['HS256'] }); } catch { return res.status(401).json({ error: 'Portal session expired; sign in again', code: 'PORTAL_AUTH_INVALID' }); }
    if (claims.typ !== 'portal') return res.status(401).json({ error: 'Portal session expired; sign in again', code: 'PORTAL_AUTH_INVALID' });
    const account = await db.prisma.portalUser.findUnique({ where: { id: claims.pid }, include: { customer: { select: { id: true, name: true, deletedAt: true } } } }).catch(() => null);
    if (!account || !account.isActive || account.customerId !== claims.cid || !account.customer || account.customer.deletedAt) {
      return res.status(401).json({ error: 'This portal account is no longer active', code: 'PORTAL_AUTH_REVOKED' });
    }
    if (account.mustChangePassword && !allowPasswordChangePending) return res.status(403).json({ error: 'Change your password first', code: 'PORTAL_PASSWORD_CHANGE_REQUIRED' });
    req.portal = { userId: account.id, customerId: account.customerId, name: account.name, email: account.email, customerName: account.customer.name, mustChangePassword: account.mustChangePassword };
    return next();
  };
}

async function changePassword(portal, { currentPassword, newPassword }) {
  const account = await db.prisma.portalUser.findUnique({ where: { id: portal.userId } });
  if (!account || !(await bcrypt.compare(String(currentPassword || ''), account.passwordHash))) throw new PortalError('The current password is incorrect', 400, 'WRONG_PASSWORD');
  const next = validatePassword(newPassword);
  if (await bcrypt.compare(next, account.passwordHash)) throw new PortalError('Choose a password different from the current one', 400, 'SAME_PASSWORD');
  await db.prisma.portalUser.update({ where: { id: account.id }, data: { passwordHash: await bcrypt.hash(next, 10), mustChangePassword: false } });
  return { changed: true };
}

/* ------------------------------------------------------------- catalog */

async function priceList(customerId, productIds, now = new Date()) {
  const products = await db.prisma.product.findMany({ where: { id: { in: productIds }, deletedAt: null, status: 'active' }, select: { id: true, name: true, itemCode: true, price: true, vatClass: true, categoryId: true } });
  const rules = await pricing.loadRules(db.prisma, customerId, products.map((p) => p.id), now);
  return new Map(products.map((p) => [p.id, { ...p, unitPrice: pricing.expectedPrice(rules.get(p.id) || [], Number(p.price), now), listPrice: Number(p.price) }]));
}

async function catalog(portal, { search, categoryId, limit = 200 } = {}) {
  const where = { deletedAt: null, status: 'active', ...(categoryId ? { categoryId: String(categoryId) } : {}), ...(search ? { OR: [{ name: { contains: String(search), mode: 'insensitive' } }, { itemCode: { contains: String(search), mode: 'insensitive' } }, { barcode: { contains: String(search) } }] } : {}) };
  const products = await db.prisma.product.findMany({ where, take: Math.min(Number(limit) || 200, 500), orderBy: { name: 'asc' }, select: { id: true, name: true, itemCode: true, price: true, vatClass: true, imageUrl: true, categoryId: true } });
  const prices = await priceList(portal.customerId, products.map((p) => p.id));
  return products.map((p) => {
    const pr = prices.get(p.id);
    return { id: p.id, name: p.name, itemCode: p.itemCode, imageUrl: p.imageUrl, categoryId: p.categoryId, vatClass: p.vatClass, listPrice: pr?.listPrice ?? Number(p.price), unitPrice: pr?.unitPrice ?? null, orderable: pr?.unitPrice !== null && pr?.unitPrice !== undefined, specialPrice: pr && pr.unitPrice !== null && pr.unitPrice !== pr.listPrice };
  });
}

async function home(portal) {
  const customer = await db.prisma.customer.findUnique({ where: { id: portal.customerId }, select: { name: true, customerGroup: true, creditLimit: true, currentBalance: true, deliveryWindowFrom: true, deliveryWindowTo: true, deliveryDays: true } });
  const [banners, promotions, lastOrder] = await Promise.all([
    db.prisma.portalBanner.findMany({ where: { isActive: true, OR: [{ customerGroup: null }, { customerGroup: customer?.customerGroup || '__none__' }] }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], take: 10 }),
    require('./promotionEngine').loadActive(db.prisma).then((rules) => rules.filter((r) => !r.customerIds || !r.customerIds.length || r.customerIds.includes(portal.customerId)).map((r) => ({ id: r.id, name: r.name, description: r.description || null, type: r.type, value: r.value, endDate: r.endDate || null }))).catch(() => []),
    db.prisma.order.findFirst({ where: { customerId: portal.customerId, deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true, orderNumber: true, createdAt: true, orderItems: { where: { isFreeGood: false }, select: { productId: true, quantity: true } } } }),
  ]);
  return {
    account: { name: portal.name, email: portal.email, customerName: portal.customerName },
    credit: { limit: Number(customer?.creditLimit || 0), balance: Number(customer?.currentBalance || 0), available: Number(customer?.creditLimit || 0) > 0 ? Math.max(0, Number(customer.creditLimit) - Number(customer.currentBalance || 0)) : null },
    deliveryWindow: customer?.deliveryWindowFrom || customer?.deliveryDays ? { from: customer.deliveryWindowFrom, to: customer.deliveryWindowTo, days: customer.deliveryDays } : null,
    banners, promotions, lastOrder,
  };
}

/* -------------------------------------------------------------- orders */

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 200) throw new PortalError('Add between 1 and 200 products', 400, 'INVALID_ITEMS');
  const merged = new Map();
  items.forEach((it, i) => {
    const productId = String(it?.productId || '');
    const quantity = Number(it?.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity < 1 || quantity > 100000) throw new PortalError(`Line ${i + 1}: choose a product and a whole quantity`, 400, 'INVALID_ITEMS');
    merged.set(productId, (merged.get(productId) || 0) + quantity);
  });
  return [...merged.entries()].map(([productId, quantity]) => ({ productId, quantity }));
}

async function placeOrder(portal, body, options = {}) {
  const clientRequestId = body.clientRequestId ? `portal:${portal.customerId}:${String(body.clientRequestId).slice(0, 80)}` : null;
  if (clientRequestId) {
    const existing = await db.prisma.order.findFirst({ where: { clientRequestId, customerId: portal.customerId } });
    if (existing) return { order: existing, replayed: true };
  }
  const items = normalizeItems(body.items);
  const prices = await priceList(portal.customerId, items.map((i) => i.productId));
  const missing = items.filter((i) => !prices.has(i.productId));
  if (missing.length) throw new PortalError('Some products are no longer available', 400, 'PRODUCT_NOT_FOUND', { productIds: missing.map((m) => m.productId) });
  const unpriced = items.filter((i) => prices.get(i.productId).unitPrice === null);
  if (unpriced.length) throw new PortalError('Some products cannot be ordered online right now; contact us', 409, 'PRICE_UNAVAILABLE', { productIds: unpriced.map((m) => m.productId) });
  const orderService = require('./orderService');
  const notes = String(body.notes || '').trim().slice(0, 500);
  try {
    const order = await orderService.createOrder({
      customer_id: portal.customerId, status: 'PENDING', clientRequestId,
      notes: `${options.recurringId ? `Recurring order (${options.recurringId})` : `Portal order by ${portal.name}`}${notes ? `: ${notes}` : ''}`,
      order_items: items.map((i) => ({ product_id: i.productId, quantity: i.quantity, unit_price: prices.get(i.productId).unitPrice })),
    }, { role: 'CUSTOMER_PORTAL', customerId: portal.customerId, userId: undefined });
    await auditService.record({ actor: { userId: null }, entity: 'Order', entityId: order.id, action: options.recurringId ? 'RECURRING_ORDER_CREATED' : 'PORTAL_ORDER_PLACED', details: { portalUserId: portal.userId || null, customerId: portal.customerId, lines: items.length, recurringId: options.recurringId || null } });
    return { order, replayed: false };
  } catch (e) {
    if (e?.code === 'CREDIT_LIMIT_EXCEEDED') throw new PortalError('This order is above your available credit; please contact us or pay outstanding invoices first', 409, 'CREDIT_LIMIT_EXCEEDED', e.details);
    if (e?.code === 'CUSTOMER_BLOCKED') throw new PortalError('Your account is on hold; please contact us', 409, 'CUSTOMER_BLOCKED');
    if (e?.statusCode && e.statusCode < 500) throw new PortalError(e.message, e.statusCode, e.code || 'ORDER_REJECTED', e.details);
    throw e;
  }
}

async function orders(portal) {
  return db.prisma.order.findMany({
    where: { customerId: portal.customerId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 100,
    select: { id: true, orderNumber: true, status: true, orderType: true, totalAmount: true, createdAt: true, notes: true, orderItems: { select: { productId: true, quantity: true, unitPrice: true, totalPrice: true, isFreeGood: true, product: { select: { name: true } } } } },
  });
}

async function invoices(portal) {
  const rows = await db.prisma.invoice.findMany({
    where: { deletedAt: null, status: { not: 'CANCELLED' }, order: { customerId: portal.customerId } }, orderBy: { createdAt: 'desc' }, take: 100,
    select: { id: true, invoiceNo: true, status: true, grandTotal: true, createdAt: true, collectionAllocations: { select: { amount: true } } },
  });
  return rows.map(({ collectionAllocations, ...r }) => {
    const paid = collectionAllocations.reduce((s, a) => s + Number(a.amount), 0);
    return { ...r, grandTotal: Number(r.grandTotal), paid: Math.round(paid * 100) / 100, outstanding: Math.max(0, Math.round((Number(r.grandTotal) - paid) * 100) / 100) };
  });
}

/* ------------------------------------------------- templates, recurring */

async function saveTemplate(portal, id, body) {
  const name = String(body.name || '').trim();
  if (!name || name.length > 100) throw new PortalError('Give the template a name', 400, 'INVALID_TEMPLATE');
  const items = normalizeItems(body.items);
  const known = await db.prisma.product.count({ where: { id: { in: items.map((i) => i.productId) }, deletedAt: null } });
  if (known !== items.length) throw new PortalError('Some products are no longer available', 400, 'PRODUCT_NOT_FOUND');
  if (id) {
    const r = await db.prisma.orderTemplate.updateMany({ where: { id, customerId: portal.customerId }, data: { name, items } });
    if (!r.count) throw new PortalError('Template not found', 404, 'TEMPLATE_NOT_FOUND');
    return db.prisma.orderTemplate.findUnique({ where: { id } });
  }
  return db.prisma.orderTemplate.create({ data: { customerId: portal.customerId, name, items } });
}
const templates = (portal) => db.prisma.orderTemplate.findMany({ where: { customerId: portal.customerId }, orderBy: { name: 'asc' }, include: { recurring: true } });
async function deleteTemplate(portal, id) {
  const r = await db.prisma.orderTemplate.deleteMany({ where: { id, customerId: portal.customerId } });
  if (!r.count) throw new PortalError('Template not found', 404, 'TEMPLATE_NOT_FOUND');
  return { deleted: true };
}

function nextDate(fromDate, frequency) {
  const d = new Date(`${fromDate}T00:00:00Z`);
  if (frequency === 'MONTHLY') {
    const day = Math.min(d.getUTCDate(), 28);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, day)).toISOString().slice(0, 10);
  }
  return new Date(d.getTime() + FREQUENCIES[frequency] * 86400000).toISOString().slice(0, 10);
}

async function saveRecurring(portal, body) {
  const template = await db.prisma.orderTemplate.findFirst({ where: { id: String(body.templateId || ''), customerId: portal.customerId } });
  if (!template) throw new PortalError('Template not found', 404, 'TEMPLATE_NOT_FOUND');
  const frequency = String(body.frequency || '').toUpperCase();
  if (!(frequency in FREQUENCIES)) throw new PortalError('frequency must be WEEKLY, BIWEEKLY or MONTHLY', 400, 'INVALID_FREQUENCY');
  const start = String(body.startDate || '');
  const today = uaeDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || start <= today || start > uaeDate(Date.now() + 90 * 86400000)) throw new PortalError('Start from tomorrow at the earliest, within 90 days', 400, 'INVALID_DATE');
  const existing = await db.prisma.recurringOrder.findFirst({ where: { templateId: template.id, isActive: true } });
  if (existing) return db.prisma.recurringOrder.update({ where: { id: existing.id }, data: { frequency, nextRunDate: start } });
  return db.prisma.recurringOrder.create({ data: { customerId: portal.customerId, templateId: template.id, frequency, nextRunDate: start } });
}
async function stopRecurring(portal, id) {
  const r = await db.prisma.recurringOrder.updateMany({ where: { id, customerId: portal.customerId, isActive: true }, data: { isActive: false } });
  if (!r.count) throw new PortalError('Recurring order not found', 404, 'RECURRING_NOT_FOUND');
  return { stopped: true };
}

/**
 * Creates the orders that are due (next_run_date <= today, UAE date). Idempotent per schedule and date (clientRequestId
 * recurring:<id>:<date>), so running it twice, or from two server instances, never creates a second order for the same date.
 * A failed run (for example above the credit limit) is recorded in the audit log and retried at the next run.
 */
async function processDueRecurring(now = new Date()) {
  const today = uaeDate(now);
  const due = await db.prisma.recurringOrder.findMany({ where: { isActive: true, nextRunDate: { lte: today } }, include: { template: true }, take: 200 });
  const results = [];
  for (const r of due) {
    const portal = { customerId: r.customerId, userId: null, name: 'recurring schedule' };
    try {
      const { order } = await placeOrder(portal, { items: r.template.items, clientRequestId: `recurring:${r.id}:${r.nextRunDate}` }, { recurringId: r.id });
      await db.prisma.recurringOrder.update({ where: { id: r.id }, data: { lastRunAt: new Date(), lastOrderId: order.id, nextRunDate: nextDate(r.nextRunDate, r.frequency) } });
      results.push({ id: r.id, status: 'created', orderId: order.id });
    } catch (e) {
      await auditService.record({ actor: { userId: null }, entity: 'RecurringOrder', entityId: r.id, action: 'RECURRING_ORDER_FAILED', details: { date: r.nextRunDate, code: e.code || null, error: e.message } }).catch(() => undefined);
      results.push({ id: r.id, status: 'failed', code: e.code || null, error: e.message });
    }
  }
  return { date: today, processed: results.length, results };
}

/* ----------------------------------------------------------- office side */

async function createAccount(input, user) {
  const email = String(input.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PortalError('A valid email is required', 400, 'INVALID_EMAIL');
  const name = String(input.name || '').trim();
  if (!name) throw new PortalError('Name is required', 400, 'INVALID_NAME');
  const customer = await db.prisma.customer.findFirst({ where: { id: String(input.customerId || ''), deletedAt: null }, select: { id: true } });
  if (!customer) throw new PortalError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  const password = validatePassword(input.temporaryPassword);
  try {
    const row = await db.prisma.portalUser.create({ data: { email, name, customerId: customer.id, passwordHash: await bcrypt.hash(password, 10), createdById: user?.userId || null } });
    await auditService.record({ actor: user, entity: 'PortalUser', entityId: row.id, action: 'PORTAL_ACCOUNT_CREATED', details: { email, customerId: customer.id } });
    const { passwordHash, ...safe } = row;
    return safe;
  } catch (e) {
    if (e.code === 'P2002') throw new PortalError('A portal account with this email already exists', 409, 'EMAIL_EXISTS');
    throw e;
  }
}

async function updateAccount(id, input, user) {
  const data = {};
  if (input.isActive !== undefined) data.isActive = input.isActive === true;
  if (input.temporaryPassword !== undefined) { data.passwordHash = await bcrypt.hash(validatePassword(input.temporaryPassword), 10); data.mustChangePassword = true; data.failedAttempts = 0; data.lockedUntil = null; }
  if (!Object.keys(data).length) throw new PortalError('Nothing to change', 400, 'NOTHING_TO_CHANGE');
  const r = await db.prisma.portalUser.updateMany({ where: { id }, data });
  if (!r.count) throw new PortalError('Portal account not found', 404, 'ACCOUNT_NOT_FOUND');
  await auditService.record({ actor: user, entity: 'PortalUser', entityId: id, action: 'PORTAL_ACCOUNT_UPDATED', details: { isActive: data.isActive, passwordReset: Boolean(data.passwordHash) } });
  const row = await db.prisma.portalUser.findUnique({ where: { id } });
  const { passwordHash, ...safe } = row;
  return safe;
}

module.exports = {
  PortalError, portalSecret, uaeDate, nextDate, login, authenticatePortal, changePassword, catalog, home, placeOrder, orders, invoices,
  saveTemplate, templates, deleteTemplate, saveRecurring, stopRecurring, processDueRecurring, createAccount, updateAccount,
};
