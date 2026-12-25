export interface CreateDeliveryDTO {
    invoiceId: string;
}

export interface UpdateDeliveryDTO {
    driverId?: string | null;
    status?: string;
    deliveredAt?: Date | string;
    signedBy?: string;
    proofUrl?: string;
    notes?: string;
}

export interface DeliveryFilterDTO {
    driverId?: string;
    scopeUserId?: string;
    status?: string;
    invoiceId?: string;
    skip?: number;
    take?: number;
}

export interface DeliveryResponseDTO {
    id: string;
    invoiceId: string;
    status: string;
    deliveredAt: Date | string | null | undefined;
    signedBy: string | null | undefined;
    proofUrl: string | null | undefined;
    notes: string | null | undefined;
    createdAt: Date | string;
    invoice: any; // Simplified for MVP
}
