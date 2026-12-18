'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Truck,
  Plus,
  Search,
  Edit,
  Eye,
  User,
  Fuel,
  Wrench,
  MapPin,
  AlertTriangle,
  CheckCircle,
  Clock
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

interface Vehicle {
  id: string;
  vehicle_number: string;
  make_model: string;
  year: number;
  assigned_salesman_id?: string;
  assigned_salesman_name?: string;
  status: string;
  capacity_kg: number;
  capacity_vol?: number;
  createdAt: string;
}

export default function FleetManagementPage() {
  const router = useRouter();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    fetchVehicles();
  }, []);

  const fetchVehicles = async () => {
    try {
      const data = await apiClient.getVehicles();
      setVehicles(data);
    } catch (error: any) {
      console.error('Error fetching vehicles:', error);
      toast.error(error.message || 'Failed to load vehicles');
    } finally {
      setLoading(false);
    }
  };

  const filteredVehicles = vehicles.filter(vehicle =>
    vehicle.vehicle_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
    vehicle.make_model.toLowerCase().includes(searchTerm.toLowerCase()) ||
    vehicle.assigned_salesman_name?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'Active': return 'bg-green-900/30 text-green-400 border-green-800';
      case 'Maintenance': return 'bg-yellow-900/30 text-yellow-400 border-yellow-800';
      case 'Inactive': return 'bg-red-900/30 text-red-400 border-red-800';
      default: return 'bg-gray-900/30 text-muted-foreground border-gray-800';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Active': return CheckCircle;
      case 'Maintenance': return Wrench;
      case 'Inactive': return AlertTriangle;
      default: return Clock;
    }
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
            <Card key={i} className="bg-[#1e1e1e] border-[#2e2e2e]">
              <CardHeader>
                <div className="h-4 bg-gray-700 rounded animate-pulse mb-2"></div>
                <div className="h-3 bg-gray-700 rounded animate-pulse"></div>
              </CardHeader>
              <CardContent>
                <div className="h-3 bg-gray-700 rounded animate-pulse"></div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Fleet Management</h1>
          <p className="text-muted-foreground mt-1">Monitor and manage your vehicle fleet</p>
        </div>
        <Button className="flex items-center gap-2" onClick={() => router.push('/dashboard/fleet-management/add')}>
          <Plus className="h-4 w-4" />
          Add Vehicle
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search vehicles..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10 bg-[#262626] border-[#3e3e3e]"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredVehicles.length} vehicles
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredVehicles.map((vehicle) => {
          const StatusIcon = getStatusIcon(vehicle.status);

          return (
            <Card key={vehicle.id} className="bg-[#1e1e1e] border-[#2e2e2e] hover:border-[#3e3e3e] transition-colors">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Truck className="h-5 w-5 text-blue-400" />
                      {vehicle.vehicle_number}
                    </CardTitle>
                    <CardDescription className="text-sm text-muted-foreground">
                      {vehicle.make_model} ({vehicle.year})
                    </CardDescription>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/fleet-management/${vehicle.id}`)}>
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/fleet-management/edit/${vehicle.id}`)}>
                      <Edit className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between">
                  <Badge className={`flex items-center gap-1 ${getStatusColor(vehicle.status)}`}>
                    <StatusIcon className="h-3 w-3" />
                    {vehicle.status}
                  </Badge>
                </div>

                {vehicle.assigned_salesman_name && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <User className="h-4 w-4" />
                    {vehicle.assigned_salesman_name}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="font-medium">Capacity</p>
                    <p className="text-muted-foreground">{vehicle.capacity_kg} kg</p>
                  </div>
                  {vehicle.capacity_vol && (
                    <div>
                      <p className="font-medium">Volume</p>
                      <p className="text-muted-foreground">{vehicle.capacity_vol} m³</p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {filteredVehicles.length === 0 && (
        <div className="text-center py-12">
          <Truck className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium mb-2">No vehicles found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by adding your first vehicle.'}
          </p>
          <Button onClick={() => router.push('/dashboard/fleet-management/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Add Vehicle
          </Button>
        </div>
      )}
    </div>
  );
}