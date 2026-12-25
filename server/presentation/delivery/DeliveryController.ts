import { injectable, inject } from 'tsyringe';
import { DeliveryService } from '../../application/delivery/DeliveryService';
import { Request, Response } from 'express';

@injectable()
export class DeliveryController {
    constructor(
        @inject(DeliveryService) private deliveryService: DeliveryService
    ) { }

    async list(req: Request, res: Response) {
        try {
            const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
            const requestedLimit = parseInt(req.query.limit as string, 10) || 50;
            const limit = Math.min(Math.max(requestedLimit, 1), 200);
            const filters = {
                status: req.query.status as string,
                invoiceId: req.query.invoiceId as string,
                skip: (page - 1) * limit,
                take: limit,
                driverId: req.query.driverId as string,
                scopeUserId: (req as any).user?.role === 'SALESMAN' ? (req as any).user.userId : undefined
            };
            const [deliveries, total] = await Promise.all([
                this.deliveryService.listDeliveries(filters),
                this.deliveryService.countDeliveries(filters)
            ]);
            res.setHeader('X-Page', String(page));
            res.setHeader('X-Limit', String(limit));
            res.setHeader('X-Total-Count', String(total));
            res.setHeader('X-Total-Pages', String(Math.ceil(total / limit)));
            res.json(deliveries);
        } catch (error: any) {
            console.error('Get deliveries error:', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    async get(req: Request, res: Response) {
        try {
            const delivery = await this.deliveryService.getDelivery(req.params.id, (req as any).user?.role === 'SALESMAN' ? (req as any).user.userId : undefined);
            if (!delivery) {
                return res.status(404).json({ error: 'Delivery not found' });
            }
            res.json(delivery);
        } catch (error: any) {
            console.error('Get delivery error:', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    async update(req: Request, res: Response) {
        try {
            const { id } = req.params;
            const delivery = await this.deliveryService.updateDelivery(id, await require('../../services/deliveryAccess').updateFields(req));
            res.json(delivery);
        } catch (error: any) {
            if ((error as any)?.statusCode) return res.status((error as any).statusCode).json({ error: (error as any).message });
            if ((error as any)?.code === 'P2025') return res.status(404).json({ error: 'Delivery not found' });
            console.error('Update delivery error:', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    async create(req: Request, res: Response) {
        try {
            const delivery = await this.deliveryService.createDelivery({
                invoiceId: req.body.invoiceId || req.body.invoice_id
            });
            res.status(201).json(delivery);
        } catch (error: any) {
            console.error('Create delivery error:', error);
            if (error.message === 'Invoice ID is required') {
                return res.status(400).json({ error: error.message });
            }
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    async complete(req: Request, res: Response) {
        try {
            const file = (req as any).file;
            const delivery = await this.deliveryService.completeDelivery(req.params.id, {
                signedBy: req.body.signedBy || req.body.signed_by,
                proofUrl: file ? `/api/files/${file.filename}` : null as any,
                notes: req.body.notes
            });
            res.json({ message: 'Delivery completed successfully', delivery });
            // competitor coverage: delivery notice to an opted-in customer (SMS/WhatsApp, only when a provider is configured)
            require('../../services/notificationService').notifyDelivered(req.params.id).catch(() => undefined);
        } catch (error: any) {
            if ((error as any)?.statusCode) return res.status((error as any).statusCode).json({ error: (error as any).message });
            if ((error as any)?.code === 'P2025') return res.status(404).json({ error: 'Delivery not found' });
            console.error('Complete delivery error:', error);
            res.status(500).json({ error: 'Internal server error', details: error.message });
        }
    }
}
