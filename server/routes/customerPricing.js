const express = require('express');
const router = express.Router();
const db = require('../database');

// Get all customer pricing rules
router.get('/', async (req, res) => {
    try {
        const pricing = await db.prisma.customerPricing.findMany({
            orderBy: { createdAt: 'desc' },
            include: {
                customer: { select: { id: true, name: true } },
                product: { select: { id: true, name: true, itemCode: true, price: true } }
            }
        });

        const result = pricing.map(p => ({
            id: p.id,
            customer_id: p.customerId,
            customer_name: p.customer?.name,
            product_id: p.productId,
            product_name: p.product?.name,
            product_sku: p.product?.itemCode,
            special_price: parseFloat(p.specialPrice.toString()),
            regular_price: parseFloat(p.product?.price?.toString() || '0'),
            effective_date: p.effectiveDate.toISOString().split('T')[0],
            expiry_date: p.expiryDate?.toISOString().split('T')[0],
            is_active: p.isActive,
            discount_percentage: p.product?.price ?
                Math.round((1 - parseFloat(p.specialPrice.toString()) / parseFloat(p.product.price.toString())) * 100) : 0
        }));

        res.json(result);
    } catch (error) {
        console.error('Get customer pricing error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get single pricing rule
router.get('/:id', async (req, res) => {
    try {
        const pricing = await db.prisma.customerPricing.findUnique({
            where: { id: req.params.id },
            include: {
                customer: { select: { id: true, name: true } },
                product: { select: { id: true, name: true, itemCode: true, price: true } }
            }
        });

        if (!pricing) {
            return res.status(404).json({ error: 'Pricing rule not found' });
        }

        res.json({
            id: pricing.id,
            customer_id: pricing.customerId,
            customer_name: pricing.customer?.name,
            product_id: pricing.productId,
            product_name: pricing.product?.name,
            special_price: parseFloat(pricing.specialPrice.toString()),
            regular_price: parseFloat(pricing.product?.price?.toString() || '0'),
            effective_date: pricing.effectiveDate.toISOString().split('T')[0],
            expiry_date: pricing.expiryDate?.toISOString().split('T')[0],
            is_active: pricing.isActive
        });
    } catch (error) {
        console.error('Get pricing rule error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Create customer pricing rule
router.post('/', async (req, res) => {
    try {
        const { customerId, productId, specialPrice, effectiveDate, expiryDate } = req.body;

        const pricing = await db.prisma.customerPricing.create({
            data: {
                customerId,
                productId,
                specialPrice,
                effectiveDate: new Date(effectiveDate),
                expiryDate: expiryDate ? new Date(expiryDate) : null,
                isActive: true
            },
            include: {
                customer: { select: { name: true } },
                product: { select: { name: true } }
            }
        });

        console.log(`✅ Customer pricing created for ${pricing.customer.name} - ${pricing.product.name}`);
        res.status(201).json({ id: pricing.id });
    } catch (error) {
        console.error('Create customer pricing error:', error);
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
});

// Update customer pricing
router.put('/:id', async (req, res) => {
    try {
        const { specialPrice, effectiveDate, expiryDate, isActive } = req.body;

        const pricing = await db.prisma.customerPricing.update({
            where: { id: req.params.id },
            data: {
                specialPrice,
                effectiveDate: effectiveDate ? new Date(effectiveDate) : undefined,
                expiryDate: expiryDate ? new Date(expiryDate) : null,
                isActive
            }
        });
        res.json(pricing);
    } catch (error) {
        console.error('Update customer pricing error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Delete customer pricing
router.delete('/:id', async (req, res) => {
    try {
        await db.prisma.customerPricing.delete({ where: { id: req.params.id } });
        res.json({ message: 'Pricing rule deleted successfully' });
    } catch (error) {
        console.error('Delete customer pricing error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;
