import { injectable } from 'tsyringe';
import { DeliveryEntity } from './DeliveryEntity';
import { CreateDeliveryDTO, UpdateDeliveryDTO, DeliveryFilterDTO } from './DeliveryDTO';
// We use require syntax to work seamlessly with existing db connectivity in CommonJS backend
const db = require('../../database');

export interface IDeliveryRepository {
    findById(id: string): Promise<any>;
    findByFilters(filters: DeliveryFilterDTO): Promise<any[]>;
    countByFilters(filters: DeliveryFilterDTO): Promise<number>;
    create(data: CreateDeliveryDTO): Promise<DeliveryEntity>;
    update(id: string, data: UpdateDeliveryDTO): Promise<DeliveryEntity>;
}

@injectable()
export class DeliveryRepository implements IDeliveryRepository {

    async findById(id: string): Promise<any> {
        return await db.prisma.delivery.findUnique({
            where: { id },
            include: {
                invoice: {
                    select: {
                        invoiceNo: true,
                        grandTotal: true,
                        order: {
                            select: {
                                customer: {
                                    select: { name: true }
                                }
                            }
                        }
                    }
                }
            }
        });
    }

    async findByFilters(filters: DeliveryFilterDTO): Promise<any[]> {
        const where = this.buildWhere(filters);

        return await db.prisma.delivery.findMany({
            where,
            skip: filters.skip,
            take: filters.take,
            orderBy: { createdAt: 'desc' },
            include: {
                invoice: {
                    select: {
                        invoiceNo: true,
                        grandTotal: true,
                        order: {
                            select: {
                                customer: {
                                    select: { name: true }
                                }
                            }
                        }
                    }
                }
            }
        });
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
        return where;
    }
}
