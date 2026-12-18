/**
 * VS-PRICING-1: server-side order price rules (customer special prices), shared by every order pathway:
 *   1 = POST /api/orders, 2 = POST /api/sync/push, 3 = back-order follow-up, 4 = stock-conflict approval.
 *
 * Rule set for one (customer, product) at server instant t (client time fields are never used):
 *   - a rule counts only if isActive, specialPrice > 0 and (expiryDate is null or effectiveDate <= expiryDate);
 *   - APPLICABLE: effectiveDate <= t and (expiryDate is null or t <= expiryDate)  (both ends inclusive);
 *   - GRACE:      expiryDate < t <= expiryDate + PRICE_EXPIRY_GRACE_MS (48 h), so orders captured offline just before
 *                 expiry can still sync at the price the salesman was shown.  There is no grace before effectiveDate.
 * Expected price = the single applicable special price, else the product's base price.
 * Decision for a submitted unit price s:
 *   1. applicable rules with different prices                -> PRICE_RULE_CONFLICT (409), whatever is sent;
 *   2. s equals the expected price                          -> accepted (basis APPLICABLE or BASE);
 *   3. grace rules with different prices                    -> PRICE_RULE_CONFLICT (409);
 *   4. s equals the (single) grace price                    -> accepted (basis GRACE);
 *   5. otherwise                                            -> PRICE_CHANGED (409) with currentPrice = expected price.
 * Prices are compared after rounding to 2 decimals (fils).
 */
const PRICE_EXPIRY_GRACE_MS = 172800000; // 48 h

const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const ms = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

function classifyRules(rules, t) {
  const now = ms(t);
  const applicable = [];
  const grace = [];
  for (const r of rules || []) {
    if (!r || !r.isActive) continue;
    const price = round2(r.specialPrice);
    if (!(price > 0)) continue;
    const eff = ms(r.effectiveDate);
    const exp = r.expiryDate ? ms(r.expiryDate) : null;
    if (exp !== null && eff > exp) continue; // never applicable and never in grace
    if (eff <= now && (exp === null || now <= exp)) applicable.push({ id: r.id, price });
    else if (exp !== null && now > exp && now <= exp + PRICE_EXPIRY_GRACE_MS) grace.push({ id: r.id, price });
  }
  return { applicable, grace };
}

const distinct = (list) => [...new Set(list.map((r) => r.price))];

/**
 * @returns {{ ok: true, basis: 'APPLICABLE'|'BASE'|'GRACE', expectedPrice: number }
 *          | { ok: false, code: 'PRICE_RULE_CONFLICT'|'PRICE_CHANGED', expectedPrice: number|null, ruleIds?: string[] }}
 */
function evaluate({ rules, basePrice, submittedPrice, t }) {
  const { applicable, grace } = classifyRules(rules, t);
  const appPrices = distinct(applicable);
  if (appPrices.length > 1) return { ok: false, code: 'PRICE_RULE_CONFLICT', expectedPrice: null, ruleIds: applicable.map((r) => r.id) };
  const expectedPrice = appPrices.length === 1 ? appPrices[0] : round2(basePrice);
  const s = round2(submittedPrice);
  if (s === expectedPrice) return { ok: true, basis: appPrices.length === 1 ? 'APPLICABLE' : 'BASE', expectedPrice };
  const gracePrices = distinct(grace);
  if (gracePrices.length > 1) return { ok: false, code: 'PRICE_RULE_CONFLICT', expectedPrice, ruleIds: grace.map((r) => r.id) };
  if (gracePrices.length === 1 && s === gracePrices[0]) return { ok: true, basis: 'GRACE', expectedPrice };
  return { ok: false, code: 'PRICE_CHANGED', expectedPrice };
}

/** Rules that can matter at t for these (customer, products): active, positive, not expired beyond the grace window. */
async function loadRules(prisma, customerId, productIds, t) {
  if (!productIds.length) return new Map();
  const floor = new Date(ms(t) - PRICE_EXPIRY_GRACE_MS);
  const rows = await prisma.customerPricing.findMany({
    where: { customerId, productId: { in: productIds }, isActive: true, OR: [{ expiryDate: null }, { expiryDate: { gte: floor } }] },
    select: { id: true, productId: true, specialPrice: true, effectiveDate: true, expiryDate: true, isActive: true }
  });
  const byProduct = new Map();
  for (const r of rows) {
    if (!byProduct.has(r.productId)) byProduct.set(r.productId, []);
    byProduct.get(r.productId).push(r);
  }
  return byProduct;
}

/** Effective (expected) price for display, e.g. for a supervisor: applicable special price or base. */
function expectedPrice(rules, basePrice, t) {
  const { applicable } = classifyRules(rules, t);
  const prices = distinct(applicable);
  if (prices.length === 1) return prices[0];
  if (prices.length > 1) return null;
  return round2(basePrice);
}

module.exports = { PRICE_EXPIRY_GRACE_MS, round2, classifyRules, evaluate, loadRules, expectedPrice };
