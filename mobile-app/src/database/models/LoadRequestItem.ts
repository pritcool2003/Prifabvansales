import { Model } from '@nozbe/watermelondb';
import { field, relation } from '@nozbe/watermelondb/decorators';

export default class LoadRequestItem extends Model {
    static table = 'load_request_items';
    static associations = {
        load_requests: { type: 'belongs_to' as const, key: 'load_request_id' },
        products: { type: 'belongs_to' as const, key: 'product_id' },
    };

    @field('load_request_id') loadRequestId;
    @field('product_id') productId;
    @field('quantity') quantity;

    @relation('load_requests', 'load_request_id') loadRequest;
    @relation('products', 'product_id') product;
}
