import { injectable, inject } from 'tsyringe';
import { IVehicleRepository } from '../../domain/vehicle/VehicleRepository';
import { CreateVehicleDTO, UpdateVehicleDTO, VehicleResponseDTO } from '../../domain/vehicle/VehicleDTO';
import { VehicleEntity } from '../../domain/vehicle/VehicleEntity';

@injectable()
export class VehicleService {
    constructor(
        @inject('IVehicleRepository') private vehicleRepository: IVehicleRepository
    ) { }

    async listVehicles(): Promise<VehicleResponseDTO[]> {
        const vehicles = await this.vehicleRepository.findAll();
        return vehicles.map(v => this.mapToDTO(v));
    }

    async getVehicle(id: string): Promise<VehicleResponseDTO | null> {
        const vehicle = await this.vehicleRepository.findById(id);
        return vehicle ? this.mapToDTO(vehicle) : null;
    }

    async createVehicle(data: CreateVehicleDTO): Promise<VehicleResponseDTO> {
        if (!data.plateNumber) {
            throw new Error('Plate number is required');
        }
        
        const existing = await this.vehicleRepository.findByPlateNumber(data.plateNumber);
        if (existing) {
            throw new Error('Vehicle with this plate number already exists');
        }

        const vehicle = await this.vehicleRepository.create(data);
        return this.mapToDTO(vehicle);
    }

    async updateVehicle(id: string, data: UpdateVehicleDTO): Promise<VehicleResponseDTO> {
        const vehicle = await this.vehicleRepository.update(id, data);
        return this.mapToDTO(vehicle);
    }

    async deleteVehicle(id: string): Promise<void> {
        await this.vehicleRepository.delete(id);
    }

    private mapToDTO(v: VehicleEntity): VehicleResponseDTO {
        return {
            id: v.id,
            vehicle_number: v.plateNumber,
            make_model: v.model || 'Unknown',
            year: new Date(v.createdAt).getFullYear(),
            assigned_salesman_id: v.salesmanId,
            assigned_salesman_name: v.salesman?.name,
            status: 'Active',
            capacity_kg: parseFloat(v.capacityKg as any),
            capacity_vol: v.capacityVol ? parseFloat(v.capacityVol as any) : null,
            createdAt: v.createdAt,
            updatedAt: v.updatedAt
        };
    }
}
