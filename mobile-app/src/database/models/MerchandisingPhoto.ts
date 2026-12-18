import { Model } from '@nozbe/watermelondb';
import { field, date, relation } from '@nozbe/watermelondb/decorators';

export default class MerchandisingPhoto extends Model {
    static table = 'merchandising_photos';
    static associations = {
        merchandising_visits: { type: 'belongs_to' as const, key: 'visit_id' },
    };

    @field('visit_id') visitId;
    @field('photo_url') photoUrl;
    @field('photo_type') photoType;
    @field('tags') tags;
    @date('created_at') createdAt;

    @relation('merchandising_visits', 'visit_id') visit;
}
