import { Model } from '@nozbe/watermelondb';
import { field, date, readonly } from '@nozbe/watermelondb/decorators';

export class CustomerPricing extends Model {
    static table = 'customer_pricing';

    @field('server_id') serverId!: string;
    @field('customer_id') customerId!: string;
    @field('product_id') productId!: string;
    @field('special_price') specialPrice!: number;
    @date('effective_date') effectiveDate?: Date;
    @date('expiry_date') expiryDate?: Date;
    @field('is_active') isActive!: boolean;
    @field('synced_at') syncedAt?: number;
    @readonly @date('created_at') createdAt!: Date;
    @readonly @date('updated_at') updatedAt!: Date;
}
export default CustomerPricing;
