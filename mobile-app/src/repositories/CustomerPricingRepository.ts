import { database } from '../database';
import CustomerPricing from '../database/models/CustomerPricing';
import { Q } from '@nozbe/watermelondb';

export class CustomerPricingRepository {
    private collection = database.get<CustomerPricing>('customer_pricing');

    async getAll(): Promise<CustomerPricing[]> {
        return await this.collection.query().fetch();
    }

    async getByCustomerId(customerId: string): Promise<CustomerPricing[]> {
        if (!customerId) return [];
        return await this.collection.query(
            Q.where('customer_id', customerId),
            Q.where('is_active', true)
        ).fetch();
    }

    async getPricingMapForCustomer(customerId: string): Promise<Record<string, number>> {
        if (!customerId) return {};
        const records = await this.getByCustomerId(customerId);
        const map: Record<string, number> = {};
        const now = Date.now();

        for (const record of records) {
            // Check effective and expiry dates if present
            if (record.effectiveDate && record.effectiveDate.getTime() > now) {
                continue; // Not active yet
            }
            if (record.expiryDate && record.expiryDate.getTime() < now) {
                continue; // Expired
            }
            if (record.productId && record.specialPrice > 0) {
                map[record.productId] = Number(record.specialPrice);
            }
        }
        return map;
    }

    async syncFromServer(serverData: any[]): Promise<void> {
        if (!Array.isArray(serverData)) return;

        await database.write(async () => {
            const batch: any[] = [];
            const existingRecords = await this.collection.query().fetch();
            const existingByServerId = new Map<string, CustomerPricing>();
            for (const record of existingRecords) {
                if (record.serverId) {
                    existingByServerId.set(record.serverId, record);
                }
            }

            for (const item of serverData) {
                const serverId = String(item.id || item.serverId || '');
                if (!serverId) continue;

                const customerId = String(item.customerId || item.customer_id || '');
                const productId = String(item.productId || item.product_id || '');
                const specialPrice = Number(item.specialPrice ?? item.special_price ?? 0);
                const isActive = item.isActive !== false && item.is_active !== false;
                const effectiveDate = item.effectiveDate || item.effective_date ? new Date(item.effectiveDate || item.effective_date) : undefined;
                const expiryDate = item.expiryDate || item.expiry_date ? new Date(item.expiryDate || item.expiry_date) : undefined;

                const existing = existingByServerId.get(serverId);

                if (existing) {
                    batch.push(
                        existing.prepareUpdate((record) => {
                            record.customerId = customerId;
                            record.productId = productId;
                            record.specialPrice = specialPrice;
                            record.isActive = isActive;
                            record.effectiveDate = effectiveDate;
                            record.expiryDate = expiryDate;
                            record.syncedAt = Date.now();
                        })
                    );
                } else {
                    batch.push(
                        this.collection.prepareCreate((record) => {
                            record.serverId = serverId;
                            record.customerId = customerId;
                            record.productId = productId;
                            record.specialPrice = specialPrice;
                            record.isActive = isActive;
                            record.effectiveDate = effectiveDate;
                            record.expiryDate = expiryDate;
                            record.syncedAt = Date.now();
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
