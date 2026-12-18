'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Truck, Save } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

interface Salesman {
    id: string;
    name: string;
}

export default function EditVehiclePage() {
    const router = useRouter();
    const params = useParams();
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);
    const [salesmen, setSalesmen] = useState<Salesman[]>([]);
    const [formData, setFormData] = useState({
        plateNumber: '',
        model: '',
        capacityKg: 1000,
        capacityVol: 0,
        salesmanId: ''
    });

    useEffect(() => {
        fetchData();
    }, [params.id]);

    const fetchData = async () => {
        try {
            const [vehicleData, salesmenData] = await Promise.all([
                apiClient.getVehicle(params.id as string),
                apiClient.getUsers('SALESMAN')
            ]);

            setFormData({
                plateNumber: vehicleData.vehicle_number,
                model: vehicleData.make_model,
                capacityKg: vehicleData.capacity_kg,
                capacityVol: vehicleData.capacity_vol || 0,
                salesmanId: vehicleData.assigned_salesman_id || ''
            });
            setSalesmen(salesmenData);
        } catch (error: any) {
            console.error('Error fetching data:', error);
            toast.error(error.message || 'Failed to load vehicle');
        } finally {
            setFetching(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.plateNumber) {
            toast.error('Please enter a plate number');
            return;
        }

        setLoading(true);
        try {
            await apiClient.updateVehicle(params.id as string, {
                plateNumber: formData.plateNumber,
                model: formData.model,
                capacityKg: formData.capacityKg,
                capacityVol: formData.capacityVol || null,
                salesmanId: formData.salesmanId || null
            });
            toast.success('Vehicle updated successfully');
            router.push('/dashboard/fleet-management');
        } catch (error: any) {
            toast.error(error.message || 'Failed to update vehicle');
        } finally {
            setLoading(false);
        }
    };

    if (fetching) {
        return <div className="p-6">Loading...</div>;
    }

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <div>
                    <h1 className="text-3xl font-bold">Edit Vehicle</h1>
                    <p className="text-muted-foreground mt-1">Update vehicle information</p>
                </div>
            </div>

            <form onSubmit={handleSubmit}>
                <Card className="bg-[#1e1e1e] border-[#2e2e2e]">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <Truck className="h-5 w-5 text-blue-400" />
                            Vehicle Information
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-6">
                        <div className="grid gap-4 md:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="plateNumber">Plate Number *</Label>
                                <Input
                                    id="plateNumber"
                                    placeholder="e.g., DXB-A-12345"
                                    value={formData.plateNumber}
                                    onChange={(e) => setFormData({ ...formData, plateNumber: e.target.value })}
                                    className="bg-[#262626] border-[#3e3e3e]"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="model">Make & Model</Label>
                                <Input
                                    id="model"
                                    placeholder="e.g., Toyota Hiace"
                                    value={formData.model}
                                    onChange={(e) => setFormData({ ...formData, model: e.target.value })}
                                    className="bg-[#262626] border-[#3e3e3e]"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="capacityKg">Capacity (kg)</Label>
                                <Input
                                    id="capacityKg"
                                    type="number"
                                    value={formData.capacityKg}
                                    onChange={(e) => setFormData({ ...formData, capacityKg: parseInt(e.target.value) })}
                                    className="bg-[#262626] border-[#3e3e3e]"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="capacityVol">Volume Capacity (m³)</Label>
                                <Input
                                    id="capacityVol"
                                    type="number"
                                    step="0.1"
                                    value={formData.capacityVol}
                                    onChange={(e) => setFormData({ ...formData, capacityVol: parseFloat(e.target.value) })}
                                    className="bg-[#262626] border-[#3e3e3e]"
                                />
                            </div>
                            <div className="space-y-2 md:col-span-2">
                                <Label htmlFor="salesmanId">Assign to Salesman</Label>
                                <Select value={formData.salesmanId || 'none'} onValueChange={(value) => setFormData({ ...formData, salesmanId: value === 'none' ? '' : value })}>
                                    <SelectTrigger className="bg-[#262626] border-[#3e3e3e]">
                                        <SelectValue placeholder="Select a salesman (optional)" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="none">None</SelectItem>
                                        {salesmen.map(salesman => (
                                            <SelectItem key={salesman.id} value={salesman.id}>
                                                {salesman.name}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>

                        <div className="flex justify-end gap-4">
                            <Button type="button" variant="outline" onClick={() => router.back()}>
                                Cancel
                            </Button>
                            <Button type="submit" disabled={loading}>
                                <Save className="h-4 w-4 mr-2" />
                                {loading ? 'Saving...' : 'Save Changes'}
                            </Button>
                        </div>
                    </CardContent>
                </Card>
            </form>
        </div>
    );
}
