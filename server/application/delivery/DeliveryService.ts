import { injectable, inject } from 'tsyringe';
import { DeliveryRepository, IDeliveryRepository } from '../../domain/delivery/DeliveryRepository';
import { CreateDeliveryDTO, UpdateDeliveryDTO, DeliveryFilterDTO, DeliveryResponseDTO } from '../../domain/delivery/DeliveryDTO';
import { DeliveryEntity } from '../../domain/delivery/DeliveryEntity';

@injectable()
export class DeliveryService {
    constructor(
        @inject('IDeliveryRepository') private deliveryRepository: IDeliveryRepository
    ) { }

    async listDeliveries(filters: DeliveryFilterDTO): Promise<DeliveryResponseDTO[]> {
        const deliveries = await this.deliveryRepository.findByFilters(filters);

        return deliveries.map((d: any) => ({
            id: d.id,
            invoiceId: d.invoiceId,
            status: d.status,
            deliveredAt: d.deliveredAt,
            signedBy: d.signedBy,
            proofUrl: d.proofUrl,
            notes: d.notes,
            createdAt: d.createdAt,
            scheduledDate: d.scheduledDate || null,
            driver: d.driver || null,
            invoice: d.invoice ? {
                invoiceNumber: d.invoice.invoiceNo,
                customer: {
                    name: d.invoice.order?.customer?.name || 'Unknown',
                    address: d.invoice.order?.customer?.address || null
                },
                totalAmount: parseFloat(d.invoice.grandTotal)
            } : null
        }));
    }

    async countDeliveries(filters: DeliveryFilterDTO): Promise<number> {
        return await this.deliveryRepository.countByFilters(filters);
    }

    async getDelivery(id: string, scopeUserId?: string): Promise<any> {
        return await this.deliveryRepository.findById(id, scopeUserId);
    }

    async createDelivery(data: CreateDeliveryDTO): Promise<DeliveryEntity> {
        if (!data.invoiceId) {
            throw new Error('Invoice ID is required');
        }
        return await this.deliveryRepository.create(data);
    }

    async updateDelivery(id: string, data: UpdateDeliveryDTO): Promise<DeliveryEntity> {
        return await this.deliveryRepository.update(id, data);
    }

    async completeDelivery(id: string, data: UpdateDeliveryDTO): Promise<DeliveryEntity> {
        return await this.deliveryRepository.update(id, {
            status: 'DELIVERED',
            deliveredAt: new Date(),
            signedBy: data.signedBy,
            proofUrl: data.proofUrl,
            notes: data.notes
        });
    }
}
