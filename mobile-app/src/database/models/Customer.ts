import { Model } from '@nozbe/watermelondb';
import { field, date, readonly } from '@nozbe/watermelondb/decorators';

export class Customer extends Model {
    static table = 'customers';

    @field('server_id') serverId!: string;
    @field('name') name!: string;
    @field('email') email?: string;
    @field('phone') phone?: string;
    @field('address') address?: string;
    @field('city') city?: string;
    @field('postal_code') postalCode?: string;
    @field('credit_limit') creditLimit!: number;
    @field('current_balance') currentBalance!: number;
    @field('status') status!: string;
    @field('trn') trn?: string;
    @field('emirate') emirate!: string;
    @field('credit_days') creditDays?: number;
    @field('is_blocked') isBlocked?: boolean;
    @field('synced_at') syncedAt?: number;
    @readonly @date('created_at') createdAt!: Date;
    @readonly @date('updated_at') updatedAt!: Date;
}
