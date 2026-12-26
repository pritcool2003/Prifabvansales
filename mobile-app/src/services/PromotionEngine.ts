import { Q } from '@nozbe/watermelondb';
import { database } from '../database';
import Promotion from '../database/models/Promotion';

/**
 * Same rounding as `round2` in server/services/promotionEngine.js. It is NOT the invoice rounding (utils/vatCalculator): the two differ
 * by 0.01 on some amounts, and the server decides the discount, so the phone must use the server's rule here.
 */
const roundCurrency = (value: number): number => {
    const n = Number(value || 0);
    return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
};

export interface CartItemForPromotion {
    productId: string;
    categoryId?: string;
    quantity: number;
    price: number; // Contract or List price after customer special pricing
    listPrice?: number;
    name?: string;
}

export interface AppliedPromotionResult {
    id: string;
    name: string;
    type: string;
    discount: number;
    freeItems?: Array<{
        productId: string;
        quantity: number;
        unitPrice: number;
        totalValue: number;
    }>;
}

export interface PromotionEvaluationOutput {
    totalDiscount: number;
    appliedPromotions: AppliedPromotionResult[];
    lineDiscounts: Record<string, number>; // productId -> discount AED
    freeBonusItems: Array<{
        productId: string;
        quantity: number;
        unitPrice: number;
        totalValue: number;
    }>;
}

interface RuleConfig {
    basis: 'QTY' | 'AMOUNT';
    tiers: Array<{ min: number; discountPercent: number }>;
    bundleItems: Array<{ productId: string; quantity: number }>;
    bundlePrice: number | null;
}

/** Same normalisation as normalizeConfig in server/services/promotionEngine.js. */
export function normalizeRuleConfig(raw: any): RuleConfig {
    let c = raw;
    if (typeof c === 'string') { try { c = JSON.parse(c); } catch { c = null; } }
    if (!c || typeof c !== 'object') c = {};
    const tiers = (Array.isArray(c.tiers) ? c.tiers : [])
        .map((t: any) => ({ min: Number(t && t.min), discountPercent: Number(t && t.discountPercent) }))
        .filter((t: any) => Number.isFinite(t.min) && t.min >= 0 && Number.isFinite(t.discountPercent) && t.discountPercent > 0 && t.discountPercent <= 100)
        .sort((a: any, b: any) => a.min - b.min);
    const bundleItems = (Array.isArray(c.bundleItems) ? c.bundleItems : [])
        .map((i: any) => ({ productId: i && i.productId, quantity: Number(i && i.quantity) }))
        .filter((i: any) => typeof i.productId === 'string' && i.productId && Number.isInteger(i.quantity) && i.quantity >= 1);
    const bp = c.bundlePrice === null || c.bundlePrice === undefined || c.bundlePrice === '' ? NaN : Number(c.bundlePrice);
    return { basis: String(c.basis || 'QTY').toUpperCase() === 'AMOUNT' ? 'AMOUNT' : 'QTY', tiers, bundleItems, bundlePrice: Number.isFinite(bp) ? bp : null };
}

