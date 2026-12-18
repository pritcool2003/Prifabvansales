import { Q } from '@nozbe/watermelondb';
import { database } from '../database';
import Promotion from '../database/models/Promotion';
import { roundCurrency } from '../utils/vatCalculator';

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

        // Filter active & valid dates
        const activePromos = promotions.filter((promo) => {
            if (promo.isActive === false) return false;
            if (promo.startDate && promo.startDate.getTime() > now) return false;
            if (promo.endDate && promo.endDate.getTime() < now) return false;
            return true;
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
            // Check customer scope
            const customerIds = promo.customerIds as string[] | undefined;
            if (customerIds && customerIds.length > 0 && customerId) {
                const matchesCustomer = customerIds.includes(customerId);
                if (!matchesCustomer) continue;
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
            if (promoType === 'DISCOUNT' || promoType === 'PERCENTAGE') {
                const percent = Number(promo.discountPercent || 0);
                if (percent > 0) {
                    for (const item of matchingItems) {
                        const itemGross = Number(item.quantity || 0) * Number(item.price || 0);
                        promoDiscount += addLine(item, (itemGross * percent) / 100);
                    }
                }
            }

            // 2. Fixed Amount Discount
            if (promoType === 'FIXED' || promoType === 'FIXED_DISCOUNT') {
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
            if (promoType === 'BOGO' && minQty > 0) {
                const freeQtyPerSet = Number(promo.freeQuantity || 1);
                const sets = Math.floor(matchingQty / minQty);
                if (sets > 0) {
                    const totalFreeQty = sets * freeQtyPerSet;
                    const freeProdId = promo.freeProductId || matchingItems[0].productId;
                    const freeItemUnitPrice = matchingItems.find((i) => i.productId === freeProdId)?.price || matchingItems[0].price;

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
