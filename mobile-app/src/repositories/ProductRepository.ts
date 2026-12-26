import { database } from '../database';
import { Product } from '../database/models/Product';
import { Q } from '@nozbe/watermelondb';

export class ProductRepository {
    private collection = database.get<Product>('products');

    async getAll() {
        return await this.collection.query().fetch();
    }

    async getById(id: string) {
        return await this.collection.find(id);
    }

    async getByServerId(serverId: string) {
        const results = await this.collection.query(Q.where('server_id', serverId)).fetch();
        return results[0] || null;
    }

    async create(data: Partial<Product>) {
        return await database.write(async () => {
            return await this.collection.create((product) => {
                product.serverId = data.serverId || '';
                product.name = data.name || '';
                product.price = data.price || 0;
                product.cost = data.cost || 0;
                product.stockQuantity = data.stockQuantity || 0;
                product.minStockLevel = data.minStockLevel || 0;
                product.status = data.status || 'active';
                product.vatClass = data.vatClass || 'STANDARD5';
                if (data.description) product.description = data.description;
                if (data.categoryId) product.categoryId = data.categoryId;
                if (data.barcode) product.barcode = data.barcode;
                if (data.sku) product.sku = data.sku;
            });
        });
    }

    async update(id: string, data: Partial<Product>) {
        return await database.write(async () => {
            const product = await this.collection.find(id);
            return await product.update((p) => {
                if (data.name !== undefined) p.name = data.name;
                if (data.price !== undefined) p.price = data.price;
                if (data.cost !== undefined) p.cost = data.cost;
                if (data.stockQuantity !== undefined) p.stockQuantity = data.stockQuantity;
                if (data.status !== undefined) p.status = data.status;
                // Update other fields as needed
            });
        });
    }

    async delete(id: string) {
        return await database.write(async () => {
            const product = await this.collection.find(id);
            await product.markAsDeleted();
        });
    }

    async reserveStock(items: Array<{ productId: string; quantity: number }>) {
        return await database.write(async () => {
            const updates: any[] = [];
            for (const item of items) {
                const product = await this.collection.find(item.productId).catch(() => null);
                if (!product) continue;
                updates.push(
                    product.prepareUpdate((record) => {
                        record.stockQuantity = Math.max(0, (record.stockQuantity || 0) - item.quantity);
                    })
                );
            }
            if (updates.length > 0) await database.batch(...updates);
        });
    }

    async syncFromServer(serverData: any[]) {
        return await database.write(async () => {
            const batch: any[] = [];
            const existingRecords = await this.collection.query().fetch();
            const existingByServerId = new Map<string, Product>();
            for (const record of existingRecords) {
                if (record.serverId) {
                    existingByServerId.set(record.serverId, record);
                }
            }

            for (const item of serverData) {
                const existing = existingByServerId.get(item.id);

                if (existing) {
                    // Update existing
                    batch.push(
                        existing.prepareUpdate((product) => {
                            product.name = item.name;
                            product.price = parseFloat(item.price);
                            product.cost = parseFloat(item.cost);
                            product.stockQuantity = item.stock_quantity ?? item.stockQuantity ?? 0;
                            product.minStockLevel = item.min_stock_level ?? item.minStockLevel ?? product.minStockLevel ?? 0;
                            product.status = item.status;
                            if (item.vat_class || item.vatClass) product.vatClass = item.vat_class || item.vatClass;
                            if (item.description !== undefined) product.description = item.description || '';
                            if (item.category_id || item.categoryId) product.categoryId = item.category_id || item.categoryId;
                            if (item.barcode !== undefined) product.barcode = item.barcode || '';
                            if (item.sku !== undefined) product.sku = item.sku || '';
                            product.syncedAt = Date.now();
                            // Map other fields
                        })
                    );
                } else {
                    // Create new
                    batch.push(
                        this.collection.prepareCreate((product) => {
                            product.serverId = item.id;
                            product.name = item.name;
                            product.price = parseFloat(item.price);
                            product.cost = parseFloat(item.cost);
                            product.stockQuantity = item.stock_quantity ?? item.stockQuantity ?? 0;
                            product.minStockLevel = item.min_stock_level || item.minStockLevel || 0;
                            product.status = item.status || 'active';
                            product.vatClass = item.vat_class || item.vatClass || 'STANDARD5';
                            product.syncedAt = Date.now();
                            if (item.description) product.description = item.description;
                            if (item.category_id || item.categoryId) product.categoryId = item.category_id || item.categoryId;
                            if (item.barcode) product.barcode = item.barcode;
                            if (item.sku) product.sku = item.sku;
                        })
                    );
                }
            }

            await database.batch(...batch);
        });
    }
}
