export interface VehicleEntity {
    id: string;
    plateNumber: string;
    model: string | null;
    capacityKg: number;
    capacityVol: number | null;
    salesmanId: string | null;
    createdAt: Date;
    updatedAt: Date;
    deletedAt: Date | null;
    salesman?: {
        id: string;
        name: string;
    } | null;
}
