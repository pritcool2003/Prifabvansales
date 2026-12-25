const { z } = require('zod');

const loginSchema = z.object({
    body: z.object({
        email: z.string().email(),
        password: z.string().min(1)
    })
});

const registerSchema = z.object({
    body: z.object({
        email: z.string().email(),
        password: z.string().min(6),
        name: z.string().min(2)
    })
});

const createCustomerSchema = z.object({
    body: z.object({
        name: z.string().min(2),
        email: z.string().email().optional().or(z.literal('')),
        phone: z.string().optional(),
        address: z.string().optional(),
        city: z.string().optional(),
        trn: z.string().trim().regex(/^1\d{14}$/, 'TRN must be 15 digits starting with 1').optional().or(z.literal('')).or(z.null()),
        creditLimit: z.number().optional(),
        status: z.enum(['active', 'inactive']).optional()
    })
});

const createOrderSchema = z.object({
    body: z.object({
        customer_id: z.string().uuid(),
        salesman_id: z.string().uuid().optional(),
        status: z.enum(['PENDING', 'CONFIRMED', 'DISPATCHED', 'DELIVERED', 'CANCELLED']).optional(),
        order_items: z.array(z.object({
            product_id: z.string().uuid(),
            quantity: z.number().int().positive(),
            unit_price: z.number().nonnegative(),
            batch_number: z.string().optional(),
            batch_key: z.string().optional(),
            expiry_date: z.string().optional()
        })).min(1)
    })
});

module.exports = {
    loginSchema,
    registerSchema,
    createCustomerSchema,
    createOrderSchema
};
