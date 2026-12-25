const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const MAX_OPTIMIZATION_LOCATIONS = 200;

// Get data for route optimization (customers with location + pending orders)
router.get('/data', async (req, res) => {
    try {
        // Fetch active customers with coordinates
        const customers = await db.prisma.customer.findMany({
            where: {
                status: 'active',
                deletedAt: null,
                latitude: { not: null },
                longitude: { not: null },
                isBlocked: false
            },
            select: {
                id: true,
                name: true,
                address: true,
                latitude: true,
                longitude: true,
                customerCategory: true
            }
        });

        // Fetch pending orders to determine priority
        const pendingOrders = await db.prisma.order.findMany({
            where: {
                status: 'PENDING',
                customer: {
                    latitude: { not: null },
                    longitude: { not: null }
                }
            },
            select: {
                customerId: true,
                totalAmount: true
            }
        });

        // Map pending orders to customer IDs for priority lookup
        const customerPriorityMap = {};
        pendingOrders.forEach(order => {
            if (!customerPriorityMap[order.customerId]) {
                customerPriorityMap[order.customerId] = 0;
            }
            customerPriorityMap[order.customerId] += parseFloat(order.totalAmount);
        });

        // Transform to Location format expected by frontend
        const locations = customers.map(c => {
            // Determine priority based on pending order value
            let priority = 1; // Default
            const orderValue = customerPriorityMap[c.id] || 0;

            if (orderValue > 1000) priority = 3; // High priority
            else if (orderValue > 0) priority = 2; // Medium priority

            return {
                id: c.id,
                name: c.name,
                address: c.address || 'Unknown Address',
                latitude: parseFloat(c.latitude),
                longitude: parseFloat(c.longitude),
                priority: priority,
                category: c.customerCategory
            };
        });

        res.json({
            locations,
            stats: {
                totalCustomers: customers.length,
                pendingOrders: pendingOrders.length,
                highPriorityCount: locations.filter(l => l.priority === 3).length
            }
        });

    } catch (error) {
        console.error('Get route optimization data error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// AI Route Optimization (TSP approximation with priority weighting)
router.post('/optimize', async (req, res) => {
    try {
        const { startLocation, locations } = req.body;

        if (!locations || locations.length === 0) {
            return res.status(400).json({ error: 'No locations provided for optimization' });
        }
        if (locations.length > MAX_OPTIMIZATION_LOCATIONS) {
            return res.status(413).json({
                error: `Route optimization is limited to ${MAX_OPTIMIZATION_LOCATIONS} locations per request`
            });
        }

        // Helper function to calculate Haversine distance
        function calculateDistance(lat1, lon1, lat2, lon2) {
            const R = 6371; // km
            const dLat = (lat2 - lat1) * Math.PI / 180;
            const dLon = (lon2 - lon1) * Math.PI / 180;
            const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                Math.sin(dLon / 2) * Math.sin(dLon / 2);
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            return R * c;
        }

        let currentLocation = startLocation || { lat: 25.2048, lng: 55.2708 }; // Default to Dubai center
        let unvisited = [...locations];
        let optimizedRoute = [];
        let totalDistance = 0;

        // Greedy TSP with priority bias
        while (unvisited.length > 0) {
            let nextIndex = 0;
            let bestScore = Infinity; // Lower is better

            for (let i = 0; i < unvisited.length; i++) {
                const loc = unvisited[i];
                const distance = calculateDistance(currentLocation.lat, currentLocation.lng, loc.latitude, loc.longitude);

                // Score = Distance - (Priority * Beta) to favor high priority closer nodes
                // Priority scaling: 1 (Normal) to 3 (High)
                const priorityDiscount = (loc.priority || 1) * 2;
                let score = distance - priorityDiscount;

                if (score < bestScore) {
                    bestScore = score;
                    nextIndex = i;
                }
            }

            const nextLocation = unvisited.splice(nextIndex, 1)[0];
            const actualDistance = calculateDistance(currentLocation.lat, currentLocation.lng, nextLocation.latitude, nextLocation.longitude);

            totalDistance += actualDistance;
            nextLocation.distanceFromPrevious = actualDistance;
            optimizedRoute.push(nextLocation);
            currentLocation = { lat: nextLocation.latitude, lng: nextLocation.longitude };
        }

        res.json({
            optimizedRoute,
            metrics: {
                totalLocations: optimizedRoute.length,
                estimatedDistanceKm: parseFloat(totalDistance.toFixed(2)),
                estimatedTimeMinutes: Math.round(totalDistance * 1.5) // Assuming 40km/h average in city traffic
            }
        });

    } catch (error) {
        console.error('Route optimization error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error during optimization' });
    }
});

module.exports = router;
