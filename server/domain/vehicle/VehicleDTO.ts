export interface CreateVehicleDTO {
    plateNumber: string;
    model?: string;
    capacityKg?: number;
    capacityVol?: number;
    salesmanId?: string;
}

export interface UpdateVehicleDTO {
    plateNumber?: string;
    model?: string;
    capacityKg?: number;
    capacityVol?: number;
    salesmanId?: string;
}

export interface VehicleResponseDTO {
    id: string;
    vehicle_number: string;
    make_model: string;
    year: number;
    assigned_salesman_id: string | null;
    assigned_salesman_name: string | undefined;
    status: string;
    capacity_kg: number;
    capacity_vol: number | null;
    createdAt: Date;
    updatedAt: Date;
}
