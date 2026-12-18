'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ArrowLeft, Save } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

export default function EditRoutePage({ params }: { params: { id: string } }) {
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [formData, setFormData] = useState({
        name: '',
        description: ''
    });

    useEffect(() => {
        // In a real app, fetch route details by ID
        // For now, we'll simulate fetching
        const fetchRoute = async () => {
            try {
                // Simulating API loading delay
                await new Promise(resolve => setTimeout(resolve, 500));

                // Mock data - normally would be: await apiClient.getRoute(params.id)
                setFormData({
                    name: 'Mumbai Route A',
                    description: 'Weekly route covering Andheri to Bandra area'
                });
            } catch (error) {
                toast.error('Failed to load route details');
            } finally {
                setLoading(false);
            }
        };

        fetchRoute();
    }, [params.id]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            // Mock update - normally: await apiClient.updateRoute(params.id, formData);
            await new Promise(resolve => setTimeout(resolve, 1000));

            toast.success('Route updated successfully');
            router.push('/dashboard/routes');
        } catch (error: any) {
            toast.error(error.message || 'Failed to update route');
        } finally {
            setLoading(false);
        }
    };

    const handleChange = (field: string, value: string) => {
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
                    <h1 className="text-3xl font-bold text-foreground">Edit Beat Plan</h1>
                    <p className="text-muted-foreground mt-1">Update route details</p>
                </div>
            </div>

            <Card className="max-w-2xl">
                <CardHeader>
                    <CardTitle>Route Information</CardTitle>
                    <CardDescription>Update the route details below</CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="space-y-2">
                            <Label htmlFor="name">Route Name *</Label>
                            <Input
                                id="name"
                                value={formData.name}
                                onChange={(e) => handleChange('name', e.target.value)}
                                required
                                placeholder="e.g., Mumbai North Route"
                            />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="description">Description</Label>
                            <Textarea
                                id="description"
                                value={formData.description}
                                onChange={(e) => handleChange('description', e.target.value)}
                                rows={4}
                                placeholder="Brief description of the route coverage area"
                            />
                        </div>

                        <div className="flex gap-4 pt-6">
                            <Button type="submit" disabled={loading}>
                                <Save className="h-4 w-4 mr-2" />
                                {loading ? 'Updating...' : 'Update Route'}
                            </Button>
                            <Button type="button" variant="outline" onClick={() => router.back()}>
                                Cancel
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}