export class PromotionEngine {
    /**
     * Calculates promotions for a cart and customer.
     * Works 100% offline using WatermelonDB SQLite data.
     * Mathematically identical to backend `POST /api/promotions/calculate`.
     */
    static async calculateDiscounts(
        cartItems: CartItemForPromotion[],
        customerId: string,
        allPromotionsOverride?: Promotion[]
    ): Promise<PromotionEvaluationOutput> {
        if (!cartItems || cartItems.length === 0) {
            return {
                totalDiscount: 0,
                appliedPromotions: [],
                lineDiscounts: {},
                freeBonusItems: [],
            };
        }

        const now = Date.now();
        let promotions: Promotion[] = [];

        if (allPromotionsOverride && Array.isArray(allPromotionsOverride)) {
            promotions = allPromotionsOverride;
        } else {
            try {
                promotions = await database.collections
                    .get<Promotion>('promotions')
                    .query(
                        Q.where('is_active', true),
                        Q.sortBy('priority', Q.desc)
                    )
                    .fetch();
            } catch (_err) {
                promotions = [];
            }
        }

        // Filter active & valid dates, then sort deterministically (priority desc, id asc) matching server
        const activePromos = promotions
            .filter((promo) => {
                if (promo.isActive === false) return false;
                if (promo.startDate && promo.startDate.getTime() > now) return false;
                if (promo.endDate && promo.endDate.getTime() < now) return false;
                return true;
            })
            .sort((a, b) => {
                const diff = Number((b as any).priority || 0) - Number((a as any).priority || 0);
                if (diff !== 0) return diff;
                return String((a as any).id || '').localeCompare(String((b as any).id || ''));
            });

        let totalDiscount = 0;
        const appliedPromotions: AppliedPromotionResult[] = [];
        const lineDiscounts: Record<string, number> = {};
        const freeBonusItems: Array<{
            productId: string;
            quantity: number;
            unitPrice: number;
            totalValue: number;
        }> = [];

        for (const promo of activePromos) {
            // Check customer scope (empty customerId must NOT bypass a customer-scoped promotion)
            const customerIds = promo.customerIds as string[] | undefined;
            if (customerIds && customerIds.length > 0 && (!customerId || !customerIds.includes(customerId))) {
                continue;
            }

            const promoProductIds = (promo.productIds as string[]) || [];
            const promoCategoryIds = (promo.categoryIds as string[]) || [];

            // Match cart items by product ID or category ID
            const matchingItems = cartItems.filter((item) => {
                if (promoProductIds.length > 0 && promoProductIds.includes(item.productId)) {
                    return true;
                }
                if (promoCategoryIds.length > 0 && item.categoryId && promoCategoryIds.includes(item.categoryId)) {
                    return true;
                }
                // If neither productIds nor categoryIds is specified, promo applies to all products
                if (promoProductIds.length === 0 && promoCategoryIds.length === 0) {
                    return true;
                }
                return false;
            });

            if (matchingItems.length === 0) continue;

            const matchingQty = matchingItems.reduce((sum, i) => sum + Number(i.quantity || 0), 0);
            const matchingGross = matchingItems.reduce((sum, i) => sum + Number(i.quantity || 0) * Number(i.price || 0), 0);

            const minQty = Number(promo.minQty || 0);
            const minAmount = Number(promo.minAmount || 0);

            if (matchingQty < minQty) continue;
            if (matchingGross < minAmount) continue;

            let promoDiscount = 0;
            const promoFree: typeof freeBonusItems = [];
            const promoType = (promo.type || 'DISCOUNT').toUpperCase();
            // Line discounts never exceed the line's gross (same cap as server/services/promotionEngine.js).
            const addLine = (item: CartItemForPromotion, amount: number) => {
                const lineGross = roundCurrency(Number(item.quantity || 0) * Number(item.price || 0));
                const already = lineDiscounts[item.productId] || 0;
                const capped = Math.max(0, Math.min(roundCurrency(amount), roundCurrency(lineGross - already)));
                if (capped > 0) lineDiscounts[item.productId] = roundCurrency(already + capped);
                return capped;
            };

            // 1. Percentage Discount
            if (promoType === 'DISCOUNT' || promoType === 'PERCENTAGE' || promoType === 'PERCENTAGE_DISCOUNT' || promoType === 'PERCENT') {
                const percent = Number(promo.discountPercent || 0);
                if (percent > 0) {
                    for (const item of matchingItems) {
                        const itemGross = Number(item.quantity || 0) * Number(item.price || 0);
                        promoDiscount += addLine(item, (itemGross * percent) / 100);
                    }
                }
            }

            // 2. Fixed Amount Discount
            if (promoType === 'FIXED' || promoType === 'FIXED_DISCOUNT' || promoType === 'FIXED_AMOUNT_DISCOUNT' || promoType === 'FIXED_AMOUNT') {
                const fixedAmt = Number(promo.discountAmount || 0);
                if (fixedAmt > 0) {
                    const total = Math.min(fixedAmt, matchingGross);
                    // Distribute fixed discount proportionally across matching items
                    for (const item of matchingItems) {
                        const itemGross = Number(item.quantity || 0) * Number(item.price || 0);
                        const ratio = matchingGross > 0 ? itemGross / matchingGross : 0;
                        promoDiscount += addLine(item, total * ratio);
                    }
                }
            }

            // 3. Buy X Get Y (BOGO)
            if ((promoType === 'BOGO' || promoType === 'BUY_X_GET_Y' || promoType === 'FREE_GOODS') && minQty > 0) {
                const freeQtyPerSet = Number(promo.freeQuantity || 1);
                const sets = Math.floor(matchingQty / minQty);
                if (sets > 0) {
                    const totalFreeQty = sets * freeQtyPerSet;
                    const freeProdId = promo.freeProductId || matchingItems[0].productId;
                    const freeItemUnitPrice = matchingItems.find((i) => i.productId === freeProdId)?.price ?? matchingItems[0].price;

                    const freeVal = roundCurrency(totalFreeQty * freeItemUnitPrice);
                    // Free goods are extra units at no charge, not a reduction of the paid lines.
                    promoFree.push({
                        productId: freeProdId,
                        quantity: totalFreeQty,
                        unitPrice: freeItemUnitPrice,
                        totalValue: freeVal,
                    });
                }
            }

            const cfg = normalizeRuleConfig((promo as any).ruleConfig);

            // 4. Volume / slab discount: the highest tier reached gives a percentage on every matching line
            if ((promoType === 'SLAB' || promoType === 'SLAB_DISCOUNT' || promoType === 'VOLUME' || promoType === 'VOLUME_DISCOUNT' || promoType === 'TIERED') && cfg.tiers.length) {
                const measure = cfg.basis === 'AMOUNT' ? matchingGross : matchingQty;
                const reached = cfg.tiers.filter((t) => measure >= t.min);
                const tier = reached[reached.length - 1];
                if (tier) {
                    for (const item of matchingItems) {
                        const itemGross = Number(item.quantity || 0) * Number(item.price || 0);
                        promoDiscount += addLine(item, (itemGross * tier.discountPercent) / 100);
                    }
                }
            }

            // 5. Bundle price: each complete set of the bundle products costs bundlePrice
            if ((promoType === 'BUNDLE' || promoType === 'BUNDLE_PRICE') && cfg.bundleItems.length && cfg.bundlePrice !== null) {
                const parts = cfg.bundleItems.map((bi) => {
                    const ls = cartItems.filter((i) => i.productId === bi.productId);
                    const units = ls.reduce((s2, i) => s2 + Number(i.quantity || 0), 0);
                    return { ...bi, lines: ls, units, unitPrice: ls.length ? Number(ls[0].price) : 0 };
                });
                const sets = Math.min(...parts.map((pt) => Math.floor(pt.units / pt.quantity)));
                const setValue = parts.reduce((s2, pt) => s2 + pt.quantity * pt.unitPrice, 0);
                const total = sets > 0 ? Math.max(0, sets * (setValue - cfg.bundlePrice)) : 0;
                if (total > 0 && setValue > 0) {
                    for (const pt of parts) {
                        let share = (total * (pt.quantity * pt.unitPrice)) / setValue;
                        for (const l of pt.lines) {
                            if (share <= 0) break;
                            const got = addLine(l, share);
                            promoDiscount += got;
                            share = roundCurrency(share - got);
                        }
                    }
                }
            }

            promoDiscount = roundCurrency(promoDiscount);

            if (promoDiscount > 0 || promoFree.length > 0) {
                freeBonusItems.push(...promoFree);
                appliedPromotions.push({
                    id: promo.id,
                    name: promo.name,
                    type: promo.type,
                    discount: promoDiscount,
                    freeItems: promoFree.length > 0 ? promoFree : undefined,
                });
            }
        }

        totalDiscount = roundCurrency(Object.values(lineDiscounts).reduce((sum, v) => sum + v, 0));

        return {
            totalDiscount,
            appliedPromotions,
            lineDiscounts,
            freeBonusItems,
        };
    }
}
