'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ArrowLeft, Plus, Trash, Save } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';
import { describeApiError } from '@/lib/workflow-permissions';

export default function AddReturnPage() {
    const router = useRouter();
    const [customers, setCustomers] = useState<any[]>([]);
    const [invoices, setInvoices] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);

    const [formData, setFormData] = useState({
        customerId: '',
        invoiceId: '',
        reason: '',
        notes: '',
        items: [] as any[]
    });

    useEffect(() => {
        fetchCustomers();
    }, []);

    const fetchCustomers = async () => {
        try {
            const data = await apiClient.request('/api/customers');
            setCustomers(data);
        } catch (error) {
            toast.error(describeApiError(error, 'Failed to load customers'));
        } finally {
            setLoading(false);
        }
    };

    const handleCustomerChange = async (customerId: string) => {
        setFormData(prev => ({ ...prev, customerId, invoiceId: '', items: [] }));
        try {
            // Fetch invoices for customer
            // Ideally we should have an endpoint for this, but for now we can filter client side or add query param
            // Let's assume we can fetch all invoices and filter (not efficient but works for now)
            // Or better, update GET /api/invoices to accept customerId
            const data = await apiClient.request(`/api/invoices?customerId=${customerId}`);
            // The server now filters by customer and includes the invoice lines (M4.4.3 S3); the check below is a safety net only
            setInvoices((Array.isArray(data) ? data : []).filter((inv: any) => inv.status !== 'DRAFT' && inv.order?.customerId === customerId));
        } catch (error) {
            toast.error(describeApiError(error, 'Failed to load invoices'));
        }
    };

    const handleInvoiceChange = async (invoiceId: string) => {
        setFormData(prev => ({ ...prev, invoiceId }));
        const invoice = invoices.find(inv => inv.id === invoiceId);
        if (invoice) {
            // Pre-fill items from invoice
            const items = (invoice.invoiceItems || []).map((item: any) => ({
                productId: item.productId,
                productName: item.product.name,
                quantity: 0, // Start with 0 return quantity
                maxQuantity: item.qty,
                unitPrice: item.price,
                reason: '',
                condition: 'GOOD'
            }));
            setFormData(prev => ({ ...prev, items }));
        }
    };

    const handleItemChange = (index: number, field: string, value: any) => {
        const newItems = [...formData.items];
        newItems[index] = { ...newItems[index], [field]: value };
        setFormData(prev => ({ ...prev, items: newItems }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submitting) return; // no second request while one is in flight
        if (!formData.invoiceId) {
            toast.error('Select the invoice this return is against');
            return;
        }

        const itemsToReturn = formData.items.filter(item => item.quantity > 0);
        if (itemsToReturn.length === 0) {
            toast.error('Please select at least one item to return');
            return;
        }

        setSubmitting(true);
        try {
            const created = await apiClient.request('/api/returns', {
                method: 'POST',
                body: JSON.stringify({
                    customer_id: formData.customerId,
                    invoice_id: formData.invoiceId,
                    reason: formData.reason,
                    notes: formData.notes,
                    items: itemsToReturn
                })
            });
            toast.success(`Return ${created?.returnNumber || ''} created successfully`.replace('  ', ' '));
            router.push(created?.id ? `/dashboard/returns/${created.id}` : '/dashboard/returns');
        } catch (error) {
            toast.error(describeApiError(error, 'Failed to create return'));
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
                <h1 className="text-3xl font-bold text-foreground">Create Return</h1>
            </div>

            <form onSubmit={handleSubmit} className="space-y-6">
                <Card>
                    <CardHeader>
                        <CardTitle>Return Details</CardTitle>
                    </CardHeader>
                    <CardContent className="grid gap-6 md:grid-cols-2">
                        <div className="space-y-2">
                            <Label>Customer *</Label>
                            <Select value={formData.customerId} onValueChange={handleCustomerChange}>
                                <SelectTrigger data-testid="return-customer">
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
                            <Label>Invoice *</Label>
                            <Select value={formData.invoiceId} onValueChange={handleInvoiceChange} disabled={!formData.customerId}>
                                <SelectTrigger data-testid="return-invoice">
                                    <SelectValue placeholder="Select invoice" />
                                </SelectTrigger>
                                <SelectContent>
                                    {invoices.map(inv => (
                                        <SelectItem key={inv.id} value={inv.id}>{inv.invoiceNo}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="space-y-2">
                            <Label>Reason</Label>
                            <Select value={formData.reason} onValueChange={(val) => setFormData(prev => ({ ...prev, reason: val }))}>
                                <SelectTrigger>
                                    <SelectValue placeholder="Select reason" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="DAMAGED">Damaged Goods</SelectItem>
                                    <SelectItem value="EXPIRED">Expired</SelectItem>
                                    <SelectItem value="WRONG_ITEM">Wrong Item</SelectItem>
                                    <SelectItem value="NOT_ORDERED">Not Ordered</SelectItem>
                                    <SelectItem value="OTHER">Other</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="space-y-2">
                            <Label>Notes</Label>
                            <Textarea
                                value={formData.notes}
                                onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                                placeholder="Additional notes..."
                            />
                        </div>
                    </CardContent>
                </Card>

                {formData.items.length > 0 && (
                    <Card>
                        <CardHeader>
                            <CardTitle>Items to Return</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="space-y-4">
                                {formData.items.map((item, index) => (
                                    <div key={index} className="grid gap-4 md:grid-cols-12 items-end border-b pb-4 last:border-0">
                                        <div className="md:col-span-4 space-y-2">
                                            <Label>Product</Label>
                                            <Input value={item.productName} disabled />
                                        </div>
                                        <div className="md:col-span-2 space-y-2">
                                            <Label>Return Qty (Max: {item.maxQuantity})</Label>
                                            <Input
                                                type="number"
                                                min="0"
                                                max={item.maxQuantity}
                                                data-testid={`return-qty-${index}`}
                                                value={item.quantity}
                                                onChange={(e) => handleItemChange(index, 'quantity', parseInt(e.target.value) || 0)}
                                            />
                                        </div>
                                        <div className="md:col-span-3 space-y-2">
                                            <Label>Condition</Label>
                                            <Select value={item.condition} onValueChange={(val) => handleItemChange(index, 'condition', val)}>
                                                <SelectTrigger>
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="GOOD">Good</SelectItem>
                                                    <SelectItem value="DAMAGED">Damaged</SelectItem>
                                                    <SelectItem value="EXPIRED">Expired</SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <div className="md:col-span-3 space-y-2">
                                            <Label>Item Reason</Label>
                                            <Input
                                                value={item.reason}
                                                onChange={(e) => handleItemChange(index, 'reason', e.target.value)}
                                                placeholder="Specific reason"
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </CardContent>
                    </Card>
                )}

                <div className="flex justify-end gap-4">
                    <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
                    <Button type="submit" disabled={submitting} data-testid="return-submit">
                        <Save className="h-4 w-4 mr-2" />
                        Create Return
                    </Button>
                </div>
            </form>
        </div>
    );
}
