const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');

// Get all vehicles
router.get('/', async (req, res) => {
    try {
        const vehicles = await db.prisma.van.findMany({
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

        // Transform data to match frontend expectations
        const formattedVehicles = vehicles.map(vehicle => ({
            id: vehicle.id,
            vehicle_number: vehicle.plateNumber,
            make_model: vehicle.model || 'Unknown',
            year: new Date(vehicle.createdAt).getFullYear(),
            assigned_salesman_id: vehicle.salesmanId,
            assigned_salesman_name: vehicle.salesman?.name,
            status: 'Active',
            capacity_kg: parseFloat(vehicle.capacityKg),
            capacity_vol: vehicle.capacityVol ? parseFloat(vehicle.capacityVol) : null,
            createdAt: vehicle.createdAt,
            updatedAt: vehicle.updatedAt
        }));

        res.json(formattedVehicles);
    } catch (error) {
        console.error('Get vehicles error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get single vehicle
router.get('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const vehicle = await db.prisma.van.findUnique({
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

        if (!vehicle) {
            return res.status(404).json({ error: 'Vehicle not found' });
        }

        const formattedVehicle = {
            id: vehicle.id,
            vehicle_number: vehicle.plateNumber,
            make_model: vehicle.model || 'Unknown',
            year: new Date(vehicle.createdAt).getFullYear(),
            assigned_salesman_id: vehicle.salesmanId,
            assigned_salesman_name: vehicle.salesman?.name,
            status: 'Active',
            capacity_kg: parseFloat(vehicle.capacityKg),
            capacity_vol: vehicle.capacityVol ? parseFloat(vehicle.capacityVol) : null,
            createdAt: vehicle.createdAt,
            updatedAt: vehicle.updatedAt
        };

        res.json(formattedVehicle);
    } catch (error) {
        console.error('Get vehicle error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Create vehicle
router.post('/', async (req, res) => {
    try {
        const { plateNumber, model, capacityKg, capacityVol, salesmanId } = req.body;

        if (!plateNumber) {
            return res.status(400).json({ error: 'Plate number is required' });
        }

        const vehicle = await db.prisma.van.create({
            data: {
                plateNumber,
                model,
                capacityKg: capacityKg || 1000,
                capacityVol: capacityVol || null,
                salesmanId: salesmanId || null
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

        res.status(201).json({
            id: vehicle.id,
            vehicle_number: vehicle.plateNumber,
            make_model: vehicle.model || 'Unknown',
            assigned_salesman_id: vehicle.salesmanId,
            assigned_salesman_name: vehicle.salesman?.name,
            capacity_kg: parseFloat(vehicle.capacityKg),
            capacity_vol: vehicle.capacityVol ? parseFloat(vehicle.capacityVol) : null
        });
    } catch (error) {
        console.error('Create vehicle error:', error);
        if (error.code === 'P2002') {
            return res.status(400).json({ error: 'Vehicle with this plate number already exists' });
        }
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Update vehicle
router.put('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { plateNumber, model, capacityKg, capacityVol, salesmanId } = req.body;

        const vehicle = await db.prisma.van.update({
            where: { id },
            data: {
                plateNumber,
                model,
                capacityKg,
                capacityVol,
                salesmanId: salesmanId || null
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

        res.json({
            id: vehicle.id,
            vehicle_number: vehicle.plateNumber,
            make_model: vehicle.model || 'Unknown',
            assigned_salesman_id: vehicle.salesmanId,
            assigned_salesman_name: vehicle.salesman?.name,
            capacity_kg: parseFloat(vehicle.capacityKg),
            capacity_vol: vehicle.capacityVol ? parseFloat(vehicle.capacityVol) : null
        });
    } catch (error) {
        console.error('Update vehicle error:', error);
        if (error.code === 'P2025') {
            return res.status(404).json({ error: 'Vehicle not found' });
        }
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Delete vehicle
router.delete('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        await db.prisma.van.delete({ where: { id } });
        res.json({ message: 'Vehicle deleted successfully' });
    } catch (error) {
        console.error('Delete vehicle error:', error);
        if (error.code === 'P2025') {
            return res.status(404).json({ error: 'Vehicle not found' });
        }
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;
