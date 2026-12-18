import { Model } from '@nozbe/watermelondb';
import { field, date, children, relation } from '@nozbe/watermelondb/decorators';

export default class LoadRequest extends Model {
    static table = 'load_requests';
    static associations = {
        load_request_items: { type: 'has_many' as const, foreignKey: 'load_request_id' },
    };

    @field('salesman_id') salesmanId;
    @field('van_id') vanId;
    @field('status') status;
    @date('created_at') createdAt;

    @children('load_request_items') items;
}
