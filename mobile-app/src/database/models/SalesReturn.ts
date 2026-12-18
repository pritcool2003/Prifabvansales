import { Model } from '@nozbe/watermelondb';
import { field, date, children, relation } from '@nozbe/watermelondb/decorators';

export default class SalesReturn extends Model {
    static table = 'sales_returns';
    static associations = {
        return_items: { type: 'has_many' as const, foreignKey: 'return_id' },
        customers: { type: 'belongs_to' as const, key: 'customer_id' },
    };

    @field('server_id') serverId;
    @field('client_request_id') clientRequestId;
    @field('customer_id') customerId;
    @field('order_id') orderId;
    @field('invoice_id') invoiceId;
    @field('reason') reason;
    @field('photo_url') photoUrl;
    @field('status') status;
    @field('total_amount') totalAmount;
    @field('notes') notes;
    @field('synced_at') syncedAt;
    @date('created_at') createdAt;

    @children('return_items') items;
    @relation('customers', 'customer_id') customer;
}
