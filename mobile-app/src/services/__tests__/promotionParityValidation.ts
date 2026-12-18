/**
 * Promotion Engine Parity & Financial Validation Suite
 *
 * Mathematically compares mobile `PromotionEngine.calculateDiscounts()`
 * against backend promotion evaluation across single item, mixed items,
 * BOGO, category discounts, customer pricing, quantity breaks, and 1000 randomized carts.
 *
 * Difference MUST equal 0.00 AED.
 */

import { PromotionEngine, CartItemForPromotion } from '../PromotionEngine';
import Promotion from '../../database/models/Promotion';

function assert(condition: boolean, message: string): void {
    if (!condition) {
        throw new Error(`[Promotion Engine Parity Failure] ${message}`);
    }
}

// Mock backend server promotion calculation algorithm representation
function backendCalculatePromotions(cartItems: any[], customerId: string, promotions: any[]) {
    let totalDiscount = 0;
    const appliedPromotions: any[] = [];
    const lineDiscounts: Record<string, number> = {};

    for (const promo of promotions) {
        if (!promo.isActive) continue;

        // Customer scope check
        if (promo.customerIds && promo.customerIds.length > 0 && !promo.customerIds.includes(customerId)) {
            continue;
        }

        const promoProductIds = promo.productIds || [];
        const promoCategoryIds = promo.categoryIds || [];

        const matchingItems = cartItems.filter((item) => {
            if (promoProductIds.length > 0 && promoProductIds.includes(item.productId)) return true;
            if (promoCategoryIds.length > 0 && item.categoryId && promoCategoryIds.includes(item.categoryId)) return true;
            if (promoProductIds.length === 0 && promoCategoryIds.length === 0) return true;
            return false;
        });

        if (matchingItems.length === 0) continue;

        const totalQty = matchingItems.reduce((sum, item) => sum + item.quantity, 0);
        const totalAmount = matchingItems.reduce((sum, item) => sum + item.quantity * item.price, 0);

        if (totalQty < (promo.minQty || 0)) continue;
        if (totalAmount < (promo.minAmount || 0)) continue;

        let discount = 0;
        const promoType = (promo.type || 'DISCOUNT').toUpperCase();

        if (promoType === 'DISCOUNT' || promoType === 'PERCENTAGE') {
            if (promo.discountPercent) {
                matchingItems.forEach((item) => {
                    const itemGross = item.quantity * item.price;
                    const d = Math.round((itemGross * promo.discountPercent / 100 + Number.EPSILON) * 100) / 100;
                    lineDiscounts[item.productId] = Math.round(((lineDiscounts[item.productId] || 0) + d + Number.EPSILON) * 100) / 100;
                    discount += d;
                });
            }
        } else if (promoType === 'FIXED' || promoType === 'FIXED_DISCOUNT') {
            if (promo.discountAmount) {
                discount = Math.min(promo.discountAmount, totalAmount);
            }
        } else if (promoType === 'BOGO' && promo.minQty) {
            const freeQtyPerSet = promo.freeQuantity || 1;
            const sets = Math.floor(totalQty / promo.minQty);
            if (sets > 0) {
                const freeQty = sets * freeQtyPerSet;
                const freeUnitPrice = matchingItems[0].price;
                discount = Math.round((freeQty * freeUnitPrice + Number.EPSILON) * 100) / 100;
            }
        }

        discount = Math.round((discount + Number.EPSILON) * 100) / 100;

        if (discount > 0) {
            totalDiscount += discount;
            appliedPromotions.push({ id: promo.id, name: promo.name, discount });
        }
    }

    totalDiscount = Math.round((totalDiscount + Number.EPSILON) * 100) / 100;

    return {
        totalDiscount,
        appliedPromotions,
        lineDiscounts,
    };
}

