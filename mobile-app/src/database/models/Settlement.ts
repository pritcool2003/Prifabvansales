import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';

export default class Settlement extends Model {
  static table = 'settlements';

  @field('server_id') serverId?: string;
  @field('client_request_id') clientRequestId?: string;
  @field('business_date') businessDate!: string;
  @field('status') status!: string;
  @field('expected_cash') expectedCash!: number;
  @field('actual_cash') actualCash!: number;
  @field('cash_variance') cashVariance!: number;
  @field('notes') notes?: string;
  @field('payload') payload!: string;
  @field('synced_at') syncedAt?: number;
  @readonly @date('created_at') createdAt!: Date;
}
