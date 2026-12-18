const db = require('../database');

/**
 * Calculate distance between two points using Haversine formula
 * @param {number} lat1 - Latitude of point 1
 * @param {number} lon1 - Longitude of point 1
 * @param {number} lat2 - Latitude of point 2
 * @param {number} lon2 - Longitude of point 2
 * @returns {number} Distance in kilometers
 */
function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371; // Earth's radius in km
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);

    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function toRad(degrees) {
    return degrees * (Math.PI / 180);
}

/**
 * Nearest Neighbor algorithm for route optimization
 * Simple TSP (Traveling Salesman Problem) approximation
 */
function optimizeRouteNearestNeighbor(customers, startLocation) {
    if (customers.length === 0) return [];
    if (customers.length === 1) return customers;

    const optimized = [];
    const unvisited = [...customers];
    let current = startLocation;

    while (unvisited.length > 0) {
        // Find nearest unvisited customer
        let nearestIndex = 0;
        let minDistance = Infinity;

        unvisited.forEach((customer, index) => {
            const distance = calculateDistance(
                current.lat,
                current.lng,
                customer.latitude,
                customer.longitude
            );

            if (distance < minDistance) {
                minDistance = distance;
                nearestIndex = index;
            }
        });

        // Add nearest customer to optimized route
        const nearest = unvisited.splice(nearestIndex, 1)[0];
        optimized.push({
            ...nearest,
            distance_from_previous: minDistance,
        });

        // Update current location
        current = {
            lat: nearest.latitude,
            lng: nearest.longitude,
        };
    }

    return optimized;
}

/**
 * Optimize route for a salesman
 * @param {string} salesmanId - Salesman UUID
 * @param {object} startLocation - Starting location { lat, lng }
 * @returns {Promise<Array>} Optimized customer list with distances
 */
async function optimizeRoute(salesmanId, startLocation = { lat: 25.2048, lng: 55.2708 }) {
    try {
        // Get all customers assigned to this salesman's routes
        // For now, we'll get all active customers
        // TODO: Filter by actual route assignments
        const customers = await db.prisma.customer.findMany({
            where: {
                status: 'active',
                deletedAt: null,
                // Add route filtering here when route assignments are implemented
            },
            select: {
                id: true,
                name: true,
                address: true,
                city: true,
                phone: true,
                email: true,
            },
        });

        // For demo purposes, assign random coordinates to customers
        // In production, these should be stored in the database
        const customersWithCoords = customers.map(customer => ({
            ...customer,
            latitude: 25.2048 + (Math.random() - 0.5) * 0.5, // Dubai area
            longitude: 55.2708 + (Math.random() - 0.5) * 0.5,
        }));

        // Optimize route using nearest neighbor algorithm
        const optimizedRoute = optimizeRouteNearestNeighbor(customersWithCoords, startLocation);

        // Calculate total distance
        const totalDistance = optimizedRoute.reduce(
            (sum, customer) => sum + (customer.distance_from_previous || 0),
            0
        );

        return {
            customers: optimizedRoute,
            total_distance: totalDistance.toFixed(2),
            total_customers: optimizedRoute.length,
            estimated_time_hours: (totalDistance / 40).toFixed(1), // Assuming 40 km/h average
        };
    } catch (error) {
        console.error('Route optimization error:', error);
        throw error;
    }
}

/**
 * Get route statistics for a salesman
 */
async function getRouteStats(salesmanId, date = new Date()) {
    try {
        const startOfDay = new Date(date);
        startOfDay.setHours(0, 0, 0, 0);

        const endOfDay = new Date(date);
        endOfDay.setHours(23, 59, 59, 999);

        // Get orders for the day
        const orders = await db.prisma.order.findMany({
            where: {
                salesmanId,
                orderDate: {
                    gte: startOfDay,
                    lte: endOfDay,
                },
            },
            include: {
                customer: true,
            },
        });

        // Calculate stats
        const totalOrders = orders.length;
        const totalRevenue = orders.reduce((sum, order) => sum + Number(order.totalAmount), 0);
        const uniqueCustomers = new Set(orders.map(o => o.customerId)).size;

        return {
            date: date.toISOString().split('T')[0],
            total_orders: totalOrders,
            total_revenue: totalRevenue,
            unique_customers: uniqueCustomers,
            avg_order_value: totalOrders > 0 ? (totalRevenue / totalOrders).toFixed(2) : 0,
        };
    } catch (error) {
        console.error('Route stats error:', error);
        throw error;
    }
}

module.exports = {
    optimizeRoute,
    getRouteStats,
    calculateDistance,
};
