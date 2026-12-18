'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ArrowLeft, MapPin, Play } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

export default function StartVisitPage() {
    const router = useRouter();
    const [customers, setCustomers] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [formData, setFormData] = useState({
        customerId: '',
        notes: '',
        latitude: 0,
        longitude: 0
    });

    useEffect(() => {
        fetchCustomers();
        // Get location if available
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                (position) => {
                    setFormData(prev => ({
                        ...prev,
                        latitude: position.coords.latitude,
                        longitude: position.coords.longitude
                    }));
                },
                (error) => console.log('Location error:', error)
            );
        }
    }, []);

    const fetchCustomers = async () => {
        try {
            const data = await apiClient.request('/api/customers');
            setCustomers(data);
        } catch (error) {
            toast.error('Failed to load customers');
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.customerId) {
            toast.error('Please select a customer');
            return;
        }

        setSubmitting(true);
        try {
            const visit = await apiClient.request('/api/merchandising/visits', {
                method: 'POST',
                body: JSON.stringify({
                    customer_id: formData.customerId,
                    notes: formData.notes,
                    latitude: formData.latitude,
                    longitude: formData.longitude
                })
            });
            toast.success('Visit started successfully');
            router.push(`/dashboard/merchandising/visits/${visit.id}`);
        } catch (error) {
            toast.error('Failed to start visit');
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
                <h1 className="text-3xl font-bold text-foreground">Start New Visit</h1>
            </div>

            <form onSubmit={handleSubmit} className="max-w-2xl">
                <Card>
                    <CardHeader>
                        <CardTitle>Visit Details</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-6">
                        <div className="space-y-2">
                            <Label>Customer *</Label>
                            <Select value={formData.customerId} onValueChange={(val) => setFormData(prev => ({ ...prev, customerId: val }))}>
                                <SelectTrigger>
                                    <SelectValue placeholder="Select customer" />
                                </SelectTrigger>
                                <SelectContent>
                                    {customers.map(c => (
                                        <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="space-y-2">
                            <Label>Initial Notes</Label>
                            <Textarea
                                value={formData.notes}
                                onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                                placeholder="Any specific instructions or observations..."
                            />
                        </div>

                        {formData.latitude !== 0 && (
                            <div className="flex items-center gap-2 text-sm text-green-600 bg-green-50 p-3 rounded">
                                <MapPin className="h-4 w-4" />
                                Location detected: {formData.latitude.toFixed(6)}, {formData.longitude.toFixed(6)}
                            </div>
                        )}

                        <div className="pt-4">
                            <Button type="submit" className="w-full" disabled={submitting}>
                                <Play className="h-4 w-4 mr-2" />
                                Start Visit
                            </Button>
                        </div>
                    </CardContent>
                </Card>
            </form>
        </div>
    );
}
