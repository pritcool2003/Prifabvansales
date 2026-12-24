import { database } from '../database';
import Promotion from '../database/models/Promotion';
import { Q } from '@nozbe/watermelondb';

export class PromotionRepository {
    private collection = database.get<Promotion>('promotions');

    async getAll(): Promise<Promotion[]> {
        return await this.collection.query().fetch();
    }

    async getActivePromotions(): Promise<Promotion[]> {
        const now = Date.now();
        return await this.collection.query(
            Q.where('is_active', true),
            Q.where('start_date', Q.lte(now)),
            Q.where('end_date', Q.gte(now)),
            Q.sortBy('priority', Q.desc)
        ).fetch();
    }

    async syncFromServer(serverData: any[]): Promise<void> {
        if (!Array.isArray(serverData)) return;

        await database.write(async () => {
            const batch: any[] = [];
            const existingRecords = await this.collection.query().fetch();

            // Map existing records by name & type or server ID to prevent duplicates
            const existingMap = new Map<string, Promotion>();
            for (const record of existingRecords) {
                const key = `${record.name}_${record.type}_${record.startDate ? record.startDate.getTime() : 0}`;
                existingMap.set(key, record);
                if ((record as any).serverId) {
                    existingMap.set((record as any).serverId, record);
                }
            }

            for (const item of serverData) {
                const name = item.name || '';
                const type = item.type || 'DISCOUNT';
                const startDate = item.startDate || item.start_date ? new Date(item.startDate || item.start_date) : new Date(0);
                const endDate = item.endDate || item.end_date ? new Date(item.endDate || item.end_date) : new Date(8640000000000000);
                const isActive = item.isActive !== false && item.is_active !== false;
                const priority = Number(item.priority || 0);

                const minQty = item.minQty ?? item.min_qty ?? undefined;
                const minAmount = item.minAmount ?? item.min_amount ?? item.minOrderValue ?? item.min_order_value ?? undefined;

                const productIds = item.productIds || item.product_ids || [];
                const categoryIds = item.categoryIds || item.category_ids || [];
                const customerIds = item.customerIds || item.customer_ids || [];

                const discountPercent = item.discountPercent ?? item.discount_percent ?? (type === 'PERCENTAGE' ? Number(item.value || 0) : undefined);
                const discountAmount = item.discountAmount ?? item.discount_amount ?? (type === 'FIXED' || type === 'FIXED_DISCOUNT' ? Number(item.value || 0) : undefined);

                const freeProductId = item.freeProductId || item.free_product_id || undefined;
                const freeQuantity = item.freeQuantity ?? item.free_quantity ?? undefined;
                const ruleConfig = item.ruleConfig ?? item.rule_config ?? null;

                const key = `${name}_${type}_${startDate.getTime()}`;
                const existing = existingMap.get(item.id) || existingMap.get(key);

                if (existing) {
                    batch.push(
                        existing.prepareUpdate((record) => {
                            record.name = name;
                            record.type = type;
                            record.startDate = startDate;
                            record.endDate = endDate;
                            record.isActive = isActive;
                            record.priority = priority;
                            record.minQty = minQty;
                            record.minAmount = minAmount;
                            record.productIds = Array.isArray(productIds) ? productIds : [];
                            record.categoryIds = Array.isArray(categoryIds) ? categoryIds : [];
                            record.customerIds = Array.isArray(customerIds) ? customerIds : [];
                            record.discountPercent = discountPercent;
                            record.discountAmount = discountAmount;
                            record.freeProductId = freeProductId;
                            record.freeQuantity = freeQuantity;
                            record.ruleConfig = ruleConfig && typeof ruleConfig === 'object' ? ruleConfig : null;
                        })
                    );
                } else {
                    batch.push(
                        this.collection.prepareCreate((record) => {
                            record.name = name;
                            record.type = type;
                            record.startDate = startDate;
                            record.endDate = endDate;
                            record.isActive = isActive;
                            record.priority = priority;
                            record.minQty = minQty;
                            record.minAmount = minAmount;
                            record.productIds = Array.isArray(productIds) ? productIds : [];
                            record.categoryIds = Array.isArray(categoryIds) ? categoryIds : [];
                            record.customerIds = Array.isArray(customerIds) ? customerIds : [];
                            record.discountPercent = discountPercent;
                            record.discountAmount = discountAmount;
                            record.freeProductId = freeProductId;
                            record.freeQuantity = freeQuantity;
                            record.ruleConfig = ruleConfig && typeof ruleConfig === 'object' ? ruleConfig : null;
                        })
                    );
                }
            }

            if (batch.length > 0) {
                await database.batch(...batch);
            }
        });
    }
}
