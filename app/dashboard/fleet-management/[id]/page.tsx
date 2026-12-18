'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Truck, Edit, User, Fuel, Wrench, Calendar, CheckCircle, AlertTriangle, Clock } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

interface Vehicle {
    id: string;
    vehicle_number: string;
    make_model: string;
    year: number;
    assigned_salesman_name?: string;
    status: string;
    capacity_kg: number;
    capacity_vol?: number;
    createdAt: string;
    updatedAt: string;
}

export default function ViewVehiclePage() {
    const router = useRouter();
    const params = useParams();
    const [vehicle, setVehicle] = useState<Vehicle | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        fetchVehicle();
    }, [params.id]);

    const fetchVehicle = async () => {
        try {
            const data = await apiClient.getVehicle(params.id as string);
            setVehicle(data);
        } catch (error: any) {
            console.error('Error fetching vehicle:', error);
            toast.error(error.message || 'Failed to load vehicle');
        } finally {
            setLoading(false);
        }
    };

    const formatDate = (dateString: string) => {
        return new Date(dateString).toLocaleDateString('en-AE', {
            day: '2-digit',
            month: 'short',
            year: 'numeric'
        });
    };

    const getStatusIcon = (status: string) => {
        switch (status) {
            case 'Active': return CheckCircle;
            case 'Maintenance': return Wrench;
            case 'Inactive': return AlertTriangle;
            default: return Clock;
        }
    };

    const getStatusColor = (status: string) => {
        switch (status) {
            case 'Active': return 'bg-green-900/30 text-green-400 border-green-800';
            case 'Maintenance': return 'bg-yellow-900/30 text-yellow-400 border-yellow-800';
            case 'Inactive': return 'bg-red-900/30 text-red-400 border-red-800';
            default: return 'bg-gray-900/30 text-muted-foreground border-gray-800';
        }
    };

    if (loading) {
        return <div className="p-6">Loading...</div>;
    }

    if (!vehicle) {
        return <div className="p-6">Vehicle not found</div>;
    }

    const StatusIcon = getStatusIcon(vehicle.status);

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" onClick={() => router.back()}>
                        <ArrowLeft className="h-4 w-4 mr-2" />
                        Back
                    </Button>
                    <div>
                        <h1 className="text-3xl font-bold flex items-center gap-2">
                            <Truck className="h-8 w-8 text-blue-400" />
                            {vehicle.vehicle_number}
                        </h1>
                        <p className="text-muted-foreground mt-1">{vehicle.make_model} ({vehicle.year})</p>
                    </div>
                </div>
                <Button onClick={() => router.push(`/dashboard/fleet-management/edit/${vehicle.id}`)}>
                    <Edit className="h-4 w-4 mr-2" />
                    Edit Vehicle
                </Button>
            </div>

            <div className="grid gap-6 md:grid-cols-2">
                <Card className="bg-[#1e1e1e] border-[#2e2e2e]">
                    <CardHeader>
                        <CardTitle>Vehicle Details</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Status</span>
                            <Badge className={`flex items-center gap-1 ${getStatusColor(vehicle.status)}`}>
                                <StatusIcon className="h-3 w-3" />
                                {vehicle.status}
                            </Badge>
                        </div>
                        {vehicle.assigned_salesman_name && (
                            <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Assigned Driver</span>
                                <span className="flex items-center gap-2">
                                    <User className="h-4 w-4" />
                                    {vehicle.assigned_salesman_name}
                                </span>
                            </div>
                        )}
                        <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Capacity</span>
                            <span>{vehicle.capacity_kg} kg</span>
                        </div>
                        {vehicle.capacity_vol && (
                            <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Volume Capacity</span>
                                <span>{vehicle.capacity_vol} m³</span>
                            </div>
                        )}
                    </CardContent>
                </Card>

                <Card className="bg-[#1e1e1e] border-[#2e2e2e]">
                    <CardHeader>
                        <CardTitle>Timestamps</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="flex items-center justify-between">
                            <span className="text-muted-foreground flex items-center gap-2">
                                <Calendar className="h-4 w-4" />
                                Created
                            </span>
                            <span>{formatDate(vehicle.createdAt)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-muted-foreground flex items-center gap-2">
                                <Calendar className="h-4 w-4" />
                                Last Updated
                            </span>
                            <span>{formatDate(vehicle.updatedAt)}</span>
                        </div>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
