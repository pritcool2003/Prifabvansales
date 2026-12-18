import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';

export default class StockCount extends Model {
  static table = 'stock_counts';

  @field('settlement_id') settlementId?: string;
  @field('product_id') productId!: string;
  @field('product_name') productName?: string;
  @field('expected_qty') expectedQty!: number;
  @field('actual_qty') actualQty!: number;
  @field('variance') variance!: number;
  @field('notes') notes?: string;
  @readonly @date('created_at') createdAt!: Date;
}
