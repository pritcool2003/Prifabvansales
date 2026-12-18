import { Router } from 'express';
import { container } from '../../infrastructure/container';
import { VehicleController } from './VehicleController';

const router = Router();
const controller = container.resolve(VehicleController);

router.get('/', (req, res) => controller.list(req, res));
router.get('/:id', (req, res) => controller.get(req, res));
router.post('/', (req, res) => controller.create(req, res));
router.put('/:id', (req, res) => controller.update(req, res));
router.delete('/:id', (req, res) => controller.delete(req, res));

export default router;
