/**
 * Server-side promotion engine (takeover 2026-12-18).
 *
 * The rule set is the one the mobile app's PromotionEngine (mobile-app/src/services/PromotionEngine.ts) has applied offline
 * since M4, so the server and the device compute the same result from the same promotion rows:
 *   - active, startDate <= now <= endDate; evaluated in priority order (highest first);
 *   - optional customer scope (customerIds); line scope by productIds or categoryIds (neither = every product);
 *   - thresholds on the matching lines: quantity >= minQty and gross (qty x unit price) >= minAmount (minOrderValue for legacy rows);
 *   - reward PERCENTAGE / DISCOUNT: each matching line gets round2(lineGross x percent / 100);
 *           FIXED / FIXED_DISCOUNT: min(amount, matching gross), split pro rata over matching lines (each share rounded);
 *           BOGO: every full set of minQty matching units earns freeQuantity units of freeProductId (default: first matching
 *                 product) at no charge (a free-goods line; it is not a price reduction of the paid lines).
 * Prices are the unit prices of the order lines AFTER customer special pricing. Line discounts never exceed the line gross.
 * Legacy rows (web form before this change: type percentage_discount / fixed_amount_discount with `value`, `minOrderValue`) are
 * normalised by `normalize`.
 */
const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

const TYPE_ALIASES = {
  PERCENTAGE: 'PERCENTAGE', DISCOUNT: 'PERCENTAGE', PERCENTAGE_DISCOUNT: 'PERCENTAGE', PERCENT: 'PERCENTAGE',
  FIXED: 'FIXED', FIXED_DISCOUNT: 'FIXED', FIXED_AMOUNT_DISCOUNT: 'FIXED', FIXED_AMOUNT: 'FIXED',
  BOGO: 'BOGO', BUY_X_GET_Y: 'BOGO', FREE_GOODS: 'BOGO'
};
const normalizeType = (t) => TYPE_ALIASES[String(t || 'PERCENTAGE').trim().toUpperCase()] || null;

/** One promotion row (Prisma or plain) -> canonical rule. Unknown types yield null (never applied). */
function normalize(p) {
  const type = normalizeType(p.type);
  if (!type) return null;
  const value = num(p.value);
  return {
    id: p.id,
    name: p.name,
    type,
    priority: Number(p.priority || 0),
    startDate: p.startDate ? new Date(p.startDate) : null,
    endDate: p.endDate ? new Date(p.endDate) : null,
    isActive: p.isActive !== false,
    minQty: num(p.minQty) || 0,
    minAmount: num(p.minAmount) ?? num(p.minOrderValue) ?? 0,
    productIds: Array.isArray(p.productIds) ? p.productIds : [],
    categoryIds: Array.isArray(p.categoryIds) ? p.categoryIds : [],
    customerIds: Array.isArray(p.customerIds) ? p.customerIds : [],
    discountPercent: num(p.discountPercent) ?? (type === 'PERCENTAGE' ? value : null),
    discountAmount: num(p.discountAmount) ?? (type === 'FIXED' ? value : null),
    freeProductId: p.freeProductId || null,
    freeQuantity: num(p.freeQuantity) ?? (type === 'BOGO' ? 1 : null)
  };
}

/**
 * @param lines [{ index, productId, categoryId, quantity, unitPrice }]
 * @param rules normalised promotions
 * @returns { lineDiscounts: Map<index, amount>, freeGoods: [{ productId, quantity, unitPrice, totalValue, promotionId }], applied: [...] , totalDiscount }
 */
