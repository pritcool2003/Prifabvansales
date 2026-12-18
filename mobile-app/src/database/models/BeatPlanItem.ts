import { Model } from '@nozbe/watermelondb';
import { field, relation } from '@nozbe/watermelondb/decorators';

export default class BeatPlanItem extends Model {
    static table = 'beat_plan_items';
    static associations = {
        beat_plans: { type: 'belongs_to' as const, key: 'beat_plan_id' },
        customers: { type: 'belongs_to' as const, key: 'customer_id' },
    };

    @field('beat_plan_id') beatPlanId;
    @field('customer_id') customerId;
    @field('sequence') sequence;
    @field('is_mandatory') isMandatory;
    @field('status') status;

    @relation('beat_plans', 'beat_plan_id') beatPlan;
    @relation('customers', 'customer_id') customer;
}
