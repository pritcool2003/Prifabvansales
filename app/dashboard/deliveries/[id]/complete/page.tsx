'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ArrowLeft, Upload, CheckCircle } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function CompleteDeliveryPage() {
    const router = useRouter();
    const params = useParams();
    const [delivery, setDelivery] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [formData, setFormData] = useState({
        signedBy: '',
        notes: '',
        proofFile: null as File | null,
    });

    useEffect(() => {
        if (params.id) {
            fetchDelivery();
        }
    }, [params.id]);

    const fetchDelivery = async () => {
        try {
            const data = await apiClient.request(`/api/deliveries/${params.id}`);
            setDelivery(data);
        } catch (error) {
            toast.error('Failed to load delivery');
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSubmitting(true);

        try {
            const formDataToSend = new FormData();
            formDataToSend.append('signed_by', formData.signedBy);
            formDataToSend.append('notes', formData.notes);
            if (formData.proofFile) {
                formDataToSend.append('proof', formData.proofFile);
            }            await apiClient.completeDelivery(String(params.id), formDataToSend);

            toast.success('Delivery completed successfully');
            router.push('/dashboard/deliveries');
        } catch (error) {
            toast.error('Failed to complete delivery');
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) {
        return <div className="p-6">Loading...</div>;
    }

    if (!delivery) {
        return <div className="p-6">Delivery not found</div>;
    }

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <div>
                    <h1 className="text-3xl font-bold text-foreground">Complete Delivery</h1>
                    <p className="text-muted-foreground mt-1">{delivery.invoice.invoiceNumber}</p>
                </div>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle>Delivery Summary</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    <div className="flex justify-between">
                        <span className="text-muted-foreground">Customer:</span>
                        <span className="font-semibold">{delivery.invoice.customer.name}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-muted-foreground">Invoice:</span>
                        <span>{delivery.invoice.invoiceNumber}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-muted-foreground">Amount:</span>
                        <span className="font-semibold">AED {delivery.invoice.totalAmount.toFixed(2)}</span>
                    </div>
                </CardContent>
            </Card>

            <form onSubmit={handleSubmit}>
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <CheckCircle className="h-5 w-5" />
                            Proof of Delivery
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="signedBy">Received By (Name) *</Label>
                            <Input
                                id="signedBy"
                                value={formData.signedBy}
                                onChange={(e) => setFormData({ ...formData, signedBy: e.target.value })}
                                required
                                placeholder="Enter recipient name"
                            />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="proof">Upload Proof (Signature/Photo)</Label>
                            <Input
                                id="proof"
                                type="file"
                                accept="image/*"
                                onChange={(e) => setFormData({ ...formData, proofFile: e.target.files?.[0] || null })}
                            />
                            <p className="text-sm text-muted-foreground">Upload a photo of the signed delivery note or recipient</p>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="notes">Delivery Notes</Label>
                            <Textarea
                                id="notes"
                                value={formData.notes}
                                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                                rows={3}
                                placeholder="Any additional notes about the delivery..."
                            />
                        </div>
                    </CardContent>
                </Card>

                <div className="flex gap-4 pt-6">
                    <Button type="submit" disabled={submitting}>
                        <CheckCircle className="h-4 w-4 mr-2" />
                        {submitting ? 'Completing...' : 'Complete Delivery'}
                    </Button>
                    <Button type="button" variant="outline" onClick={() => router.back()}>
                        Cancel
                    </Button>
                </div>
            </form>
        </div>
    );
}
