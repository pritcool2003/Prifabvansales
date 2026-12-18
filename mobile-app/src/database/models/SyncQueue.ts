import { Model } from '@nozbe/watermelondb';
import { field, date, readonly } from '@nozbe/watermelondb/decorators';

export class SyncQueue extends Model {
    static table = 'sync_queue';

    @field('table_name') tableName!: string;
    @field('record_id') recordId!: string;
    @field('client_request_id') clientRequestId?: string;
    @field('action') action!: 'create' | 'update' | 'delete';
    @field('payload') payload!: string; // JSON stringified
    @field('status') status!: 'pending' | 'syncing' | 'synced' | 'failed' | 'conflict';
    @field('retry_count') retryCount!: number;
    @field('next_retry_at') nextRetryAt?: number;
    @field('last_attempt_at') lastAttemptAt?: number;
    @field('error_message') errorMessage?: string;
    @readonly @date('created_at') createdAt!: Date;
}
