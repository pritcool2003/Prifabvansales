'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save, Loader2, Plus, Trash2 } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

interface TransferItem {
    productId: string;
    productName: string;
    quantity: number;
}

interface User {
    id: string;
    name: string;
    role: string;
}

interface Product {
    id: string;
    name: string;
    itemCode: string;
}

export default function AddVanTransferPage() {
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [salesmen, setSalesmen] = useState<User[]>([]);
    const [products, setProducts] = useState<Product[]>([]);
    const [formData, setFormData] = useState({
        fromSalesmanId: '',
        toSalesmanId: '',
        reason: ''
    });
    const [items, setItems] = useState<TransferItem[]>([
        { productId: '', productName: '', quantity: 1 }
    ]);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            const [usersData, productsData] = await Promise.all([
                apiClient.getUsers(),
                apiClient.getProducts()
            ]);

            // Filter to get only salesmen
            const salesmenList = usersData.users?.filter((u: User) => u.role === 'SALESMAN') || [];
            setSalesmen(salesmenList);
            setProducts(productsData || []);
        } catch (error) {
            console.error('Error fetching data:', error);
            toast.error('Failed to load data');
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.fromSalesmanId || !formData.toSalesmanId) {
            toast.error('Please select both source and destination salesmen');
            return;
        }

        if (formData.fromSalesmanId === formData.toSalesmanId) {
            toast.error('Source and destination salesmen must be different');
            return;
        }

        const validItems = items.filter(item => item.productId && item.quantity > 0);
        if (validItems.length === 0) {
            toast.error('Please add at least one product to transfer');
            return;
        }

        setLoading(true);

        try {
            await apiClient.createVanTransfer({
                fromSalesmanId: formData.fromSalesmanId,
                toSalesmanId: formData.toSalesmanId,
                reason: formData.reason,
                items: validItems.map(item => ({
                    productId: item.productId,
                    quantity: item.quantity
                }))
            });

            toast.success('Transfer request created successfully');
            router.push('/dashboard/van-transfers');
        } catch (error: any) {
            toast.error(error.message || 'Failed to create transfer request');
        } finally {
            setLoading(false);
        }
    };

    const handleChange = (field: string, value: string) => {
        setFormData(prev => ({ ...prev, [field]: value }));
    };

    const addItem = () => {
        setItems([...items, { productId: '', productName: '', quantity: 1 }]);
    };

    const removeItem = (index: number) => {
        if (items.length > 1) {
            setItems(items.filter((_, i) => i !== index));
        }
    };

    const updateItem = (index: number, field: string, value: any) => {
        const newItems = [...items];
        if (field === 'productId') {
            const product = products.find(p => p.id === value);
            newItems[index] = {
                ...newItems[index],
                productId: value,
                productName: product?.name || ''
            };
        } else {
            newItems[index] = { ...newItems[index], [field]: value };
        }
        setItems(newItems);
    };

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <div>
                    <h1 className="text-3xl font-bold text-foreground">Request Transfer</h1>
                    <p className="text-muted-foreground mt-1">Create a new stock transfer request between vans</p>
                </div>
            </div>

            <Card className="max-w-4xl">
                <CardHeader>
                    <CardTitle>Transfer Details</CardTitle>
                    <CardDescription>Enter the transfer request information</CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="space-y-2">
                                <Label htmlFor="fromSalesmanId">From Salesman *</Label>
                                <Select value={formData.fromSalesmanId} onValueChange={(value) => handleChange('fromSalesmanId', value)}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select source salesman" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {salesmen.map(s => (
                                            <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="toSalesmanId">To Salesman *</Label>
                                <Select value={formData.toSalesmanId} onValueChange={(value) => handleChange('toSalesmanId', value)}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select destination salesman" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {salesmen.map(s => (
                                            <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="reason">Reason / Notes</Label>
                            <Textarea
                                id="reason"
                                value={formData.reason}
                                onChange={(e) => handleChange('reason', e.target.value)}
                                placeholder="Enter reason for transfer..."
                                rows={3}
                            />
                        </div>

                        <div className="space-y-4">
                            <div className="flex justify-between items-center">
                                <Label>Products to Transfer *</Label>
                                <Button type="button" variant="outline" size="sm" onClick={addItem}>
                                    <Plus className="h-4 w-4 mr-1" />
                                    Add Product
                                </Button>
                            </div>

                            {items.map((item, index) => (
                                <div key={index} className="flex gap-4 items-end">
                                    <div className="flex-1 space-y-2">
                                        <Label>Product</Label>
                                        <Select value={item.productId} onValueChange={(value) => updateItem(index, 'productId', value)}>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Select product" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {products.map(p => (
                                                    <SelectItem key={p.id} value={p.id}>{p.name} ({p.itemCode})</SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    <div className="w-32 space-y-2">
                                        <Label>Quantity</Label>
                                        <Input
                                            type="number"
                                            min="1"
                                            value={item.quantity}
                                            onChange={(e) => updateItem(index, 'quantity', parseInt(e.target.value) || 1)}
                                        />
                                    </div>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => removeItem(index)}
                                        disabled={items.length === 1}
                                        className="text-red-600 hover:text-red-700"
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                            ))}
                        </div>

                        <div className="flex gap-4 pt-6">
                            <Button type="submit" disabled={loading}>
                                {loading ? (
                                    <>
                                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                        Creating...
                                    </>
                                ) : (
                                    <>
                                        <Save className="h-4 w-4 mr-2" />
                                        Create Transfer Request
                                    </>
                                )}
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
