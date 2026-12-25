import { injectable } from 'tsyringe';
import { DeliveryEntity } from './DeliveryEntity';
import { CreateDeliveryDTO, UpdateDeliveryDTO, DeliveryFilterDTO } from './DeliveryDTO';
// We use require syntax to work seamlessly with existing db connectivity in CommonJS backend
const db = require('../../database');

// 2026-12-25: one shape for every delivery read. The web pages use invoice.invoiceNumber, invoice.totalAmount and invoice.customer.
const DELIVERY_INCLUDE = {
    driver: { select: { id: true, name: true } },
    invoice: {
        select: {
            id: true, invoiceNo: true, subtotal: true, taxTotal: true, grandTotal: true, createdAt: true,
            order: { select: { id: true, salesmanId: true, deliveryDatePlanned: true, customer: { select: { id: true, name: true, address: true, phone: true, email: true, latitude: true, longitude: true } } } },
            invoiceItems: { select: { id: true, qty: true, price: true, total: true, product: { select: { id: true, name: true, itemCode: true } } } }
        }
    }
};
const LIST_INCLUDE = { ...DELIVERY_INCLUDE, invoice: { select: { ...DELIVERY_INCLUDE.invoice.select, invoiceItems: false } } };
const toView = (d: any): any => d && {
    ...d,
    scheduledDate: d.invoice?.order?.deliveryDatePlanned || null,
    invoice: d.invoice && { ...d.invoice, invoiceNumber: d.invoice.invoiceNo, totalAmount: Number(d.invoice.grandTotal || 0), customer: d.invoice.order?.customer || null, ...(d.invoice.invoiceItems ? { invoiceItems: d.invoice.invoiceItems.map((i: any) => ({ ...i, price: Number(i.price), total: Number(i.total) })) } : {}) }
};

export interface IDeliveryRepository {
    findById(id: string, scopeUserId?: string): Promise<any>;
    findByFilters(filters: DeliveryFilterDTO): Promise<any[]>;
    countByFilters(filters: DeliveryFilterDTO): Promise<number>;
    create(data: CreateDeliveryDTO): Promise<DeliveryEntity>;
    update(id: string, data: UpdateDeliveryDTO): Promise<DeliveryEntity>;
}

@injectable()
export class DeliveryRepository implements IDeliveryRepository {

    async findById(id: string, scopeUserId?: string): Promise<any> {
        return toView(await db.prisma.delivery.findFirst({ where: { ...this.buildWhere({ scopeUserId } as any), id }, include: DELIVERY_INCLUDE }));
    }

    async findByFilters(filters: DeliveryFilterDTO): Promise<any[]> {
        const rows = await db.prisma.delivery.findMany({ where: this.buildWhere(filters), skip: filters.skip, take: filters.take, orderBy: { createdAt: 'desc' }, include: LIST_INCLUDE });
        return rows.map(toView);
    }

    async countByFilters(filters: DeliveryFilterDTO): Promise<number> {
        return await db.prisma.delivery.count({
            where: this.buildWhere(filters)
        });
    }

    async create(data: CreateDeliveryDTO): Promise<DeliveryEntity> {
        return await db.prisma.delivery.create({
            data: {
                invoiceId: data.invoiceId,
                status: 'PENDING'
            }
        });
    }

    async update(id: string, data: UpdateDeliveryDTO): Promise<DeliveryEntity> {
        const updatePayload: any = {
            updatedAt: new Date()
        };

        if (data.status) updatePayload.status = data.status;
        if (data.notes !== undefined) updatePayload.notes = data.notes;
        if (data.signedBy !== undefined) updatePayload.signedBy = data.signedBy;
        if (data.proofUrl !== undefined) updatePayload.proofUrl = data.proofUrl;
        if (data.deliveredAt) updatePayload.deliveredAt = new Date(data.deliveredAt);

        if (data.driverId !== undefined) { updatePayload.driverId = data.driverId || null; updatePayload.assignedAt = data.driverId ? new Date() : null; }

        return await db.prisma.delivery.update({
            where: { id },
            data: updatePayload,
            include: {
                invoice: true
            }
        });
    }

    private buildWhere(filters: DeliveryFilterDTO): any {
        const where: any = { deletedAt: null };
        if (filters.status) where.status = filters.status;
        if (filters.invoiceId) where.invoiceId = filters.invoiceId;
        if (filters.driverId) where.driverId = filters.driverId;
        // A salesman sees deliveries of his own orders and the ones assigned to him.
        if (filters.scopeUserId) where.OR = [{ driverId: filters.scopeUserId }, { invoice: { order: { salesmanId: filters.scopeUserId } } }];
        return where;
    }
}
