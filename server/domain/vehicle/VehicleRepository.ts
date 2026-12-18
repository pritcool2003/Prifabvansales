import { VehicleEntity } from './VehicleEntity';
import { CreateVehicleDTO, UpdateVehicleDTO } from './VehicleDTO';

export interface IVehicleRepository {
    findAll(): Promise<VehicleEntity[]>;
    findById(id: string): Promise<VehicleEntity | null>;
    findByPlateNumber(plateNumber: string): Promise<VehicleEntity | null>;
    create(data: CreateVehicleDTO): Promise<VehicleEntity>;
    update(id: string, data: UpdateVehicleDTO): Promise<VehicleEntity>;
    delete(id: string): Promise<void>;
}

// Concrete implementation (Prisma)
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

export class VehicleRepository implements IVehicleRepository {
    async findAll(): Promise<VehicleEntity[]> {
        return await (prisma as any).van.findMany({
            orderBy: { createdAt: 'desc' },
            include: {
                salesman: {
                    select: {
                        id: true,
                        name: true
                    }
                }
            }
        });
    }

    async findById(id: string): Promise<VehicleEntity | null> {
        return await (prisma as any).van.findUnique({
            where: { id },
            include: {
                salesman: {
                    select: {
                        id: true,
                        name: true
                    }
                }
            }
        });
    }

    async findByPlateNumber(plateNumber: string): Promise<VehicleEntity | null> {
        return await (prisma as any).van.findUnique({
            where: { plateNumber }
        });
    }

    async create(data: CreateVehicleDTO): Promise<VehicleEntity> {
        return await (prisma as any).van.create({
            data: {
                plateNumber: data.plateNumber,
                model: data.model,
                capacityKg: data.capacityKg || 1000,
                capacityVol: data.capacityVol,
                salesmanId: data.salesmanId
            },
            include: {
                salesman: {
                    select: {
                        id: true,
                        name: true
                    }
                }
            }
        });
    }

    async update(id: string, data: UpdateVehicleDTO): Promise<VehicleEntity> {
        return await (prisma as any).van.update({
            where: { id },
            data: {
                plateNumber: data.plateNumber,
                model: data.model,
                capacityKg: data.capacityKg,
                capacityVol: data.capacityVol,
                salesmanId: data.salesmanId === '' ? null : data.salesmanId
            },
            include: {
                salesman: {
                    select: {
                        id: true,
                        name: true
                    }
                }
            }
        });
    }

    async delete(id: string): Promise<void> {
        await (prisma as any).van.delete({ where: { id } });
    }
}
