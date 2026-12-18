import 'reflect-metadata';
import { container } from 'tsyringe';
import { DeliveryRepository } from '../domain/delivery/DeliveryRepository';
import { DeliveryService } from '../application/delivery/DeliveryService';
import { DeliveryController } from '../presentation/delivery/DeliveryController';
import { VehicleRepository } from '../domain/vehicle/VehicleRepository';
import { VehicleService } from '../application/vehicle/VehicleService';
import { VehicleController } from '../presentation/vehicle/VehicleController';

// Register Repositories
container.register('IDeliveryRepository', { useClass: DeliveryRepository });
container.register('IVehicleRepository', { useClass: VehicleRepository });

// Register Services
container.register(DeliveryService, { useClass: DeliveryService });
container.register(VehicleService, { useClass: VehicleService });

// Register Controllers
container.register(DeliveryController, { useClass: DeliveryController });
container.register(VehicleController, { useClass: VehicleController });

export { container };
