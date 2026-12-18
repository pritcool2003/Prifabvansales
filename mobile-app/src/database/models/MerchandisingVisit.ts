import { Model } from '@nozbe/watermelondb';
import { field, date, children, relation } from '@nozbe/watermelondb/decorators';

export default class MerchandisingVisit extends Model {
    static table = 'merchandising_visits';
    static associations = {
        merchandising_photos: { type: 'has_many' as const, foreignKey: 'visit_id' },
        customers: { type: 'belongs_to' as const, key: 'customer_id' },
    };

    @field('user_id') userId;
    @field('customer_id') customerId;
    @date('visit_date') visitDate;
    @field('notes') notes;
    @field('compliance_score') complianceScore;
    @date('created_at') createdAt;
    @date('updated_at') updatedAt;

    @children('merchandising_photos') photos;
    @relation('customers', 'customer_id') customer;
}
