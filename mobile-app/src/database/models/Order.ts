import { Model, Query } from '@nozbe/watermelondb';
import { field, date, readonly, children } from '@nozbe/watermelondb/decorators';
import { OrderItem } from './OrderItem';

export class Order extends Model {
    static table = 'orders';
    static associations = {
        order_items: { type: 'has_many' as const, foreignKey: 'order_id' },
    };

    @field('server_id') serverId!: string;
    @field('client_request_id') clientRequestId?: string;
    @field('customer_id') customerId!: string;
    @field('order_number') orderNumber!: string;
    @date('order_date') orderDate!: Date;
    @field('total_amount') totalAmount!: number;
    @field('status') status!: string;
    @field('payment_status') paymentStatus!: string;
    @field('total_discount_amount') totalDiscountAmount!: number;
    @date('delivery_date_planned') deliveryDatePlanned?: Date;
    @field('notes') notes?: string;
    @field('salesman_id') salesmanId?: string;
    @field('synced_at') syncedAt?: number;
    @readonly @date('created_at') createdAt!: Date;
    @readonly @date('updated_at') updatedAt!: Date;

    @children('order_items') orderItems!: Query<OrderItem>;
}
