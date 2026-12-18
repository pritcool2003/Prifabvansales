import { Model } from '@nozbe/watermelondb';
import { field, date, relation } from '@nozbe/watermelondb/decorators';

export default class Invoice extends Model {
    static table = 'invoices';
    static associations = {
        orders: { type: 'belongs_to' as const, key: 'order_id' },
    };

    @field('order_id') orderId;
    @field('invoice_no') invoiceNo;
    @field('grand_total') grandTotal;
    @field('status') status;
    @field('qr_code') qrCode;
    @field('submission_status') submissionStatus;
    @date('created_at') createdAt;

    @relation('orders', 'order_id') order;
}