function evaluate({ lines, rules, customerId, at = new Date() }) {
  const now = at.getTime();
  const active = rules.filter((r) => r && r.isActive && (!r.startDate || r.startDate.getTime() <= now) && (!r.endDate || r.endDate.getTime() >= now))
    .sort((a, b) => b.priority - a.priority || String(a.id).localeCompare(String(b.id)));
  const lineDiscounts = new Map();
  const freeGoods = [];
  const applied = [];
  for (const r of active) {
    if (r.customerIds.length && !r.customerIds.includes(customerId)) continue;
    const matching = lines.filter((l) => (r.productIds.length === 0 && r.categoryIds.length === 0)
      || r.productIds.includes(l.productId) || (l.categoryId && r.categoryIds.includes(l.categoryId)));
    if (!matching.length) continue;
    const qty = matching.reduce((s, l) => s + Number(l.quantity || 0), 0);
    const gross = matching.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitPrice || 0), 0);
    if (qty < r.minQty || gross < r.minAmount) continue;
    let discount = 0;
    const free = [];
    const addLine = (l, amount) => {
      const lineGross = round2(Number(l.quantity) * Number(l.unitPrice));
      const already = lineDiscounts.get(l.index) || 0;
      const capped = Math.max(0, Math.min(round2(amount), round2(lineGross - already)));
      if (capped > 0) lineDiscounts.set(l.index, round2(already + capped));
      return capped;
    };
    if (r.type === 'PERCENTAGE' && r.discountPercent > 0) {
      for (const l of matching) discount += addLine(l, (Number(l.quantity) * Number(l.unitPrice) * r.discountPercent) / 100);
    }
    if (r.type === 'FIXED' && r.discountAmount > 0) {
      const total = Math.min(r.discountAmount, gross);
      for (const l of matching) {
        const ratio = gross > 0 ? (Number(l.quantity) * Number(l.unitPrice)) / gross : 0;
        discount += addLine(l, total * ratio);
      }
    }
    if (r.type === 'BOGO' && r.minQty > 0) {
      const sets = Math.floor(qty / r.minQty);
      const freeQty = sets * (r.freeQuantity || 1);
      if (freeQty > 0) {
        const freeProductId = r.freeProductId || matching[0].productId;
        const ref = matching.find((l) => l.productId === freeProductId) || matching[0];
        const unitPrice = Number(ref.unitPrice);
        free.push({ productId: freeProductId, quantity: freeQty, unitPrice, totalValue: round2(freeQty * unitPrice), promotionId: r.id });
      }
    }
    discount = round2(discount);
    if (discount > 0 || free.length) {
      freeGoods.push(...free);
      applied.push({ id: r.id, name: r.name, type: r.type, discount, freeItems: free.length ? free : undefined });
    }
  }
  const totalDiscount = round2([...lineDiscounts.values()].reduce((s, v) => s + v, 0));
  return { lineDiscounts, freeGoods, applied, totalDiscount };
}

/** Active promotions at `at` (database read). */
async function loadActive(prisma, at = new Date()) {
  const rows = await prisma.promotion.findMany({ where: { isActive: true, startDate: { lte: at }, endDate: { gte: at } } });
  return rows.map(normalize).filter(Boolean);
}

/** Promotion row as shipped to devices and the web (canonical fields, numbers not Decimal strings). */
function serialize(p) {
  const r = normalize(p) || {};
  return {
    id: p.id, name: p.name, description: p.description ?? null, type: r.type || String(p.type), rawType: p.type,
    value: num(p.value), startDate: p.startDate, endDate: p.endDate, isActive: p.isActive, priority: r.priority ?? 0,
    minQty: r.minQty || null, minAmount: r.minAmount || null, productIds: r.productIds || [], categoryIds: r.categoryIds || [], customerIds: r.customerIds || [],
    discountPercent: r.discountPercent ?? null, discountAmount: r.discountAmount ?? null, freeProductId: r.freeProductId ?? null, freeQuantity: r.freeQuantity ?? null,
    scope: p.scope, minOrderValue: num(p.minOrderValue), updatedAt: p.updatedAt, createdAt: p.createdAt
  };
}

module.exports = { normalize, normalizeType, evaluate, loadActive, serialize, round2 };
