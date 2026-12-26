import { database } from '../database';
import { Customer } from '../database/models/Customer';
import { Q } from '@nozbe/watermelondb';

export class CustomerRepository {
    private collection = database.get<Customer>('customers');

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

    /** M4.4.5B-S1: build (do not save) the local customer; saved with its queue row by syncEngine.queueWithRecords. */
    prepareCustomer(data: Partial<Customer>) {
        const customer = this.collection.prepareCreate((c) => {
            c.serverId = data.serverId || '';
            c.name = data.name || '';
            c.creditLimit = data.creditLimit || 0;
            c.currentBalance = data.currentBalance || 0;
            c.status = data.status || 'active';
            c.emirate = data.emirate || 'Dubai';
            if (data.email) c.email = data.email;
            if (data.phone) c.phone = data.phone;
            if (data.address) c.address = data.address;
            if (data.city) c.city = data.city;
            if (data.postalCode) c.postalCode = data.postalCode;
            if (data.trn) c.trn = data.trn;
            if (data.creditDays != null) c.creditDays = data.creditDays;
            if (data.isBlocked != null) c.isBlocked = data.isBlocked;
        });
        return { recordId: customer.id, models: [customer] as any[] };
    }

    /** M4.4.5B-S1: build (do not save) the update of an existing local customer; saved with its queue row by syncEngine.queueWithRecords. */
    prepareCustomerUpdate(customer: Customer, data: Partial<Customer>) {
        const prepared = customer.prepareUpdate((c) => {
            if (data.name !== undefined) c.name = data.name;
            if (data.email !== undefined) c.email = data.email;
            if (data.phone !== undefined) c.phone = data.phone;
            if (data.address !== undefined) c.address = data.address;
            if (data.city !== undefined) c.city = data.city;
            if (data.creditLimit !== undefined) c.creditLimit = data.creditLimit;
            if (data.status !== undefined) c.status = data.status;
            if (data.creditDays !== undefined) c.creditDays = data.creditDays;
            if (data.isBlocked !== undefined) c.isBlocked = data.isBlocked;
        });
        return { recordId: customer.id, models: [prepared] as any[] };
    }

    async create(data: Partial<Customer>) {
        return await database.write(async () => {
            return await this.collection.create((customer) => {
                customer.serverId = data.serverId || '';
                customer.name = data.name || '';
                customer.creditLimit = data.creditLimit || 0;
                customer.currentBalance = data.currentBalance || 0;
                customer.status = data.status || 'active';
                customer.emirate = data.emirate || 'Dubai';
                if (data.email) customer.email = data.email;
                if (data.phone) customer.phone = data.phone;
                if (data.address) customer.address = data.address;
                if (data.city) customer.city = data.city;
                if (data.postalCode) customer.postalCode = data.postalCode;
                if (data.trn) customer.trn = data.trn;
                if (data.creditDays != null) customer.creditDays = data.creditDays;
                if (data.isBlocked != null) customer.isBlocked = data.isBlocked;
            });
        });
    }

    async update(id: string, data: Partial<Customer>) {
        return await database.write(async () => {
            const customer = await this.collection.find(id);
            return await customer.update((c) => {
                if (data.name !== undefined) c.name = data.name;
                if (data.email !== undefined) c.email = data.email;
                if (data.phone !== undefined) c.phone = data.phone;
                if (data.address !== undefined) c.address = data.address;
                if (data.city !== undefined) c.city = data.city;
                if (data.creditLimit !== undefined) c.creditLimit = data.creditLimit;
                if (data.status !== undefined) c.status = data.status;
                if (data.creditDays !== undefined) c.creditDays = data.creditDays;
                if (data.isBlocked !== undefined) c.isBlocked = data.isBlocked;
            });
        });
    }

    /**
     * Remove customers that came from the server but are no longer in the set the server delivered (reassigned, deleted or
     * outside the salesman's scope now). Only called after a COMPLETE paged pull. Customers created on the device and not
     * yet synced have no serverId and are never touched.
     */
    async pruneNotIn(serverIds: Set<string>): Promise<number> {
        return await database.write(async () => {
            const all = await this.collection.query().fetch();
            const stale = all.filter((c) => c.serverId && !serverIds.has(c.serverId));
            if (!stale.length) return 0;
            await database.batch(...stale.map((c) => c.prepareDestroyPermanently()));
            return stale.length;
        });
    }

    async syncFromServer(serverData: any[]) {
        return await database.write(async () => {
            const batch: any[] = [];
            const existingRecords = await this.collection.query().fetch();
            const existingByServerId = new Map<string, Customer>();
            for (const record of existingRecords) {
                if (record.serverId) {
                    existingByServerId.set(record.serverId, record);
                }
            }

            for (const item of serverData) {
                const existing = existingByServerId.get(item.id);

                if (existing) {
                    batch.push(
                        existing.prepareUpdate((customer) => {
                            customer.name = item.name;
                            customer.status = item.status;
                            customer.creditLimit = parseFloat(item.credit_limit || item.creditLimit || 0);
                            customer.currentBalance = parseFloat(item.current_balance || item.currentBalance || 0);
                            customer.isBlocked = Boolean(item.is_blocked ?? item.isBlocked ?? String(item.status || '').toUpperCase() === 'BLOCKED');
                            if (item.credit_days !== undefined || item.creditDays !== undefined) customer.creditDays = Number(item.credit_days ?? item.creditDays ?? 0);
                            if (item.trn !== undefined) customer.trn = item.trn || '';
                            if (item.postal_code !== undefined || item.postalCode !== undefined) customer.postalCode = item.postal_code ?? item.postalCode ?? '';
                            if (item.emirate !== undefined) customer.emirate = item.emirate || '';
                            customer.syncedAt = Date.now();
                            if (item.email) customer.email = item.email;
                            if (item.phone) customer.phone = item.phone;
                            if (item.address) customer.address = item.address;
                            if (item.city) customer.city = item.city;
                        })
                    );
                } else {
                    batch.push(
                        this.collection.prepareCreate((customer) => {
                            customer.serverId = item.id;
                            customer.name = item.name;
                            customer.creditLimit = parseFloat(item.credit_limit || item.creditLimit || 0);
                            customer.currentBalance = parseFloat(item.current_balance || item.currentBalance || 0);
                            customer.status = item.status || 'active';
                            customer.emirate = item.emirate || 'Dubai';
                            customer.syncedAt = Date.now();
                            if (item.email) customer.email = item.email;
                            if (item.phone) customer.phone = item.phone;
                            if (item.address) customer.address = item.address;
                            if (item.city) customer.city = item.city;
                            if (item.postal_code || item.postalCode) customer.postalCode = item.postal_code || item.postalCode;
                            if (item.trn) customer.trn = item.trn;
                            const creditDays = item.credit_days ?? item.creditDays;
                            if (creditDays != null) customer.creditDays = Number(creditDays);
                            const isBlocked = item.is_blocked ?? item.isBlocked;
                            if (isBlocked != null) customer.isBlocked = Boolean(isBlocked);
                        })
                    );
                }
            }

            await database.batch(...batch);
        });
    }
}
