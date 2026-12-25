'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
    MapPin,
    Navigation,
    Truck,
    User,
    Clock,
    AlertTriangle,
    Battery,
    Signal,
    RefreshCw,
    Search
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

interface LiveLocation {
    id: string;
    name: string;
    lastLocation: {
        latitude: string;
        longitude: string;
        speed: string | null;
        heading: string;
        accuracy: string;
        batteryLevel: number | null;
        activityType: string;
        timestamp: string;
        isOffline: boolean;
    } | null;
    status: 'ON_DUTY' | 'OFF_DUTY' | 'OFFLINE';
    checkInTime: string | null;
}

export default function LiveTrackingPage() {
    const [salesmen, setSalesmen] = useState<LiveLocation[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedSalesman, setSelectedSalesman] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState('');

    useEffect(() => {
        fetchLiveLocations();
        const interval = setInterval(fetchLiveLocations, 30000); // Refresh every 30s
        return () => clearInterval(interval);
    }, []);

    const fetchLiveLocations = async () => {
        try {
            const data = await apiClient.getLiveLocations();
            setSalesmen(data);
        } catch (error) {
            console.error('Error fetching live locations:', error);
            // toast.error('Failed to update live locations');
        } finally {
            setLoading(false);
        }
    };

    const filteredSalesmen = salesmen.filter(s =>
        s.name.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const placed = salesmen.filter(s => s.lastLocation).map(s => ({ lat: Number(s.lastLocation!.latitude), lng: Number(s.lastLocation!.longitude) }));
    const around = (values: number[]) => { const lo = Math.min(...values), hi = Math.max(...values); const span = Math.max(hi - lo, 0.02); return { min: (lo + hi) / 2 - span / 2, span }; };
    const latR = placed.length ? around(placed.map(p => p.lat)) : { min: 0, span: 1 };
    const lngR = placed.length ? around(placed.map(p => p.lng)) : { min: 0, span: 1 };
    const bounds = { minLat: latR.min, latSpan: latR.span, minLng: lngR.min, lngSpan: lngR.span };
    const chosen = salesmen.find(s => s.id === selectedSalesman && s.lastLocation);

    const activeCount = salesmen.filter(s => s.status === 'ON_DUTY').length;

    return (
        <div className="p-6 space-y-6 h-[calc(100vh-4rem)] flex flex-col">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold text-slate-100">Live Geo-Tracking</h1>
                    <p className="text-slate-400 mt-1">Monitor field force location and attendance in real-time</p>
                </div>
                <div className="flex items-center gap-3">
                    <Badge variant="outline" className="bg-slate-900/50 border-slate-700 text-slate-300 px-3 py-1">
                        <span className="w-2 h-2 rounded-full bg-green-500 mr-2 animate-pulse" />
                        {activeCount} Active
                    </Badge>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={fetchLiveLocations}
                        className="border-slate-700 hover:bg-slate-800"
                    >
                        <RefreshCw className="h-4 w-4 mr-2" />
                        Refresh
                    </Button>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 flex-1 min-h-0">
                {/* Sidebar List */}
                <Card className="glass-card border-slate-800 flex flex-col h-full lg:col-span-1">
                    <CardHeader className="pb-3 border-b border-slate-800">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400 h-4 w-4" />
                            <Input
                                placeholder="Search salesman..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="pl-10 bg-slate-900/50 border-slate-700 text-slate-100"
                            />
                        </div>
                    </CardHeader>
                    <CardContent className="flex-1 p-0 min-h-0">
                        <ScrollArea className="h-full">
                            <div className="divide-y divide-slate-800">
                                {filteredSalesmen.map(salesman => (
                                    <div
                                        key={salesman.id}
                                        onClick={() => setSelectedSalesman(salesman.id)}
                                        className={`p-4 cursor-pointer hover:bg-slate-800/50 transition-colors ${selectedSalesman === salesman.id ? 'bg-slate-800/80 border-l-2 border-blue-500' : ''
                                            }`}
                                    >
                                        <div className="flex items-start justify-between mb-2">
                                            <div className="font-medium text-slate-200">{salesman.name}</div>
                                            <Badge
                                                variant={salesman.status === 'ON_DUTY' ? 'default' : 'secondary'}
                                                className={salesman.status === 'ON_DUTY' ? 'bg-green-500/20 text-green-400' : 'bg-slate-700 text-slate-400'}
                                            >
                                                {salesman.status.replace('_', ' ')}
                                            </Badge>
                                        </div>

                                        <div className="space-y-1 text-xs text-slate-400">
                                            {salesman.lastLocation ? (
                                                <>
                                                    <div className="flex items-center gap-2">
                                                        <MapPin className="h-3 w-3" />
                                                        <span>
                                                            {Number(salesman.lastLocation.latitude).toFixed(4)},
                                                            {Number(salesman.lastLocation.longitude).toFixed(4)}
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center justify-between mt-2">
                                                        <div className="flex items-center gap-1" title="Speed">
                                                            <Navigation className="h-3 w-3" />
                                                            {salesman.lastLocation.speed == null ? '—' : `${Number(salesman.lastLocation.speed).toFixed(0)} km/h`}
                                                        </div>
                                                        <div className="flex items-center gap-1" title="Battery">
                                                            <Battery className="h-3 w-3" />
                                                            {salesman.lastLocation.batteryLevel == null ? '—' : `${salesman.lastLocation.batteryLevel}%`}
                                                        </div>
                                                        <div className="flex items-center gap-1" title="Last Update">
                                                            <Clock className="h-3 w-3" />
                                                            {new Date(salesman.lastLocation.timestamp).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                                        </div>
                                                    </div>
                                                </>
                                            ) : (
                                                <div className="flex items-center gap-2 text-slate-500">
                                                    <Signal className="h-3 w-3" />
                                                    No location data
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ))}

                                {filteredSalesmen.length === 0 && (
                                    <div className="p-8 text-center text-slate-500">
                                        No salesmen found
                                    </div>
                                )}
                            </div>
                        </ScrollArea>
                    </CardContent>
                </Card>

                {/* Map View */}
                <Card className="glass-card border-slate-800 lg:col-span-3 relative overflow-hidden flex flex-col">
                    <div className="absolute inset-0 bg-slate-950">
                        {/* Grid Pattern */}
                        <div className="absolute inset-0 opacity-20"
                            style={{ backgroundImage: 'radial-gradient(#4b5563 1px, transparent 1px)', backgroundSize: '30px 30px' }}>
                        </div>

                        {/* Positions relative to each other; the selected one opens on a real map */}
                        {salesmen.map(salesman => {
                            if (!salesman.lastLocation) return null;

                            const lat = Number(salesman.lastLocation.latitude);
                            const lng = Number(salesman.lastLocation.longitude);
                            const top = 90 - ((lat - bounds.minLat) / bounds.latSpan) * 80;
                            const left = 8 + ((lng - bounds.minLng) / bounds.lngSpan) * 80;

                            const isSelected = selectedSalesman === salesman.id;

                            return (
                                <div
                                    key={salesman.id}
                                    className={`absolute transition-all duration-1000 ease-linear flex flex-col items-center cursor-pointer z-10 ${isSelected ? 'z-20 scale-110' : ''}`}
                                    style={{ top: `${top}%`, left: `${left}%` }}
                                    onClick={() => setSelectedSalesman(salesman.id)}
                                >
                                    <div className="relative group">
                                        <div className={`w-10 h-10 rounded-full flex items-center justify-center shadow-lg border-2 ${salesman.status === 'ON_DUTY'
                                                ? 'bg-blue-600 border-blue-400 shadow-blue-500/30'
                                                : 'bg-slate-700 border-slate-500'
                                            }`}>
                                            <Truck className="h-5 w-5 text-white" />
                                        </div>

                                        {/* Pulse Effect for Active */}
                                        {salesman.status === 'ON_DUTY' && (
                                            <div className="absolute inset-0 rounded-full bg-blue-500 animate-ping opacity-75" />
                                        )}

                                        {/* Tooltip */}
                                        <div className={`absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-foreground text-xs text-background px-3 py-2 rounded-lg border border-slate-700 whitespace-nowrap backdrop-blur-md ${isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} transition-opacity pointer-events-none`}>
                                            <p className="font-bold text-sm mb-1">{salesman.name}</p>
                                            <div className="flex items-center gap-3 opacity-80">
                                                <span>{salesman.lastLocation.speed == null ? '—' : `${Number(salesman.lastLocation.speed).toFixed(0)} km/h`}</span>
                                                <span>•</span>
                                                <span>{salesman.lastLocation.batteryLevel == null ? '—' : `${salesman.lastLocation.batteryLevel == null ? '—' : `${salesman.lastLocation.batteryLevel}%`} Bat`}</span>
                                            </div>
                                            {salesman.checkInTime && (
                                                <div className="mt-1 text-slate-400 text-[10px]">
                                                    In: {new Date(salesman.checkInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Map Controls Overlay */}
                    <div className="absolute bottom-6 right-6 flex flex-col gap-2">
                        {chosen ? <Button asChild size="sm" variant="secondary"><a target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${chosen.lastLocation!.latitude},${chosen.lastLocation!.longitude}`}><MapPin className="mr-2 h-4 w-4" />{`Open ${chosen.name} on the map`}</a></Button>
                          : <span className="rounded-md border border-border bg-card px-3 py-2 text-xs text-muted-foreground">{placed.length ? 'Shows positions relative to each other. Select a salesman to open the real map.' : 'No positions received yet'}</span>}
                    </div>

                    {/* Legend */}
                    <div className="absolute top-6 right-6 bg-slate-900/80 backdrop-blur p-3 rounded-lg border border-slate-800">
                        <div className="flex items-center gap-2 mb-2">
                            <div className="w-3 h-3 rounded-full bg-blue-500 animate-pulse"></div>
                            <span className="text-xs text-slate-300">Active (Moving)</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="w-3 h-3 rounded-full bg-slate-600"></div>
                            <span className="text-xs text-slate-300">Inactive/Offline</span>
                        </div>
                    </div>
                </Card>
            </div>
        </div>
    );
}
