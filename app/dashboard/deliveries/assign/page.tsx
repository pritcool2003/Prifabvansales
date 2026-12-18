'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowLeft, Truck, User } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

export default function AssignDeliveryPage() {
    const router = useRouter();
    const [deliveries, setDeliveries] = useState<any[]>([]);
    const [drivers, setDrivers] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedDriver, setSelectedDriver] = useState('');
    const [selectedDeliveries, setSelectedDeliveries] = useState<string[]>([]);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            const [deliveriesData, driversData] = await Promise.all([
                apiClient.request('/api/deliveries?status=PENDING'),
                apiClient.request('/api/users?role=SALESMAN') // Assuming salesmen are drivers for now
            ]);
            setDeliveries(deliveriesData);
            setDrivers(driversData);
        } catch (error) {
            toast.error('Failed to load data');
        } finally {
            setLoading(false);
        }
    };

    const handleToggleDelivery = (id: string) => {
        setSelectedDeliveries(prev =>
            prev.includes(id) ? prev.filter(d => d !== id) : [...prev, id]
        );
    };

    const handleAssign = async () => {
        if (!selectedDriver) {
            toast.error('Please select a driver');
            return;
        }
        if (selectedDeliveries.length === 0) {
            toast.error('Please select at least one delivery');
            return;
        }

        setSubmitting(true);
        try {
            // In a real app, we would have a bulk update endpoint
            // For now, we'll update one by one
            await Promise.all(selectedDeliveries.map(id =>
                apiClient.request(`/api/deliveries/${id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ status: 'IN_TRANSIT', driverId: selectedDriver })
                })
            ));
            toast.success('Deliveries assigned successfully');
            router.push('/dashboard/deliveries');
        } catch (error) {
            toast.error('Failed to assign deliveries');
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) return <div className="p-6">Loading...</div>;

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <div>
                    <h1 className="text-3xl font-bold text-foreground">Assign Deliveries</h1>
                    <p className="text-muted-foreground mt-1">Assign pending deliveries to drivers</p>
                </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
                <div className="lg:col-span-2 space-y-4">
                    <Card>
                        <CardHeader>
                            <CardTitle>Pending Deliveries</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="space-y-4">
                                {deliveries.map((delivery) => (
                                    <div key={delivery.id} className="flex items-start gap-4 p-4 border rounded-lg hover:bg-muted">
                                        <Checkbox
                                            checked={selectedDeliveries.includes(delivery.id)}
                                            onCheckedChange={() => handleToggleDelivery(delivery.id)}
                                        />
                                        <div className="flex-1">
                                            <div className="flex justify-between">
                                                <h3 className="font-medium">{delivery.invoice.customer.name}</h3>
                                                <span className="text-sm text-muted-foreground">{delivery.invoice.invoiceNumber}</span>
                                            </div>
                                            <p className="text-sm text-muted-foreground mt-1">{delivery.invoice.customer.address}</p>
                                            <div className="mt-2 text-xs text-muted-foreground">
                                                Scheduled: {new Date(delivery.scheduledDate).toLocaleDateString()}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                                {deliveries.length === 0 && (
                                    <p className="text-center text-muted-foreground py-8">No pending deliveries</p>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                </div>

                <div>
                    <Card>
                        <CardHeader>
                            <CardTitle>Assignment Details</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            <div className="space-y-2">
                                <label className="text-sm font-medium">Select Driver</label>
                                <Select value={selectedDriver} onValueChange={setSelectedDriver}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Choose driver..." />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {drivers.map(driver => (
                                            <SelectItem key={driver.id} value={driver.id}>
                                                <div className="flex items-center gap-2">
                                                    <User className="h-4 w-4" />
                                                    {driver.name}
                                                </div>
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="bg-[#262626] border border-[#2e2e2e] p-4 rounded-lg space-y-2">
                                <div className="flex justify-between text-sm">
                                    <span className="text-muted-foreground">Selected Deliveries:</span>
                                    <span className="font-bold text-white">{selectedDeliveries.length}</span>
                                </div>
                            </div>

                            <Button
                                className="w-full"
                                onClick={handleAssign}
                                disabled={submitting || selectedDeliveries.length === 0 || !selectedDriver}
                            >
                                <Truck className="h-4 w-4 mr-2" />
                                Assign & Dispatch
                            </Button>
                        </CardContent>
                    </Card>
                </div>
            </div>
        </div>
    );
}
