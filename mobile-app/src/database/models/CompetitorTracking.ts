import { Model } from '@nozbe/watermelondb';
import { field, relation } from '@nozbe/watermelondb/decorators';

export default class CompetitorTracking extends Model {
    static table = 'competitor_tracking';
    static associations = {
        merchandising_visits: { type: 'belongs_to' as const, key: 'visit_id' },
    };

    @field('visit_id') visitId;
    @field('brand_name') brandName;
    @field('product_name') productName;
    @field('price') price;
    @field('is_promo') isPromo;
    @field('promo_desc') promoDesc;
    @field('stock_status') stockStatus;
    @field('notes') notes;

    @relation('merchandising_visits', 'visit_id') visit;
}
