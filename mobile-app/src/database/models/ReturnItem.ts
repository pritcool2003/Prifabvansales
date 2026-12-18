import { Model } from '@nozbe/watermelondb';
import { field, relation } from '@nozbe/watermelondb/decorators';

export default class ReturnItem extends Model {
    static table = 'return_items';
    static associations = {
        sales_returns: { type: 'belongs_to' as const, key: 'return_id' },
        products: { type: 'belongs_to' as const, key: 'product_id' },
    };

    @field('return_id') returnId;
    @field('product_id') productId;
    @field('quantity') quantity;
    @field('reason') reason;
    @field('condition') condition;
    @field('price') price;
    @field('total') total;

    @relation('sales_returns', 'return_id') returnRequest;
    @relation('products', 'product_id') product;
}
