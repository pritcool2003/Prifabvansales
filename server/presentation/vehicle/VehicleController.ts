import { injectable, inject } from 'tsyringe';
import { VehicleService } from '../../application/vehicle/VehicleService';
import { Request, Response } from 'express';

@injectable()
export class VehicleController {
    constructor(
        @inject(VehicleService) private vehicleService: VehicleService
    ) { }

    async list(req: Request, res: Response) {
        try {
            const vehicles = await this.vehicleService.listVehicles();
            res.json(vehicles);
        } catch (error: any) {
            console.error('List vehicles error:', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    async get(req: Request, res: Response) {
        try {
            const vehicle = await this.vehicleService.getVehicle(req.params.id);
            if (!vehicle) {
                return res.status(404).json({ error: 'Vehicle not found' });
            }
            res.json(vehicle);
        } catch (error: any) {
            console.error('Get vehicle error:', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    async create(req: Request, res: Response) {
        try {
            const vehicle = await this.vehicleService.createVehicle(req.body);
            res.status(201).json(vehicle);
        } catch (error: any) {
            console.error('Create vehicle error:', error);
            if (error.message.includes('required') || error.message.includes('exists')) {
                return res.status(400).json({ error: error.message });
            }
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    async update(req: Request, res: Response) {
        try {
            const vehicle = await this.vehicleService.updateVehicle(req.params.id, req.body);
            res.json(vehicle);
        } catch (error: any) {
            console.error('Update vehicle error:', error);
            if (error.code === 'P2025') {
                return res.status(404).json({ error: 'Vehicle not found' });
            }
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    async delete(req: Request, res: Response) {
        try {
            await this.vehicleService.deleteVehicle(req.params.id);
            res.json({ message: 'Vehicle deleted successfully' });
        } catch (error: any) {
            console.error('Delete vehicle error:', error);
            if (error.code === 'P2025') {
                return res.status(404).json({ error: 'Vehicle not found' });
            }
            res.status(500).json({ error: 'Internal server error' });
        }
    }
}
