import { database } from '../database';
import { Order } from '../database/models/Order';
import { OrderItem } from '../database/models/OrderItem';
import { Q } from '@nozbe/watermelondb';

export class OrderRepository {
    private collection = database.get<Order>('orders');
    private itemsCollection = database.get<OrderItem>('order_items');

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

    /** M4.4.5B-S1: build (do not save) the local order and its items; saved with its queue row by syncEngine.queueWithRecords. */
    prepareOrder(data: {
        customerId: string;
        orderNumber: string;
        clientRequestId?: string;
        totalAmount: number;
        status: string;
        items: Array<{ productId: string; quantity: number; unitPrice: number }>;
    }) {
        const order = this.collection.prepareCreate((o) => {
            o.serverId = ''; // Will be set after sync
            o.clientRequestId = data.clientRequestId;
            o.customerId = data.customerId;
            o.orderNumber = data.orderNumber;
            o.orderDate = new Date();
            o.totalAmount = data.totalAmount;
            o.status = data.status;
            o.paymentStatus = 'UNPAID';
            o.totalDiscountAmount = 0;
        });
        const items = data.items.map((item) =>
            this.itemsCollection.prepareCreate((oi) => {
                oi.serverId = '';
                oi.orderId = order.id;
                oi.productId = item.productId;
                oi.quantity = item.quantity;
                oi.unitPrice = item.unitPrice;
                oi.totalPrice = item.quantity * item.unitPrice;
            })
        );
        return { recordId: order.id, models: [order, ...items] as any[] };
    }

    async create(data: {
        customerId: string;
        orderNumber: string;
        clientRequestId?: string;
        totalAmount: number;
        status: string;
        items: Array<{ productId: string; quantity: number; unitPrice: number }>;
    }) {
        return await database.write(async () => {
            const order = await this.collection.create((o) => {
                o.serverId = ''; // Will be set after sync
                o.clientRequestId = data.clientRequestId;
                o.customerId = data.customerId;
                o.orderNumber = data.orderNumber;
                o.orderDate = new Date();
                o.totalAmount = data.totalAmount;
                o.status = data.status;
                o.paymentStatus = 'UNPAID';
                o.totalDiscountAmount = 0;
            });

            // Create order items
            const itemBatch = data.items.map((item) =>
                this.itemsCollection.prepareCreate((oi) => {
                    oi.serverId = '';
                    oi.orderId = order.id;
                    oi.productId = item.productId;
                    oi.quantity = item.quantity;
                    oi.unitPrice = item.unitPrice;
                    oi.totalPrice = item.quantity * item.unitPrice;
                })
            );

            await database.batch(...itemBatch);
            return order;
        });
    }

    async syncFromServer(serverData: any[]) {
        return await database.write(async () => {
            const batch: any[] = [];
            const existingRecords = await this.collection.query().fetch();
            const existingByServerId = new Map<string, Order>();
            for (const record of existingRecords) {
                if (record.serverId) {
                    existingByServerId.set(record.serverId, record);
                }
            }

            for (const item of serverData) {
                const existing = existingByServerId.get(item.id);

                if (existing) {
                    batch.push(
                        existing.prepareUpdate((order) => {
                            order.status = item.status;
                            if (item.client_request_id || item.clientRequestId) {
                                order.clientRequestId = item.client_request_id || item.clientRequestId;
                            }
                            order.paymentStatus = item.payment_status || item.paymentStatus;
                            order.totalAmount = parseFloat(item.total_amount || item.totalAmount);
                            order.syncedAt = Date.now();
                        })
                    );
                } else {
                    batch.push(
                        this.collection.prepareCreate((order) => {
                            order.serverId = item.id;
                            if (item.client_request_id || item.clientRequestId) {
                                order.clientRequestId = item.client_request_id || item.clientRequestId;
                            }
                            order.customerId = item.customer_id || item.customerId;
                            order.orderNumber = item.order_number || item.orderNumber;
                            order.orderDate = new Date(item.order_date || item.orderDate);
                            order.totalAmount = parseFloat(item.total_amount || item.totalAmount);
                            order.status = item.status;
                            order.paymentStatus = item.payment_status || item.paymentStatus || 'UNPAID';
                            order.totalDiscountAmount = parseFloat(item.total_discount_amount || item.totalDiscountAmount || 0);
                            order.syncedAt = Date.now();
                            if (item.salesman_id || item.salesmanId) order.salesmanId = item.salesman_id || item.salesmanId;
                            if (item.notes) order.notes = item.notes;
                        })
                    );
                }
            }

            await database.batch(...batch);
        });
    }
}
