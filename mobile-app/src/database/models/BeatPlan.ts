import { Model } from '@nozbe/watermelondb';
import { field, date, children, relation } from '@nozbe/watermelondb/decorators';

export default class BeatPlan extends Model {
    static table = 'beat_plans';
    static associations = {
        beat_plan_items: { type: 'has_many' as const, foreignKey: 'beat_plan_id' },
    };

    @field('salesman_id') salesmanId;
    @date('date') date;
    @field('status') status;
    @date('created_at') createdAt;

    @children('beat_plan_items') items;
}
