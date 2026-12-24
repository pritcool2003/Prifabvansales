import { Router } from 'express';
import { container } from '../../infrastructure/container';
import { DeliveryController } from './DeliveryController';
const upload = require('../../middleware/upload');
const deliveryProof = require('../../services/deliveryProofService');

const router = Router();
const controller = container.resolve(DeliveryController);

router.get('/', (req, res) => controller.list(req, res));
router.get('/:id', (req, res) => controller.get(req, res));
router.patch('/:id', (req, res) => controller.update(req, res));
router.put('/:id/complete', upload.single('proof'), upload.validateFileSignature, (req, res) => controller.complete(req, res));
// Launch readiness (group A): the mobile "Add delivery proof" action; note and/or photo, status unchanged.
router.post('/:id/proof', upload.single('proof'), upload.validateFileSignature, (req, res) => deliveryProof.addProof(req, res));
router.post('/', (req, res) => controller.create(req, res));

export default router;
