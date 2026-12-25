'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ArrowLeft, Save } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function EditSupplierPage() {
    const params = useParams<{ id: string }>();
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);
    const [formData, setFormData] = useState({
        name: '',
        email: '',
        phone: '',
        address: '',
        contactPerson: '',
        trn: '',
    });

    useEffect(() => {
        const fetchSupplier = async () => {
            try {
                const data = await apiClient.getSupplier(params.id);
                setFormData({
                    name: data.name || '',
                    email: data.email || '',
                    phone: data.phone || '',
                    address: data.address || '',
                    contactPerson: data.contactPerson || '',
                    trn: data.trn || '',
                });
            } catch (error: any) {
                toast.error('Failed to load supplier details');
                router.push('/dashboard/suppliers');
            } finally {
                setFetching(false);
            }
        };

        if (params.id) {
            fetchSupplier();
        }
    }, [params.id, router]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            await apiClient.updateSupplier(params.id, formData);
            toast.success('Supplier updated successfully');
            router.push('/dashboard/suppliers');
        } catch (error: any) {
            toast.error(error.message || 'Failed to update supplier');
        } finally {
            setLoading(false);
        }
    };

    const handleChange = (field: string, value: any) => {
        setFormData(prev => ({ ...prev, [field]: value }));
    };

    if (fetching) {
        return <div className="p-6">Loading supplier details...</div>;
    }

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <div>
                    <h1 className="text-3xl font-bold text-foreground">Edit Supplier</h1>
                    <p className="text-muted-foreground mt-1">Update supplier details</p>
                </div>
            </div>

            <form onSubmit={handleSubmit} className="max-w-2xl">
                <Card>
                    <CardHeader>
                        <CardTitle>Supplier Information</CardTitle>
                        <CardDescription>Update the basic details of the supplier</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="name">Supplier Name *</Label>
                            <Input
                                id="name"
                                value={formData.name}
                                onChange={(e) => handleChange('name', e.target.value)}
                                placeholder="Enter supplier name"
                                required
                            />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="email">Email Address</Label>
                            <Input
                                id="email"
                                type="email"
                                value={formData.email}
                                onChange={(e) => handleChange('email', e.target.value)}
                                placeholder="supplier@example.com"
                            />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="phone">Phone Number</Label>
                            <Input
                                id="phone"
                                type="tel"
                                value={formData.phone}
                                onChange={(e) => handleChange('phone', e.target.value)}
                                placeholder="+971-50-1234567"
                            />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="contactPerson">Contact person</Label>
                            <Input id="contactPerson" value={formData.contactPerson} onChange={(e) => handleChange('contactPerson', e.target.value)} />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="trn">TRN (15 digits)</Label>
                            <Input id="trn" inputMode="numeric" maxLength={15} pattern="\d{15}" title="15 digits" value={formData.trn} onChange={(e) => handleChange('trn', e.target.value)} />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="address">Address</Label>
                            <Input
                                id="address"
                                value={formData.address}
                                onChange={(e) => handleChange('address', e.target.value)}
                                placeholder="Enter full address"
                            />
                        </div>

                        <div className="pt-4 flex gap-4">
                            <Button type="submit" disabled={loading}>
                                <Save className="h-4 w-4 mr-2" />
                                {loading ? 'Update Supplier' : 'Update Supplier'}
                            </Button>
                            <Button type="button" variant="outline" onClick={() => router.back()}>
                                Cancel
                            </Button>
                        </div>
                    </CardContent>
                </Card>
            </form>
        </div>
    );
}
