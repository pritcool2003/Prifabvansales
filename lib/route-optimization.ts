// Route optimization utility for journey planning and delivery routes
export interface Location {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  priority?: number;
  timeWindow?: {
    start: string;
    end: string;
  };
}

export interface RouteStop {
  location: Location;
  estimatedArrival: string;
  estimatedDuration: number; // minutes
  order: number;
}

export interface OptimizedRoute {
  id: string;
  salesmanId: string;
  stops: RouteStop[];
  totalDistance: number; // km
  totalDuration: number; // minutes
  estimatedFuelCost: number;
  optimizationScore: number; // 0-100
}

class RouteOptimizer {
  private fuelCostPerKm = 0.8; // AED per km
  private averageSpeed = 40; // km/h in city

  // Simple distance calculation using Haversine formula
  private calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // Earth's radius in km
    const dLat = this.toRad(lat2 - lat1);
    const dLon = this.toRad(lon2 - lon1);
    const a = 
      Math.sin(dLat/2) * Math.sin(dLat/2) +
      Math.cos(this.toRad(lat1)) * Math.cos(this.toRad(lat2)) * 
      Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  }

  private toRad(degrees: number): number {
    return degrees * (Math.PI / 180);
  }

  // Nearest neighbor algorithm for route optimization
  optimizeRoute(locations: Location[], startLocation?: Location): OptimizedRoute {
    if (locations.length === 0) {
      throw new Error('No locations provided for optimization');
    }

    const depot = startLocation || {
      id: 'depot',
      name: 'Depot',
      address: 'Dubai, UAE',
      latitude: 25.2048,
      longitude: 55.2708
    };

    let unvisited = [...locations];
    let currentLocation = depot;
    const optimizedStops: RouteStop[] = [];
    let totalDistance = 0;
    let currentTime = new Date();
    currentTime.setHours(8, 0, 0, 0); // Start at 8 AM

    while (unvisited.length > 0) {
      let nearestLocation = unvisited[0];
      let nearestDistance = this.calculateDistance(
        currentLocation.latitude,
        currentLocation.longitude,
        nearestLocation.latitude,
        nearestLocation.longitude
      );

      // Find nearest unvisited location
      for (let i = 1; i < unvisited.length; i++) {
        const distance = this.calculateDistance(
          currentLocation.latitude,
          currentLocation.longitude,
          unvisited[i].latitude,
          unvisited[i].longitude
        );

        if (distance < nearestDistance) {
          nearestLocation = unvisited[i];
          nearestDistance = distance;
        }
      }

      // Calculate travel time and arrival
      const travelTimeMinutes = (nearestDistance / this.averageSpeed) * 60;
      currentTime = new Date(currentTime.getTime() + travelTimeMinutes * 60000);

      optimizedStops.push({
        location: nearestLocation,
        estimatedArrival: currentTime.toISOString(),
        estimatedDuration: 30, // 30 minutes per stop
        order: optimizedStops.length + 1
      });

      // Add service time
      currentTime = new Date(currentTime.getTime() + 30 * 60000);

      totalDistance += nearestDistance;
      currentLocation = nearestLocation;
      unvisited = unvisited.filter(loc => loc.id !== nearestLocation.id);
    }

    // Return to depot
    const returnDistance = this.calculateDistance(
      currentLocation.latitude,
      currentLocation.longitude,
      depot.latitude,
      depot.longitude
    );
    totalDistance += returnDistance;

    const totalDuration = optimizedStops.reduce((sum, stop) => sum + stop.estimatedDuration, 0) +
                         (totalDistance / this.averageSpeed) * 60;

    const estimatedFuelCost = totalDistance * this.fuelCostPerKm;
    
    // Calculate optimization score (simplified)
    const baseDistance = locations.length * 20; // Assume 20km average between stops
    const optimizationScore = Math.max(0, Math.min(100, 
      ((baseDistance - totalDistance) / baseDistance) * 100 + 50
    ));

    return {
      id: `route-${Date.now()}`,
      salesmanId: '',
      stops: optimizedStops,
      totalDistance: Math.round(totalDistance * 100) / 100,
      totalDuration: Math.round(totalDuration),
      estimatedFuelCost: Math.round(estimatedFuelCost * 100) / 100,
      optimizationScore: Math.round(optimizationScore)
    };
  }

  // Generate multiple route options
  generateRouteOptions(locations: Location[], count: number = 3): OptimizedRoute[] {
    const routes: OptimizedRoute[] = [];
    
    for (let i = 0; i < count; i++) {
      // Shuffle locations for different starting points
      const shuffled = [...locations].sort(() => Math.random() - 0.5);
      const route = this.optimizeRoute(shuffled);
      route.id = `route-option-${i + 1}`;
      routes.push(route);
    }

    // Sort by optimization score
    return routes.sort((a, b) => b.optimizationScore - a.optimizationScore);
  }

  // Analyze route efficiency
  analyzeRoute(route: OptimizedRoute): {
    efficiency: 'Excellent' | 'Good' | 'Fair' | 'Poor';
    recommendations: string[];
    metrics: {
      avgDistanceBetweenStops: number;
      fuelEfficiency: number;
      timeUtilization: number;
    };
  } {
    const avgDistanceBetweenStops = route.totalDistance / Math.max(1, route.stops.length);
    const fuelEfficiency = route.totalDistance / route.estimatedFuelCost;
    const timeUtilization = (route.stops.length * 30) / route.totalDuration * 100;

    let efficiency: 'Excellent' | 'Good' | 'Fair' | 'Poor' = 'Poor';
    if (route.optimizationScore >= 80) efficiency = 'Excellent';
    else if (route.optimizationScore >= 65) efficiency = 'Good';
    else if (route.optimizationScore >= 50) efficiency = 'Fair';

    const recommendations: string[] = [];
    
    if (avgDistanceBetweenStops > 15) {
      recommendations.push('Consider grouping nearby customers to reduce travel distance');
    }
    
    if (timeUtilization < 60) {
      recommendations.push('Route has low time utilization - consider adding more stops');
    }
    
    if (route.estimatedFuelCost > route.stops.length * 10) {
      recommendations.push('High fuel cost per stop - optimize route sequence');
    }

    return {
      efficiency,
      recommendations,
      metrics: {
        avgDistanceBetweenStops: Math.round(avgDistanceBetweenStops * 100) / 100,
        fuelEfficiency: Math.round(fuelEfficiency * 100) / 100,
        timeUtilization: Math.round(timeUtilization * 100) / 100
      }
    };
  }
}

export const routeOptimizer = new RouteOptimizer();

// Mock data for testing
export const mockLocations: Location[] = [
  {
    id: '1',
    name: 'ABC Store',
    address: 'Dubai Marina, Dubai',
    latitude: 25.0772,
    longitude: 55.1392,
    priority: 1
  },
  {
    id: '2',
    name: 'XYZ Mart',
    address: 'Jumeirah Beach Road, Dubai',
    latitude: 25.2285,
    longitude: 55.2708,
    priority: 2
  },
  {
    id: '3',
    name: 'PQR Shop',
    address: 'Al Barsha, Dubai',
    latitude: 25.1124,
    longitude: 55.1962,
    priority: 1
  },
  {
    id: '4',
    name: 'DEF Market',
    address: 'Business Bay, Dubai',
    latitude: 25.1870,
    longitude: 55.2708,
    priority: 3
  },
  {
    id: '5',
    name: 'GHI Store',
    address: 'Downtown Dubai',
    latitude: 25.1972,
    longitude: 55.2744,
    priority: 2
  }
];