/**
 * Customer special-price rules (VS-PRICING-1, D-3 / D-5 / D-7).
 *  - D-3: only ADMIN and ACCOUNTANT read or write here (mobile users read their customers' prices via /api/mobile/customers/:id/pricing).
 *  - D-5: strict validation; refused writes change nothing (400 INVALID_PRICING_RULE, 404 PRICING_RULE_NOT_FOUND).
 *  - D-7: two ACTIVE rules for the same customer and product may not overlap in time (inclusive ends; open expiry = forever):
 *         409 PRICE_RULE_OVERLAP naming the existing rule. Checked under a per-(customer, product) advisory lock.
 * Accepted dates: "YYYY-MM-DD" (stored as UTC midnight, i.e. exactly new Date(value)) or an ISO date-time WITH an offset/Z.
 * GET output format is unchanged (dates as YYYY-MM-DD, prices as numbers).
 */
const express = require('express');
const router = express.Router();
const db = require('../database');
const requireRole = require('../middleware/requireRole');
const auditService = require('../services/auditService');

const OFFICE_ROLES = ['ADMIN', 'ACCOUNTANT'];
router.use(requireRole(OFFICE_ROLES));

const MAX_PRICE = 100000000; // Decimal(10,2): at most 99,999,999.99

class PricingRuleError extends Error {
  constructor(statusCode, code, message, extra = {}) { super(message); this.statusCode = statusCode; this.code = code; this.extra = extra; }
}
const invalid = (message) => new PricingRuleError(400, 'INVALID_PRICING_RULE', message);
const notFound = () => new PricingRuleError(404, 'PRICING_RULE_NOT_FOUND', 'Pricing rule not found');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function parsePrice(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw invalid('specialPrice must be a number');
  if (!(v > 0)) throw invalid('specialPrice must be greater than zero');
  if (v >= MAX_PRICE) throw invalid('specialPrice is too large');
  const cents = v * 100;
  if (Math.abs(cents - Math.round(cents)) > 1e-6) throw invalid('specialPrice may have at most 2 decimals');
  return v;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const validCalendarDate = (y, m, d) => {
  const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return dt.getUTCFullYear() === Number(y) && dt.getUTCMonth() === Number(m) - 1 && dt.getUTCDate() === Number(d);
};
function parseDate(v, field) {
  if (typeof v !== 'string' || v.trim() === '') throw invalid(`${field} must be a date (YYYY-MM-DD or an ISO date-time with offset)`);
  let m = DATE_ONLY.exec(v);
  if (m) {
    if (!validCalendarDate(m[1], m[2], m[3])) throw invalid(`${field} is not a valid calendar date`);
    return new Date(v);
  }
  m = DATE_TIME.exec(v);
  if (m) {
    if (!validCalendarDate(m[1], m[2], m[3]) || Number(m[4]) > 23 || Number(m[5]) > 59 || (m[6] && Number(m[6]) > 59)) throw invalid(`${field} is not a valid date-time`);
    const dt = new Date(v);
    if (Number.isNaN(dt.getTime())) throw invalid(`${field} is not a valid date-time`);
    return dt;
  }
  throw invalid(`${field} must be YYYY-MM-DD or an ISO date-time with an offset (e.g. 2026-12-31T23:59:59+04:00)`);
}

async function requireActiveRef(tx, model, id, field) {
  if (typeof id !== 'string' || !id) throw invalid(`${field} must be a string id`);
  const row = await tx[model].findFirst({ where: { id, deletedAt: null }, select: { id: true } });
  if (!row) throw invalid(`${field} does not name an existing ${model}`);
}

const lockPair = (tx, customerId, productId) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`customer_pricing:${customerId}:${productId}`}))`;

async function assertNoOverlap(tx, { id, customerId, productId, effectiveDate, expiryDate }) {
  const others = await tx.customerPricing.findMany({
    where: { customerId, productId, isActive: true, ...(id ? { id: { not: id } } : {}) },
    select: { id: true, specialPrice: true, effectiveDate: true, expiryDate: true }
  });
  const start = effectiveDate.getTime();
  const end = expiryDate ? expiryDate.getTime() : Infinity;
  const clash = others.find((o) => {
    const oStart = o.effectiveDate.getTime();
    const oEnd = o.expiryDate ? o.expiryDate.getTime() : Infinity;
    return start <= oEnd && oStart <= end; // inclusive ends
  });
  if (clash) {
    throw new PricingRuleError(409, 'PRICE_RULE_OVERLAP', `An active rule (${clash.id}) for this customer and product already covers part of this period`, {
      existingRuleId: clash.id,
      existingRule: { id: clash.id, specialPrice: Number(clash.specialPrice), effectiveDate: clash.effectiveDate.toISOString(), expiryDate: clash.expiryDate ? clash.expiryDate.toISOString() : null }
    });
  }
}

const sendError = (res, error, context) => {
  if (error instanceof PricingRuleError) return res.status(error.statusCode).json({ error: error.message, code: error.code, ...error.extra });
  console.error(`${context} error:`, error);
  return res.status(500).json({ error: 'Internal server error' });
};

const toListRow = (p) => ({
  id: p.id,
  customer_id: p.customerId,
  customer_name: p.customer?.name,
  product_id: p.productId,
  product_name: p.product?.name,
  product_sku: p.product?.itemCode,
  special_price: parseFloat(p.specialPrice.toString()),
  regular_price: parseFloat(p.product?.price?.toString() || '0'),
  effective_date: p.effectiveDate.toISOString().split('T')[0],
  expiry_date: p.expiryDate?.toISOString().split('T')[0],
  is_active: p.isActive,
  discount_percentage: p.product?.price && Number(p.product.price) > 0
    ? Math.round((1 - parseFloat(p.specialPrice.toString()) / parseFloat(p.product.price.toString())) * 100) : 0
});

// Get all customer pricing rules (optional filters: customerId, productId, active=true|false)
router.get('/', async (req, res) => {
  try {
    const where = {};
    if (typeof req.query.customerId === 'string' && req.query.customerId) where.customerId = req.query.customerId;
    if (typeof req.query.productId === 'string' && req.query.productId) where.productId = req.query.productId;
    if (req.query.active === 'true' || req.query.active === 'false') where.isActive = req.query.active === 'true';
    const pricing = await db.prisma.customerPricing.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        customer: { select: { id: true, name: true } },
        product: { select: { id: true, name: true, itemCode: true, price: true } }
      }
    });
    res.json(pricing.map(toListRow));
  } catch (error) {
    sendError(res, error, 'Get customer pricing');
  }
});

// Get single pricing rule
router.get('/:id', async (req, res) => {
  try {
    const pricing = await db.prisma.customerPricing.findUnique({
      where: { id: req.params.id },
      include: {
        customer: { select: { id: true, name: true } },
        product: { select: { id: true, name: true, itemCode: true, price: true } }
      }
    });
    if (!pricing) return res.status(404).json({ error: 'Pricing rule not found', code: 'PRICING_RULE_NOT_FOUND' });
    res.json({
      id: pricing.id,
      customer_id: pricing.customerId,
      customer_name: pricing.customer?.name,
      product_id: pricing.productId,
      product_name: pricing.product?.name,
      special_price: parseFloat(pricing.specialPrice.toString()),
      regular_price: parseFloat(pricing.product?.price?.toString() || '0'),
      effective_date: pricing.effectiveDate.toISOString().split('T')[0],
      expiry_date: pricing.expiryDate?.toISOString().split('T')[0],
      is_active: pricing.isActive
    });
  } catch (error) {
    sendError(res, error, 'Get pricing rule');
  }
});

const POST_KEYS = new Set(['customerId', 'productId', 'specialPrice', 'effectiveDate', 'expiryDate']);
const PUT_KEYS = new Set(['specialPrice', 'effectiveDate', 'expiryDate', 'isActive']);
const assertBody = (body, allowed) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('A JSON object body is required');
  const extra = Object.keys(body).filter((k) => !allowed.has(k));
  if (extra.length) throw invalid(`Field(s) not accepted here: ${extra.join(', ')}`);
};

// Create customer pricing rule
router.post('/', async (req, res) => {
  try {
    const body = req.body;
    assertBody(body, POST_KEYS);
    const specialPrice = parsePrice(body.specialPrice);
    const effectiveDate = parseDate(body.effectiveDate, 'effectiveDate');
    const expiryDate = has(body, 'expiryDate') && body.expiryDate !== null ? parseDate(body.expiryDate, 'expiryDate') : null;
    if (expiryDate && expiryDate.getTime() < effectiveDate.getTime()) throw invalid('expiryDate must not be before effectiveDate');

    const created = await db.prisma.$transaction(async (tx) => {
      await requireActiveRef(tx, 'customer', body.customerId, 'customerId');
      await requireActiveRef(tx, 'product', body.productId, 'productId');
      await lockPair(tx, body.customerId, body.productId);
      await assertNoOverlap(tx, { customerId: body.customerId, productId: body.productId, effectiveDate, expiryDate });
      const row = await tx.customerPricing.create({
        data: { customerId: body.customerId, productId: body.productId, specialPrice, effectiveDate, expiryDate, isActive: true }
      });
      await auditService.record({ prisma: tx, actor: req, entity: 'CustomerPricing', entityId: row.id, action: 'PRICING_RULE_CREATED',
        details: { customerId: row.customerId, productId: row.productId, specialPrice, effectiveDate: effectiveDate.toISOString(), expiryDate: expiryDate ? expiryDate.toISOString() : null } });
      return row;
    });
    res.status(201).json({ id: created.id });
  } catch (error) {
    sendError(res, error, 'Create customer pricing');
  }
});

// Update customer pricing (partial: omitted fields are kept; expiryDate null clears the expiry)
router.put('/:id', async (req, res) => {
  try {
    const body = req.body;
    assertBody(body, PUT_KEYS);
    if (!Object.keys(body).length) throw invalid('Nothing to update');
    const data = {};
    if (has(body, 'specialPrice')) data.specialPrice = parsePrice(body.specialPrice);
    if (has(body, 'effectiveDate')) data.effectiveDate = parseDate(body.effectiveDate, 'effectiveDate');
    if (has(body, 'expiryDate')) data.expiryDate = body.expiryDate === null ? null : parseDate(body.expiryDate, 'expiryDate');
    if (has(body, 'isActive')) {
      if (typeof body.isActive !== 'boolean') throw invalid('isActive must be true or false');
      data.isActive = body.isActive;
    }
    const deactivateOnly = Object.keys(body).length === 1 && body.isActive === false;

    const updated = await db.prisma.$transaction(async (tx) => {
      const current = await tx.customerPricing.findUnique({ where: { id: req.params.id } });
      if (!current) throw notFound();
      await lockPair(tx, current.customerId, current.productId);
      const merged = { ...current, ...data };
      if (!deactivateOnly) {
        // The whole resulting rule must be valid (also rules stored before validation existed).
        const price = Number(merged.specialPrice);
        try { parsePrice(price); } catch (e) { throw invalid(`The rule would be invalid: ${e.message}`); }
        if (merged.expiryDate && merged.expiryDate.getTime() < merged.effectiveDate.getTime()) throw invalid('expiryDate must not be before effectiveDate');
        if (merged.isActive) await assertNoOverlap(tx, { id: current.id, customerId: current.customerId, productId: current.productId, effectiveDate: merged.effectiveDate, expiryDate: merged.expiryDate });
      }
      const row = await tx.customerPricing.update({ where: { id: current.id }, data });
      await auditService.record({ prisma: tx, actor: req, entity: 'CustomerPricing', entityId: row.id, action: 'PRICING_RULE_UPDATED',
        details: { before: { specialPrice: Number(current.specialPrice), effectiveDate: current.effectiveDate, expiryDate: current.expiryDate, isActive: current.isActive },
          changes: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v])) } });
      return row;
    });
    res.json(updated);
  } catch (error) {
    sendError(res, error, 'Update customer pricing');
  }
});

// Delete customer pricing
router.delete('/:id', async (req, res) => {
  try {
    await db.prisma.$transaction(async (tx) => {
      const current = await tx.customerPricing.findUnique({ where: { id: req.params.id } });
      if (!current) throw notFound();
      await tx.customerPricing.delete({ where: { id: current.id } });
      await auditService.record({ prisma: tx, actor: req, entity: 'CustomerPricing', entityId: current.id, action: 'PRICING_RULE_DELETED',
        details: { customerId: current.customerId, productId: current.productId, specialPrice: Number(current.specialPrice), effectiveDate: current.effectiveDate, expiryDate: current.expiryDate, isActive: current.isActive } });
    });
    res.json({ message: 'Pricing rule deleted successfully' });
  } catch (error) {
    sendError(res, error, 'Delete customer pricing');
  }
});

module.exports = router;
