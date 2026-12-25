'use client';

import { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Route,
  MapPin,
  Clock,
  Fuel,
  TrendingUp,
  Navigation,
  Target,
  Zap,
  AlertCircle,
  CheckCircle
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { routeOptimizer } from '@/lib/route-optimization';
import type { OptimizedRoute, Location } from '@/lib/route-optimization';

export default function RouteOptimizationPage() {
  const [optimizedRoutes, setOptimizedRoutes] = useState<OptimizedRoute[]>([]);
  const [selectedRoute, setSelectedRoute] = useState<OptimizedRoute | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    generateRoutes();
  }, []);

  const generateRoutes = async () => {
    setLoading(true);
    try {
      const response = await apiClient.getRouteOptimizationData();
      const locations = response.locations.map((loc: any) => ({
        ...loc,
        latitude: Number(loc.latitude),
        longitude: Number(loc.longitude)
      }));

      if (locations.length < 2) {
        toast.warning('Not enough customers with location data to optimize routes');
        return;
      }

      const routes = routeOptimizer.generateRouteOptions(locations, 3);
      setOptimizedRoutes(routes);
      setSelectedRoute(routes[0]);
      toast.success(`Generated ${routes.length} route options from ${locations.length} locations`);
    } catch (error) {
      console.error('Error generating routes:', error);
      toast.error('Failed to generate optimized routes');
    } finally {
      setLoading(false);
    }
  };

  const getEfficiencyColor = (score: number) => {
    if (score >= 80) return 'text-green-600 bg-green-100';
    if (score >= 65) return 'text-blue-600 bg-blue-100';
    if (score >= 50) return 'text-yellow-600 bg-yellow-100';
    return 'text-red-600 bg-red-100';
  };

  const formatTime = (isoString: string) => {
    return new Date(isoString).toLocaleTimeString('en-AE', {
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const analysis = useMemo(() => {
    return selectedRoute ? routeOptimizer.analyzeRoute(selectedRoute) : null;
  }, [selectedRoute]);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Route Optimization</h1>
          <p className="text-muted-foreground mt-1">Optimize delivery routes for maximum efficiency</p>
        </div>
        <Button onClick={generateRoutes} disabled={loading}>
          <Navigation className="h-4 w-4 mr-2" />
          {loading ? 'Optimizing...' : 'Generate New Routes'}
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Route Options */}
        <div className="lg:col-span-1">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Route className="h-5 w-5 text-blue-600" />
                Route Options
              </CardTitle>
              <CardDescription>
                Generated route alternatives ranked by efficiency
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {optimizedRoutes.map((route, index) => (
                <div
                  key={route.id}
                  className={`p-4 border rounded-lg cursor-pointer transition-all ${selectedRoute?.id === route.id
                      ? 'border-teal-500 bg-teal-500/10'
                      : 'border-border hover:border-border'
                    }`}
                  onClick={() => setSelectedRoute(route)}
                >
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="font-semibold">Option {index + 1}</h3>
                    <Badge className={getEfficiencyColor(route.optimizationScore)}>
                      {route.optimizationScore}%
                    </Badge>
                  </div>
                  <div className="space-y-1 text-sm text-muted-foreground">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <MapPin className="h-3 w-3" />
                        Distance
                      </span>
                      <span>{route.totalDistance} km</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        Duration
                      </span>
                      <span>{Math.round(route.totalDuration / 60)}h {route.totalDuration % 60}m</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <Fuel className="h-3 w-3" />
                        Fuel Cost
                      </span>
                      <span>AED {route.estimatedFuelCost}</span>
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>

        {/* Route Details */}
        <div className="lg:col-span-2">
          {selectedRoute && (
            <Tabs defaultValue="details" className="space-y-4">
              <TabsList>
                <TabsTrigger value="details">Route Details</TabsTrigger>
                <TabsTrigger value="analysis">Analysis</TabsTrigger>
                <TabsTrigger value="timeline">Timeline</TabsTrigger>
              </TabsList>

              <TabsContent value="details" className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle>Route Overview</CardTitle>
                    <CardDescription>
                      Optimized route with {selectedRoute.stops.length} stops
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                      <div className="text-center">
                        <div className="text-2xl font-bold text-blue-600">{selectedRoute.totalDistance}</div>
                        <div className="text-sm text-muted-foreground">Total Distance (km)</div>
                      </div>
                      <div className="text-center">
                        <div className="text-2xl font-bold text-green-600">
                          {Math.round(selectedRoute.totalDuration / 60)}h {selectedRoute.totalDuration % 60}m
                        </div>
                        <div className="text-sm text-muted-foreground">Total Duration</div>
                      </div>
                      <div className="text-center">
                        <div className="text-2xl font-bold text-orange-600">AED {selectedRoute.estimatedFuelCost}</div>
                        <div className="text-sm text-muted-foreground">Fuel Cost</div>
                      </div>
                      <div className="text-center">
                        <div className="text-2xl font-bold text-purple-600">{selectedRoute.optimizationScore}%</div>
                        <div className="text-sm text-muted-foreground">Efficiency Score</div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <h4 className="font-semibold">Route Stops</h4>
                      {selectedRoute.stops.map((stop, index) => (
                        <div key={stop.location.id} className="flex items-center gap-4 p-3 bg-muted rounded-lg">
                          <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center text-sm font-medium text-blue-600">
                            {stop.order}
                          </div>
                          <div className="flex-1">
                            <h5 className="font-medium">{stop.location.name}</h5>
                            <p className="text-sm text-muted-foreground">{stop.location.address}</p>
                          </div>
                          <div className="text-right text-sm">
                            <div className="font-medium">{formatTime(stop.estimatedArrival)}</div>
                            <div className="text-muted-foreground">{stop.estimatedDuration} min</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="analysis" className="space-y-4">
                {analysis && (
                  <>
                    <Card>
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                          <TrendingUp className="h-5 w-5 text-green-600" />
                          Route Efficiency Analysis
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                          <div className="text-center p-4 bg-blue-500/10 border border-blue-500/20 rounded-lg">
                            <div className="text-2xl font-bold text-blue-600">
                              {analysis.metrics.avgDistanceBetweenStops} km
                            </div>
                            <div className="text-sm text-muted-foreground">Avg Distance Between Stops</div>
                          </div>
                          <div className="text-center p-4 bg-green-500/10 border border-green-500/20 rounded-lg">
                            <div className="text-2xl font-bold text-green-600">
                              {analysis.metrics.fuelEfficiency}
                            </div>
                            <div className="text-sm text-muted-foreground">Fuel Efficiency (km/AED)</div>
                          </div>
                          <div className="text-center p-4 bg-purple-500/10 border border-purple-500/20 rounded-lg">
                            <div className="text-2xl font-bold text-purple-600">
                              {analysis.metrics.timeUtilization}%
                            </div>
                            <div className="text-sm text-muted-foreground">Time Utilization</div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 mb-4">
                          <Badge className={`${getEfficiencyColor(selectedRoute.optimizationScore)} text-lg px-3 py-1`}>
                            {analysis.efficiency} Efficiency
                          </Badge>
                        </div>

                        <div className="space-y-3">
                          <h4 className="font-semibold flex items-center gap-2">
                            <Target className="h-4 w-4" />
                            Optimization Recommendations
                          </h4>
                          {analysis.recommendations.length > 0 ? (
                            analysis.recommendations.map((rec, index) => (
                              <div key={index} className="flex items-start gap-2 p-3 bg-yellow-500/10 border border-yellow-500/20 rounded-lg">
                                <AlertCircle className="h-4 w-4 text-yellow-600 mt-0.5" />
                                <p className="text-sm text-yellow-800">{rec}</p>
                              </div>
                            ))
                          ) : (
                            <div className="flex items-center gap-2 p-3 bg-green-500/10 border border-green-500/20 rounded-lg">
                              <CheckCircle className="h-4 w-4 text-green-600" />
                              <p className="text-sm text-green-800">Route is well optimized - no recommendations needed!</p>
                            </div>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  </>
                )}
              </TabsContent>

              <TabsContent value="timeline" className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Clock className="h-5 w-5 text-blue-600" />
                      Route Timeline
                    </CardTitle>
                    <CardDescription>
                      Detailed schedule with estimated arrival times
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      <div className="flex items-center gap-4 p-3 bg-green-500/10 border border-green-500/20 rounded-lg">
                        <div className="w-3 h-3 bg-green-500 rounded-full"></div>
                        <div className="flex-1">
                          <h5 className="font-medium">Start - Depot</h5>
                          <p className="text-sm text-muted-foreground">Dubai, UAE</p>
                        </div>
                        <div className="text-sm font-medium">08:00 AM</div>
                      </div>

                      {selectedRoute.stops.map((stop, index) => {
                        const arrivalTime = new Date(stop.estimatedArrival);
                        const departureTime = new Date(arrivalTime.getTime() + stop.estimatedDuration * 60000);

                        return (
                          <div key={stop.location.id} className="relative">
                            <div className="absolute left-6 top-0 bottom-0 w-0.5 bg-muted"></div>
                            <div className="flex items-center gap-4 p-3 bg-card border rounded-lg relative">
                              <div className="w-6 h-6 bg-blue-500 rounded-full flex items-center justify-center text-xs font-medium text-white z-10">
                                {stop.order}
                              </div>
                              <div className="flex-1">
                                <h5 className="font-medium">{stop.location.name}</h5>
                                <p className="text-sm text-muted-foreground">{stop.location.address}</p>
                                <div className="flex items-center gap-4 mt-1 text-xs text-muted-foreground">
                                  <span>Arrival: {formatTime(stop.estimatedArrival)}</span>
                                  <span>Departure: {formatTime(departureTime.toISOString())}</span>
                                  <span>Duration: {stop.estimatedDuration} min</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      <div className="flex items-center gap-4 p-3 bg-red-500/10 border border-red-500/20 rounded-lg">
                        <div className="w-3 h-3 bg-red-500 rounded-full"></div>
                        <div className="flex-1">
                          <h5 className="font-medium">Return - Depot</h5>
                          <p className="text-sm text-muted-foreground">End of route</p>
                        </div>
                        <div className="text-sm font-medium">
                          {(() => {
                            const lastStop = selectedRoute.stops[selectedRoute.stops.length - 1];
                            const lastDeparture = new Date(new Date(lastStop.estimatedArrival).getTime() + lastStop.estimatedDuration * 60000);
                            const returnTime = new Date(lastDeparture.getTime() + 30 * 60000); // 30 min return
                            return formatTime(returnTime.toISOString());
                          })()}
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          )}
        </div>
      </div>
    </div>
  );
}