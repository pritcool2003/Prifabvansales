/**
 * Field evidence (competitor coverage, 2026-12-24)
 *  - Delivery e-signature (RoutePro "in-app eSignature capture", WINIT delivery "signature capture", SalesWorx "digital
 *    signatures"): the phone sends stroke points; the server validates them and builds the SVG itself, so no client-supplied
 *    markup is ever stored or served.
 *  - Shelf audit with share of shelf and expiry checks (WINIT "Share of Shelf", "expiry checks", SalesWorx distribution check).
 *  - Customer contacts and delivery windows (SalesWorx "Contact Management": buyer profiles, preferred delivery windows).
 */
const db = require('../database');
const auditService = require('./auditService');
const { getMobileCustomerScope } = require('./customerScope');

class FieldEvidenceError extends Error {
  constructor(message, statusCode = 400, code = 'FIELD_EVIDENCE_ERROR', details) { super(message); this.statusCode = statusCode; this.code = code; this.details = details; }
}
const userIdOf = (u) => u?.userId || u?.id;
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/* ------------------------------------------------------------ signature */

const MAX_STROKES = 200;
const MAX_POINTS = 4000;

function buildSignatureSvg({ strokes, width, height }) {
  const w = Math.round(Number(width)); const h = Math.round(Number(height));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 50 || h < 30 || w > 2000 || h > 2000) throw new FieldEvidenceError('Invalid signature canvas size', 400, 'INVALID_SIGNATURE');
  if (!Array.isArray(strokes) || !strokes.length || strokes.length > MAX_STROKES) throw new FieldEvidenceError('The signature is empty or too complex', 400, 'INVALID_SIGNATURE');
  let total = 0; let inkLength = 0;
  const paths = strokes.map((stroke) => {
    if (!Array.isArray(stroke) || !stroke.length) throw new FieldEvidenceError('Invalid signature stroke', 400, 'INVALID_SIGNATURE');
    total += stroke.length;
    if (total > MAX_POINTS) throw new FieldEvidenceError('The signature is too complex', 400, 'INVALID_SIGNATURE');
    let prev = null;
    return stroke.map((pt, i) => {
      const x = Number(Array.isArray(pt) ? pt[0] : pt?.x); const y = Number(Array.isArray(pt) ? pt[1] : pt?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > w || y > h) throw new FieldEvidenceError('Signature point outside the canvas', 400, 'INVALID_SIGNATURE');
      if (prev) inkLength += Math.hypot(x - prev[0], y - prev[1]);
      prev = [x, y];
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join(' ');
  });
  // a tap or a dot is not a signature
  if (inkLength < 40) throw new FieldEvidenceError('Please sign: the signature is too short', 400, 'SIGNATURE_TOO_SHORT');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">`
    + paths.map((d) => `<path d="${d}" fill="none" stroke="#111827" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`).join('')
    + '</svg>';
}

async function loadDeliveryForUser(tx, deliveryId, user) {
  const d = await tx.delivery.findFirst({ where: { id: deliveryId, deletedAt: null }, select: { id: true, status: true, signatureSvg: true, signedBy: true, driverId: true, invoice: { select: { invoiceNo: true, createdAt: true, subtotal: true, taxTotal: true, grandTotal: true, invoiceItems: { select: { productId: true, qty: true, price: true, total: true }, orderBy: { productId: 'asc' } }, order: { select: { salesmanId: true } } } } } });
  if (!d) return null;
  if (user?.role === 'SALESMAN' && d.driverId !== userIdOf(user) && d.invoice?.order?.salesmanId !== userIdOf(user)) return null;
  return d;
}

/** SHA-256 over the invoice number, date, lines and totals (fixed field order). null when the delivery has no invoice. */
function signedDocumentHash(inv) {
  if (!inv) return null;
  const n = (v) => (v === null || v === undefined ? '' : Number(v).toFixed(2));
  const canonical = [inv.invoiceNo, inv.createdAt ? new Date(inv.createdAt).toISOString() : '', n(inv.subtotal), n(inv.taxTotal), n(inv.grandTotal),
    ...(inv.invoiceItems || []).map((l) => `${l.productId}:${l.qty}:${n(l.price)}:${n(l.total)}`)].join('|');
  return require('crypto').createHash('sha256').update(canonical).digest('hex');
}

async function captureSignature(deliveryId, payload, user) {
  const signerName = str(payload.signerName || payload.signedBy);
  if (!signerName || signerName.length > 120) throw new FieldEvidenceError('Enter the name of the person who signed', 400, 'SIGNER_REQUIRED');
  const svg = buildSignatureSvg(payload);
  const at = payload.capturedAt ? new Date(payload.capturedAt) : new Date();
  const signedAt = Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 600000 ? new Date() : at;
  return db.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM deliveries WHERE id = ${deliveryId} FOR UPDATE`;
    const d = await loadDeliveryForUser(tx, deliveryId, user);
    if (!d) throw new FieldEvidenceError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    // a retry of the same capture is accepted; a different signature does not silently replace a recorded one
    if (d.signatureSvg && d.signatureSvg !== svg) throw new FieldEvidenceError('This delivery is already signed', 409, 'ALREADY_SIGNED');
    // Signature evidence (Electronic Transactions Law, 2026-12-24): where and on which device it was signed, and a SHA-256
    // fingerprint of the invoice content signed for, so a later change to the invoice is detectable.
    const docHash = signedDocumentHash(d.invoice);
    const coord = (v, lim) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Math.abs(Number(v)) > lim ? null : Number(v));
    const evidence = d.signatureSvg ? {} : { signatureLat: coord(payload.latitude, 90), signatureLng: coord(payload.longitude, 180), signatureDevice: str(payload.device) ? String(payload.device).slice(0, 200) : null, signatureDocHash: docHash };
    const updated = await tx.delivery.update({ where: { id: d.id }, data: { signatureSvg: svg, signedBy: signerName, signedAt, ...evidence }, select: { id: true, status: true, signedBy: true, signedAt: true, signatureDocHash: true } });
    if (!d.signatureSvg) await auditService.record({ prisma: tx, actor: user, entity: 'Delivery', entityId: d.id, action: 'DELIVERY_SIGNED', details: { invoiceNo: d.invoice?.invoiceNo, signerName, docHash, latitude: evidence.signatureLat, longitude: evidence.signatureLng } });
    return updated;
  });
}

async function signatureSvgFor(deliveryId, user) {
  const d = await loadDeliveryForUser(db.prisma, deliveryId, user);
  return d?.signatureSvg || null;
}

/* ----------------------------------------------------------- shelf audit */

async function recordShelfAudit(visitId, body, user) {
  const visit = await db.prisma.merchandisingVisit.findUnique({ where: { id: visitId }, select: { id: true, salesmanId: true } });
  if (!visit || (user?.role === 'SALESMAN' && visit.salesmanId !== userIdOf(user))) throw new FieldEvidenceError('Visit not found', 404, 'VISIT_NOT_FOUND');
  const products = body?.products;
  if (!Array.isArray(products) || !products.length || products.length > 500) throw new FieldEvidenceError('products must list the audited items', 400, 'PRODUCTS_REQUIRED');
  const int = (v, name, i) => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw new FieldEvidenceError(`Item ${i + 1}: ${name} must be a whole number`, 400, 'INVALID_AUDIT');
    return n;
  };
  const rows = products.map((p, i) => {
    if (!p?.productId) throw new FieldEvidenceError(`Item ${i + 1}: productId is required`, 400, 'INVALID_AUDIT');
    const price = Number(p.price ?? 0);
    if (!Number.isFinite(price) || price < 0) throw new FieldEvidenceError(`Item ${i + 1}: invalid shelf price`, 400, 'INVALID_AUDIT');
    const stockCount = int(p.stockCount, 'stockCount', i) ?? 0;
    const nearExpiryQty = int(p.nearExpiryQty, 'nearExpiryQty', i);
    if (nearExpiryQty !== null && nearExpiryQty > stockCount) throw new FieldEvidenceError(`Item ${i + 1}: near-expiry quantity cannot exceed the stock count`, 400, 'INVALID_AUDIT');
    let expiryDate = null;
    if (p.expiryDate) { expiryDate = new Date(p.expiryDate); if (Number.isNaN(expiryDate.getTime())) throw new FieldEvidenceError(`Item ${i + 1}: invalid expiry date`, 400, 'INVALID_AUDIT'); }
    return { visitId, productId: String(p.productId), stockCount, price, facingCount: int(p.facingCount, 'facingCount', i), nearExpiryQty, expiryDate };
  });
  const competitorFacings = int(body.competitorFacings, 'competitorFacings', 0);
  const found = await db.prisma.product.count({ where: { id: { in: [...new Set(rows.map((r) => r.productId))] } } });
  if (found !== new Set(rows.map((r) => r.productId)).size) throw new FieldEvidenceError('Unknown product in the audit', 400, 'PRODUCT_NOT_FOUND');
  await db.prisma.$transaction([
    db.prisma.shelfProduct.createMany({ data: rows }),
    ...(competitorFacings !== null ? [db.prisma.merchandisingVisit.update({ where: { id: visitId }, data: { competitorFacings } })] : []),
  ]);
  const own = rows.reduce((s, r) => s + (r.facingCount || 0), 0);
  return { message: 'Shelf audit recorded', ownFacings: own, competitorFacings, shareOfShelf: competitorFacings !== null && own + competitorFacings > 0 ? Math.round((own / (own + competitorFacings)) * 1000) / 10 : null, nearExpiryItems: rows.filter((r) => (r.nearExpiryQty || 0) > 0).length };
}

/** Offline-captured shelf audit: creates the merchandising visit and records the audit in one step (sync entity shelfAudits). */
async function recordShelfAuditVisit(payload, user) {
  const customerId = String(payload.customerId || '');
  await assertCustomerVisible(user, customerId);
  const at = payload.capturedAt ? new Date(payload.capturedAt) : new Date();
  const visit = await db.prisma.merchandisingVisit.create({
    data: { salesmanId: userIdOf(user), customerId, visitDate: Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 600000 ? new Date() : at, notes: str(payload.notes).slice(0, 500) || 'Shelf audit (mobile)' },
  });
  try {
    return { visitId: visit.id, ...(await recordShelfAudit(visit.id, payload, user)) };
  } catch (e) {
    await db.prisma.merchandisingVisit.delete({ where: { id: visit.id } }).catch(() => undefined);
    throw e;
  }
}

/** Share of shelf per customer over a period (only visits where competitor facings were counted). */
async function shareOfShelfReport({ from, to } = {}) {
  const where = { competitorFacings: { not: null }, ...(from || to ? { visitDate: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}) };
  const visits = await db.prisma.merchandisingVisit.findMany({ where, take: 5000, orderBy: { visitDate: 'desc' }, select: { id: true, visitDate: true, competitorFacings: true, customer: { select: { id: true, name: true } }, salesman: { select: { name: true } }, shelfProducts: { select: { facingCount: true } } } });
  const byCustomer = new Map();
  for (const v of visits) {
    const own = v.shelfProducts.reduce((s, p) => s + (p.facingCount || 0), 0);
    const row = byCustomer.get(v.customer.id) || { customerId: v.customer.id, customerName: v.customer.name, visits: 0, ownFacings: 0, competitorFacings: 0, lastVisit: v.visitDate };
    row.visits += 1; row.ownFacings += own; row.competitorFacings += v.competitorFacings || 0;
    byCustomer.set(v.customer.id, row);
  }
  const rows = [...byCustomer.values()].map((r) => ({ ...r, shareOfShelf: r.ownFacings + r.competitorFacings > 0 ? Math.round((r.ownFacings / (r.ownFacings + r.competitorFacings)) * 1000) / 10 : null }));
  const own = rows.reduce((s, r) => s + r.ownFacings, 0); const comp = rows.reduce((s, r) => s + r.competitorFacings, 0);
  return { overall: own + comp > 0 ? Math.round((own / (own + comp)) * 1000) / 10 : null, rows: rows.sort((a, b) => (a.shareOfShelf ?? 101) - (b.shareOfShelf ?? 101)) };
}

/** Items found near expiry (or expiring within `days`) in the latest audits. */
async function expiryRiskReport({ days = 30 } = {}) {
  const horizon = new Date(Date.now() + Math.min(Math.max(Number(days) || 30, 1), 365) * 86400000);
  const rows = await db.prisma.shelfProduct.findMany({
    where: { OR: [{ nearExpiryQty: { gt: 0 } }, { expiryDate: { lte: horizon } }] }, take: 2000, orderBy: { expiryDate: 'asc' },
    select: { id: true, stockCount: true, nearExpiryQty: true, expiryDate: true, product: { select: { id: true, name: true, itemCode: true } }, visit: { select: { visitDate: true, customer: { select: { id: true, name: true } }, salesman: { select: { name: true } } } } },
  });
  return rows.map((r) => ({ id: r.id, product: r.product, customer: r.visit.customer, salesman: r.visit.salesman?.name, visitDate: r.visit.visitDate, stockCount: r.stockCount, nearExpiryQty: r.nearExpiryQty, expiryDate: r.expiryDate }));
}

/* -------------------------------------------------------------- contacts */

const PHONE_RE = /^\+?[0-9 ()-]{6,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

async function assertCustomerVisible(user, customerId) {
  const where = user?.role === 'SALESMAN' ? { AND: [(await getMobileCustomerScope(user)).where, { id: customerId }] } : { id: customerId, deletedAt: null };
  const c = await db.prisma.customer.findFirst({ where, select: { id: true } });
  if (!c) throw new FieldEvidenceError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
}

function contactData(input, partial = false) {
  const data = {};
  if (!partial || input.name !== undefined) { const n = str(input.name); if (!n || n.length > 120) throw new FieldEvidenceError('Contact name is required', 400, 'INVALID_CONTACT'); data.name = n; }
  if (input.role !== undefined) data.role = str(input.role).slice(0, 60) || null;
  if (input.phone !== undefined) { const p = str(input.phone); if (p && !PHONE_RE.test(p)) throw new FieldEvidenceError('Invalid phone number', 400, 'INVALID_CONTACT'); data.phone = p || null; }
  if (input.email !== undefined) { const e = str(input.email); if (e && !EMAIL_RE.test(e)) throw new FieldEvidenceError('Invalid email address', 400, 'INVALID_CONTACT'); data.email = e || null; }
  if (input.isPrimary !== undefined) data.isPrimary = input.isPrimary === true;
  if (input.isBuyer !== undefined) data.isBuyer = input.isBuyer === true;
  if (input.notes !== undefined) data.notes = str(input.notes).slice(0, 500) || null;
  return data;
}

async function listContacts(customerId, user) {
  await assertCustomerVisible(user, customerId);
  return db.prisma.customerContact.findMany({ where: { customerId }, orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }] });
}

async function saveContact(customerId, contactId, input, user) {
  await assertCustomerVisible(user, customerId);
  const data = contactData(input, Boolean(contactId));
  return db.prisma.$transaction(async (tx) => {
    if (contactId) {
      const existing = await tx.customerContact.findFirst({ where: { id: contactId, customerId } });
      if (!existing) throw new FieldEvidenceError('Contact not found', 404, 'CONTACT_NOT_FOUND');
    }
    if (data.isPrimary) await tx.customerContact.updateMany({ where: { customerId, isPrimary: true, ...(contactId ? { NOT: { id: contactId } } : {}) }, data: { isPrimary: false } });
    const row = contactId ? await tx.customerContact.update({ where: { id: contactId }, data }) : await tx.customerContact.create({ data: { ...data, customerId } });
    await auditService.record({ prisma: tx, actor: user, entity: 'CustomerContact', entityId: row.id, action: contactId ? 'CONTACT_UPDATED' : 'CONTACT_CREATED', details: { customerId } });
    return row;
  });
}

async function deleteContact(customerId, contactId, user) {
  const r = await db.prisma.customerContact.deleteMany({ where: { id: contactId, customerId } });
  if (!r.count) throw new FieldEvidenceError('Contact not found', 404, 'CONTACT_NOT_FOUND');
  await auditService.record({ actor: user, entity: 'CustomerContact', entityId: contactId, action: 'CONTACT_DELETED', details: { customerId } });
  return { deleted: true };
}

async function setDeliveryWindow(customerId, input, user) {
  const from = str(input.from ?? input.deliveryWindowFrom); const to = str(input.to ?? input.deliveryWindowTo);
  if ((from && !TIME_RE.test(from)) || (to && !TIME_RE.test(to))) throw new FieldEvidenceError('Times must be HH:MM (24-hour, UAE time)', 400, 'INVALID_WINDOW');
  if (from && to && from >= to) throw new FieldEvidenceError('The window must end after it starts', 400, 'INVALID_WINDOW');
  let days = null;
  if (input.days !== undefined && input.days !== null && input.days !== '') {
    const list = (Array.isArray(input.days) ? input.days : String(input.days).split(',')).map((d) => String(d).trim().toUpperCase()).filter(Boolean);
    if (list.some((d) => !DAYS.includes(d))) throw new FieldEvidenceError(`Days must be among ${DAYS.join(', ')}`, 400, 'INVALID_WINDOW');
    days = DAYS.filter((d) => list.includes(d)).join(',');
  }
  const exists = await db.prisma.customer.findFirst({ where: { id: customerId, deletedAt: null }, select: { id: true } });
  if (!exists) throw new FieldEvidenceError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  const row = await db.prisma.customer.update({ where: { id: customerId }, data: { deliveryWindowFrom: from || null, deliveryWindowTo: to || null, deliveryDays: days }, select: { id: true, deliveryWindowFrom: true, deliveryWindowTo: true, deliveryDays: true } });
  await auditService.record({ actor: user, entity: 'Customer', entityId: customerId, action: 'DELIVERY_WINDOW_SET', details: row });
  return row;
}

module.exports = {
  signedDocumentHash,
  FieldEvidenceError, buildSignatureSvg, captureSignature, signatureSvgFor,
  recordShelfAudit, recordShelfAuditVisit, shareOfShelfReport, expiryRiskReport,
  listContacts, saveContact, deleteContact, setDeliveryWindow,
};
