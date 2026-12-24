import { Model } from '@nozbe/watermelondb';
import { field, date, json } from '@nozbe/watermelondb/decorators';

export default class Promotion extends Model {
    static table = 'promotions';

    @field('name') name;
    @field('type') type;
    @date('start_date') startDate;
    @date('end_date') endDate;
    @field('is_active') isActive;
    @field('priority') priority;

    // Rules
    @field('min_qty') minQty;
    @field('min_amount') minAmount;

    // Scope
    @json('product_ids', (raw) => raw) productIds;
    @json('category_ids', (raw) => raw) categoryIds;
    @json('customer_ids', (raw) => raw) customerIds;

    // Reward
    @field('discount_percent') discountPercent;
    @field('discount_amount') discountAmount;
    @field('free_product_id') freeProductId;
    @field('free_quantity') freeQuantity;

    // SLAB: { basis, tiers: [{ min, discountPercent }] }; BUNDLE: { bundleItems: [{ productId, quantity }], bundlePrice }
    @json('rule_config', (raw) => raw) ruleConfig;
}
