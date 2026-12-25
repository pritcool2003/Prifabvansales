import { Router } from 'express';
import { container } from '../../infrastructure/container';
import { DeliveryController } from './DeliveryController';
const upload = require('../../middleware/upload');
const deliveryProof = require('../../services/deliveryProofService');
const fieldEvidence = require('../../services/fieldEvidenceService');

const router = Router();
const controller = container.resolve(DeliveryController);

// Security review (2026-12-25): a salesman reaches only his own deliveries, on every /:id route below.
router.param('id', require('../../services/deliveryAccess').guardDelivery);
router.get('/', (req, res) => controller.list(req, res));
router.get('/:id', (req, res) => controller.get(req, res));
router.patch('/:id', (req, res) => controller.update(req, res));
router.put('/:id/complete', upload.single('proof'), upload.validateFileSignature, (req, res) => controller.complete(req, res));
// Launch readiness (group A): the mobile "Add delivery proof" action; note and/or photo, status unchanged.
router.post('/:id/proof', upload.single('proof'), upload.validateFileSignature, (req, res) => deliveryProof.addProof(req, res));
// Competitor coverage (2026-12-24): customer e-signature (stroke points; the server builds the SVG) and its rendering.
router.post('/:id/signature', async (req: any, res: any) => {
  try {
    res.status(201).json(await fieldEvidence.captureSignature(req.params.id, req.body || {}, req.user));
  } catch (error: any) {
    if (error instanceof fieldEvidence.FieldEvidenceError) return res.status(error.statusCode).json({ error: error.message, code: error.code });
    console.error('Delivery signature error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});
router.get('/:id/signature.svg', async (req: any, res: any) => {
  try {
    const svg = await fieldEvidence.signatureSvgFor(req.params.id, req.user);
    if (!svg) return res.status(404).json({ error: 'Signature not found' });
    res.set('Content-Type', 'image/svg+xml').set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').send(svg);
  } catch (error: any) {
    console.error('Delivery signature read error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});
router.post('/', require('../../services/deliveryAccess').guardCreate, (req, res) => controller.create(req, res));

export default router;
