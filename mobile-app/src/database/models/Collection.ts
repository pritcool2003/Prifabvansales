import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';

export default class Collection extends Model {
  static table = 'collections';

  @field('server_id') serverId?: string;
  @field('client_request_id') clientRequestId?: string;
  @field('customer_id') customerId!: string;
  @field('invoice_id') invoiceId!: string;
  @field('method') method!: string;
  @field('amount') amount!: number;
  @field('ref_no') refNo?: string;
  @field('receipt_no') receiptNo?: string;
  @field('status') status!: string;
  @field('notes') notes?: string;
  @date('collected_at') collectedAt!: Date;
  @field('synced_at') syncedAt?: number;
  @readonly @date('created_at') createdAt!: Date;
}
