'use client';

import { useAuth } from '@/components/providers/auth-provider';
import { EntityPicker } from '@/components/entity-picker';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ArrowLeft, Save, Plus, Trash } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function CreateLoadRequestPage() {
    const router = useRouter();
    const [submitting, setSubmitting] = useState(false);
    const [items, setItems] = useState<any[]>([]);
    const [notes, setNotes] = useState('');
    const { user } = useAuth() as any;
    const isSalesman = String(user?.role || '').toUpperCase() === 'SALESMAN';
    const [salesmen, setSalesmen] = useState<any[]>([]);
    const [salesmanId, setSalesmanId] = useState('');
    // The office asks for a load on behalf of a salesman; without this choice the server refused every request.
    useEffect(() => { if (user && !isSalesman) apiClient.getUsers('SALESMAN').then((u: any) => setSalesmen(Array.isArray(u) ? u : [])).catch(() => setSalesmen([])); }, [user, isSalesman]);

    const handleAddItem = () => {
        setItems([...items, { productId: '', quantity: 1 }]);
    };

    const handleRemoveItem = (index: number) => {
        const newItems = [...items];
        newItems.splice(index, 1);
        setItems(newItems);
    };

    const handleItemChange = (index: number, field: string, value: any) => {
        const newItems = [...items];
        newItems[index] = { ...newItems[index], [field]: value };
        setItems(newItems);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (items.length === 0) {
            toast.error('Please add at least one item');
            return;
        }

        if (items.some(item => !item.productId || item.quantity <= 0)) {
            toast.error('Please fill in all item details correctly');
            return;
        }

        setSubmitting(true);
        try {
            await apiClient.request('/api/van-stock/load-request', {
                method: 'POST',
                body: JSON.stringify({ items, notes, ...(isSalesman ? {} : { salesmanId }) })
            });
            toast.success('Load request created successfully');
            router.push('/dashboard/van-stock/load-requests');
        } catch (error: any) {
            toast.error(error?.message || 'Failed to create load request');
        } finally {
            setSubmitting(false);
        }
    };


    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <h1 className="text-3xl font-bold text-foreground">New Load Request</h1>
            </div>

            <form onSubmit={handleSubmit} className="space-y-6">
                <Card>
                    <CardHeader>
                        <CardTitle>Request Details</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {!isSalesman && <div className="space-y-2">
                            <Label htmlFor="lr-salesman">Salesman *</Label>
                            <select id="lr-salesman" required className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)}>
                                <option value="">Choose…</option>
                                {salesmen.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                            </select>
                        </div>}
                        <div className="space-y-2">
                            <Label>Notes</Label>
                            <Textarea
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                                placeholder="Additional notes..."
                            />
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader className="flex flex-row items-center justify-between">
                        <CardTitle>Items</CardTitle>
                        <Button type="button" size="sm" onClick={handleAddItem}>
                            <Plus className="h-4 w-4 mr-2" />
                            Add Item
                        </Button>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {items.map((item, index) => (
                            <div key={index} className="flex gap-4 items-end">
                                <div className="flex-1 space-y-2">
                                    <Label>Product</Label>
                                    <EntityPicker kind="product" value={item.productId} onChange={(v) => handleItemChange(index, 'productId', v)} />
                                </div>
                                <div className="w-32 space-y-2">
                                    <Label>Quantity</Label>
                                    <Input
                                        type="number"
                                        min="1"
                                        value={item.quantity}
                                        onChange={(e) => handleItemChange(index, 'quantity', parseInt(e.target.value) || 0)}
                                    />
                                </div>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="mb-0.5"
                                    onClick={() => handleRemoveItem(index)}
                                >
                                    <Trash className="h-4 w-4 text-red-500" />
                                </Button>
                            </div>
                        ))}
                        {items.length === 0 && (
                            <p className="text-sm text-muted-foreground text-center py-4">No items added. Click &quot;Add Item&quot; to start.</p>
                        )}
                    </CardContent>
                </Card>

                <div className="flex justify-end gap-4">
                    <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
                    <Button type="submit" disabled={submitting}>
                        <Save className="h-4 w-4 mr-2" />
                        Submit Request
                    </Button>
                </div>
            </form>
        </div>
    );
}
