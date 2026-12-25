'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save, Loader2, Receipt } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

interface Salesman {
    id: string;
    name: string;
}

const EXPENSE_CATEGORIES = [
    'Fuel',
    'Maintenance',
    'Meals',
    'Communication',
    'Parking',
    'Tolls',
    'Other'
];

export default function AddExpensePage() {
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [salesmen, setSalesmen] = useState<Salesman[]>([]);
    const [formData, setFormData] = useState({
        salesmanId: '',
        category: '',
        amount: 0,
        date: new Date().toISOString().split('T')[0],
        description: '',
        notes: ''
    });

    useEffect(() => {
        fetchSalesmen();
    }, []);

    const fetchSalesmen = async () => {
        try {
            const data = await apiClient.getUsers('SALESMAN');
            setSalesmen(data?.users || data || []);
        } catch (error) {
            console.error('Error fetching salesmen:', error);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.salesmanId) {
            toast.error('Please select a salesman');
            return;
        }

        if (!formData.category) {
            toast.error('Please select a category');
            return;
        }

        if (formData.amount <= 0) {
            toast.error('Please enter a valid amount');
            return;
        }

        if (!formData.description) {
            toast.error('Please enter a description');
            return;
        }

        setLoading(true);

        try {
            await apiClient.createExpense({
                salesmanId: formData.salesmanId,
                category: formData.category,
                amount: formData.amount,
                date: formData.date,
                description: formData.description,
                notes: formData.notes
            });

            toast.success('Expense submitted successfully');
            router.push('/dashboard/expenses');
        } catch (error: any) {
            toast.error(error.message || 'Failed to submit expense');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <div>
                    <h1 className="text-3xl font-bold text-foreground">Submit Expense</h1>
                    <p className="text-muted-foreground mt-1">Submit a new expense for approval</p>
                </div>
            </div>

            <Card className="max-w-2xl">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Receipt className="h-5 w-5" />
                        Expense Details
                    </CardTitle>
                    <CardDescription>Enter the expense information</CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="space-y-2">
                                <Label htmlFor="salesmanId">Salesman *</Label>
                                <Select value={formData.salesmanId} onValueChange={(value) => setFormData({ ...formData, salesmanId: value })}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select salesman" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {salesmen.map(s => (
                                            <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="category">Category *</Label>
                                <Select value={formData.category} onValueChange={(value) => setFormData({ ...formData, category: value })}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select category" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {EXPENSE_CATEGORIES.map(cat => (
                                            <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="amount">Amount (AED) *</Label>
                                <Input
                                    id="amount"
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={formData.amount}
                                    onChange={(e) => setFormData({ ...formData, amount: parseFloat(e.target.value) || 0 })}
                                    placeholder="0.00"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="date">Date *</Label>
                                <Input
                                    id="date"
                                    type="date"
                                    value={formData.date}
                                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="description">Description *</Label>
                            <Textarea
                                id="description"
                                value={formData.description}
                                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                                placeholder="Describe the expense..."
                                rows={3}
                            />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="notes">Additional Notes</Label>
                            <Textarea
                                id="notes"
                                value={formData.notes}
                                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                                placeholder="Any additional notes..."
                                rows={2}
                            />
                        </div>

                        <div className="flex gap-4 pt-6">
                            <Button type="submit" disabled={loading}>
                                {loading ? (
                                    <>
                                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                        Submitting...
                                    </>
                                ) : (
                                    <>
                                        <Save className="h-4 w-4 mr-2" />
                                        Submit Expense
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
