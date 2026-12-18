import { Model } from '@nozbe/watermelondb';
import { field, date, readonly } from '@nozbe/watermelondb/decorators';

export class Product extends Model {
    static table = 'products';

    @field('server_id') serverId!: string;
    @field('name') name!: string;
    @field('description') description?: string;
    @field('category_id') categoryId?: string;
    @field('price') price!: number;
    @field('cost') cost!: number;
    @field('stock_quantity') stockQuantity!: number;
    @field('min_stock_level') minStockLevel!: number;
    @field('barcode') barcode?: string;
    @field('sku') sku?: string;
    @field('status') status!: string;
    @field('vat_class') vatClass!: string;
    @field('synced_at') syncedAt?: number;
    @readonly @date('created_at') createdAt!: Date;
    @readonly @date('updated_at') updatedAt!: Date;
}