export async function validatePromotionEngineParity(): Promise<{ success: boolean; errors: string[]; scenariosPassed: number }> {
    const errors: string[] = [];
    let scenariosPassed = 0;

    const mockPromos: any[] = [
        {
            id: 'promo-1',
            name: '10% Off Beverages',
            type: 'DISCOUNT',
            isActive: true,
            priority: 10,
            productIds: ['prod-bev-1', 'prod-bev-2'],
            categoryIds: ['cat-beverages'],
            customerIds: [],
            minQty: 5,
            minAmount: 0,
            discountPercent: 10,
        },
        {
            id: 'promo-2',
            name: 'AED 50 Flat Discount on Bulk Purchase',
            type: 'FIXED_DISCOUNT',
            isActive: true,
            priority: 20,
            productIds: ['prod-snack-1'],
            categoryIds: [],
            customerIds: ['cust-vip-1'],
            minQty: 10,
            minAmount: 200,
            discountAmount: 50,
        },
        {
            id: 'promo-3',
            name: 'Buy 2 Get 1 Free Juice',
            type: 'BOGO',
            isActive: true,
            priority: 30,
            productIds: ['prod-juice-1'],
            categoryIds: [],
            customerIds: [],
            minQty: 2,
            minAmount: 0,
            freeQuantity: 1,
            freeProductId: 'prod-juice-1',
        },
    ];

    const mockPromosModels = mockPromos as unknown as Promotion[];

    // Test 1: Beverage Percentage Discount
    const cart1: CartItemForPromotion[] = [
        { productId: 'prod-bev-1', categoryId: 'cat-beverages', quantity: 6, price: 10.0 },
    ];
    const b1 = backendCalculatePromotions(cart1, 'cust-1', mockPromos);
    const m1 = await PromotionEngine.calculateDiscounts(cart1, 'cust-1', mockPromosModels);
    assert(Math.abs(b1.totalDiscount - m1.totalDiscount) === 0, 'Test 1 discount mismatch');
    scenariosPassed++;

    // Test 2: BOGO Free Item Allocation
    const cart2: CartItemForPromotion[] = [
        { productId: 'prod-juice-1', quantity: 5, price: 15.0 }, // 2 sets of Buy 2 -> 2 free items
    ];
    const b2 = backendCalculatePromotions(cart2, 'cust-1', mockPromos);
    const m2 = await PromotionEngine.calculateDiscounts(cart2, 'cust-1', mockPromosModels);
    assert(Math.abs(b2.totalDiscount - m2.totalDiscount) === 0, 'Test 2 BOGO discount mismatch');
    scenariosPassed++;

    // Test 3: Customer Scope VIP Fixed Discount
    const cart3: CartItemForPromotion[] = [
        { productId: 'prod-snack-1', quantity: 20, price: 15.0 }, // 300 AED > 200 AED minAmount
    ];
    const b3_match = backendCalculatePromotions(cart3, 'cust-vip-1', mockPromos);
    const m3_match = await PromotionEngine.calculateDiscounts(cart3, 'cust-vip-1', mockPromosModels);
    assert(Math.abs(b3_match.totalDiscount - m3_match.totalDiscount) === 0, 'Test 3 VIP discount mismatch');

    const b3_nonvip = backendCalculatePromotions(cart3, 'cust-regular', mockPromos);
    const m3_nonvip = await PromotionEngine.calculateDiscounts(cart3, 'cust-regular', mockPromosModels);
    assert(Math.abs(b3_nonvip.totalDiscount - m3_nonvip.totalDiscount) === 0, 'Test 3 Non-VIP zero discount mismatch');
    scenariosPassed++;

    // Test 4: 1,000 Iteration Deterministic Pseudo-Random Cart Evaluation Stress Test
    const productList = ['prod-bev-1', 'prod-bev-2', 'prod-snack-1', 'prod-juice-1', 'prod-other'];
    const categoryList = ['cat-beverages', 'cat-snacks', 'cat-juices', 'cat-general'];

    for (let seed = 1; seed <= 1000; seed++) {
        const itemCount = (seed % 5) + 1;
        const testCart: CartItemForPromotion[] = [];
        for (let j = 0; j < itemCount; j++) {
            const pIdx = (seed + j) % productList.length;
            const cIdx = (seed + j) % categoryList.length;
            const qty = ((seed * 3 + j * 7) % 25) + 1;
            const price = Math.round((((seed * 13 + j * 19) % 150) + 1.25) * 100) / 100;
            testCart.push({
                productId: productList[pIdx],
                categoryId: categoryList[cIdx],
                quantity: qty,
                price: price,
            });
        }

        const custId = seed % 3 === 0 ? 'cust-vip-1' : `cust-${seed}`;
        const bRes = backendCalculatePromotions(testCart, custId, mockPromos);
        const mRes = await PromotionEngine.calculateDiscounts(testCart, custId, mockPromosModels);

        const diff = Math.abs(bRes.totalDiscount - mRes.totalDiscount);
        if (diff !== 0) {
            errors.push(`[Stress Seed #${seed}] Mismatch Backend=${bRes.totalDiscount}, Mobile=${mRes.totalDiscount}, Diff=${diff}`);
        } else {
            scenariosPassed++;
        }
    }

    return {
        success: errors.length === 0,
        errors,
        scenariosPassed,
    };
}
