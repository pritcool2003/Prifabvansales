import { BaseEntity } from '../base/BaseEntity';

export interface DeliveryEntity extends BaseEntity {
    invoiceId: string;
    status: 'PENDING' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';
    deliveredAt?: Date;
    signedBy?: string;
    proofUrl?: string;
    notes?: string;
}
