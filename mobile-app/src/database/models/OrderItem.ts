import { Model } from '@nozbe/watermelondb';
import { field, date, readonly } from '@nozbe/watermelondb/decorators';

export class OrderItem extends Model {
    static table = 'order_items';

    @field('server_id') serverId!: string;
    @field('order_id') orderId!: string;
    @field('product_id') productId!: string;
    @field('quantity') quantity!: number;
    @field('unit_price') unitPrice!: number;
    @field('total_price') totalPrice!: number;
    @field('synced_at') syncedAt?: number;
    @readonly @date('created_at') createdAt!: Date;
}
