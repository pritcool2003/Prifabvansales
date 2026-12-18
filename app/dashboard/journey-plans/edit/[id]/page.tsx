'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowLeft, Save, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

interface CustomerStop {
    customer_id: string;
    visit_order: number;
    estimated_time: string;
    notes: string;
}

export default function EditJourneyPlanPage({ params }: { params: { id: string } }) {
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [customerStops, setCustomerStops] = useState<CustomerStop[]>([
        { customer_id: '', visit_order: 1, estimated_time: '', notes: '' }
    ]);
    const [formData, setFormData] = useState({
        plan_name: '',
        salesman_id: '',
        start_date: '',
        end_date: '',
        description: '',
        is_recurring: false,
        recurring_pattern: 'weekly'
    });

    useEffect(() => {
        // Mock fetch data
        setTimeout(() => {
            // In a real app, fetch based on params.id
            setFormData({
                plan_name: 'Mumbai Route A',
                salesman_id: 'sales-1',
                start_date: '2024-01-15',
                end_date: '2024-01-19',
                description: 'Weekly route covering Andheri to Bandra area',
                is_recurring: true,
                recurring_pattern: 'weekly'
            });
            setCustomerStops([
                { customer_id: 'cust-1', visit_order: 1, estimated_time: '09:00', notes: 'First stop of the day' },
                { customer_id: 'cust-2', visit_order: 2, estimated_time: '10:30', notes: 'Large order expected' },
                { customer_id: 'cust-3', visit_order: 3, estimated_time: '12:00', notes: 'Payment collection' }
            ]);
            setLoading(false);
        }, 1000);
    }, [params.id]);

    const addCustomerStop = () => {
        setCustomerStops([...customerStops, {
            customer_id: '',
            visit_order: customerStops.length + 1,
            estimated_time: '',
            notes: ''
        }]);
    };

    const removeCustomerStop = (index: number) => {
        if (customerStops.length > 1) {
            const updatedStops = customerStops.filter((_, i) => i !== index);
            // Reorder visit orders
            updatedStops.forEach((stop, i) => {
                stop.visit_order = i + 1;
            });
            setCustomerStops(updatedStops);
        }
    };

    const updateCustomerStop = (index: number, field: keyof CustomerStop, value: string | number) => {
        const updatedStops = [...customerStops];
        updatedStops[index] = { ...updatedStops[index], [field]: value };
        setCustomerStops(updatedStops);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            // API call would go here
            const journeyPlanData = {
                ...formData,
                customer_stops: customerStops.filter(stop => stop.customer_id)
            };

            toast.success('Journey plan updated successfully');
            router.push('/dashboard/journey-plans');
        } catch (error: any) {
            toast.error(error.message || 'Failed to update journey plan');
        } finally {
            setLoading(false);
        }
    };

    const handleChange = (field: string, value: string | boolean) => {
        setFormData(prev => ({ ...prev, [field]: value }));
    };

    if (loading) {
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
                    <h1 className="text-3xl font-bold text-foreground">Edit Journey Plan</h1>
                    <p className="text-muted-foreground mt-1">Update journey plan details</p>
                </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-6">
                <Card>
                    <CardHeader>
                        <CardTitle>Journey Plan Information</CardTitle>
                        <CardDescription>Basic details about the journey plan</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="plan_name">Plan Name *</Label>
                                <Input
                                    id="plan_name"
                                    value={formData.plan_name}
                                    onChange={(e) => handleChange('plan_name', e.target.value)}
                                    required
                                    placeholder="e.g., Mumbai Route A - Week 1"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="salesman_id">Assigned Salesman *</Label>
                                <Select value={formData.salesman_id} onValueChange={(value) => handleChange('salesman_id', value)}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select a salesman" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="sales-1">John Doe</SelectItem>
                                        <SelectItem value="sales-2">Jane Smith</SelectItem>
                                        <SelectItem value="sales-3">Mike Johnson</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="start_date">Start Date *</Label>
                                <Input
                                    id="start_date"
                                    type="date"
                                    value={formData.start_date}
                                    onChange={(e) => handleChange('start_date', e.target.value)}
                                    required
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="end_date">End Date *</Label>
                                <Input
                                    id="end_date"
                                    type="date"
                                    value={formData.end_date}
                                    onChange={(e) => handleChange('end_date', e.target.value)}
                                    required
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="description">Description</Label>
                            <Textarea
                                id="description"
                                value={formData.description}
                                onChange={(e) => handleChange('description', e.target.value)}
                                rows={3}
                                placeholder="Describe the journey plan objectives and notes"
                            />
                        </div>

                        <div className="flex items-center space-x-2">
                            <Checkbox
                                id="is_recurring"
                                checked={formData.is_recurring}
                                onCheckedChange={(checked) => handleChange('is_recurring', checked as boolean)}
                            />
                            <Label htmlFor="is_recurring">Recurring Plan</Label>
                        </div>

                        {formData.is_recurring && (
                            <div className="space-y-2">
                                <Label htmlFor="recurring_pattern">Recurring Pattern</Label>
                                <Select value={formData.recurring_pattern} onValueChange={(value) => handleChange('recurring_pattern', value)}>
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="daily">Daily</SelectItem>
                                        <SelectItem value="weekly">Weekly</SelectItem>
                                        <SelectItem value="monthly">Monthly</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                        )}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <div className="flex items-center justify-between">
                            <div>
                                <CardTitle>Customer Stops</CardTitle>
                                <CardDescription>Plan the sequence of customer visits</CardDescription>
                            </div>
                            <Button type="button" onClick={addCustomerStop} size="sm">
                                <Plus className="h-4 w-4 mr-2" />
                                Add Stop
                            </Button>
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {customerStops.map((stop, index) => (
                            <div key={index} className="grid grid-cols-1 md:grid-cols-5 gap-4 p-4 border rounded-lg">
                                <div>
                                    <Label>Visit Order</Label>
                                    <Input
                                        type="number"
                                        min="1"
                                        value={stop.visit_order}
                                        onChange={(e) => updateCustomerStop(index, 'visit_order', parseInt(e.target.value) || 1)}
                                    />
                                </div>
                                <div>
                                    <Label>Customer</Label>
                                    <Select
                                        value={stop.customer_id}
                                        onValueChange={(value) => updateCustomerStop(index, 'customer_id', value)}
                                    >
                                        <SelectTrigger>
                                            <SelectValue placeholder="Select customer" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="cust-1">ABC Store</SelectItem>
                                            <SelectItem value="cust-2">XYZ Mart</SelectItem>
                                            <SelectItem value="cust-3">PQR Shop</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div>
                                    <Label>Estimated Time</Label>
                                    <Input
                                        type="time"
                                        value={stop.estimated_time}
                                        onChange={(e) => updateCustomerStop(index, 'estimated_time', e.target.value)}
                                    />
                                </div>
                                <div>
                                    <Label>Notes</Label>
                                    <Input
                                        value={stop.notes}
                                        onChange={(e) => updateCustomerStop(index, 'notes', e.target.value)}
                                        placeholder="Visit notes"
                                    />
                                </div>
                                <div className="flex items-end">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => removeCustomerStop(index)}
                                        disabled={customerStops.length === 1}
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </CardContent>
                </Card>

                <div className="flex gap-4">
                    <Button type="submit" disabled={loading}>
                        <Save className="h-4 w-4 mr-2" />
                        {loading ? 'Updating...' : 'Update Journey Plan'}
                    </Button>
                    <Button type="button" variant="outline" onClick={() => router.back()}>
                        Cancel
                    </Button>
                </div>
            </form>
        </div>
    );
}
