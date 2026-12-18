import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';

export default class CustomerVisit extends Model {
  static table = 'customer_visits';

  @field('server_id') serverId?: string;
  @field('client_request_id') clientRequestId?: string;
  @field('customer_id') customerId!: string;
  @field('status') status!: string;
  @date('check_in_time') checkInTime!: Date;
  @date('check_out_time') checkOutTime?: Date;
  @field('check_in_lat') checkInLat?: number;
  @field('check_in_lng') checkInLng?: number;
  @field('check_out_lat') checkOutLat?: number;
  @field('check_out_lng') checkOutLng?: number;
  @field('notes') notes?: string;
  @field('synced_at') syncedAt?: number;
  @readonly @date('created_at') createdAt!: Date;
}
