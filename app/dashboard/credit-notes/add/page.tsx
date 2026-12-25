'use client';

import { InvoicePicker } from '@/components/invoice-picker';
import { EntityPicker, pickedRecord } from '@/components/entity-picker';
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
import { toast } from '@/lib/toast';

interface Customer {
    id: string;
    name: string;
}

interface Product {
    id: string;
    name: string;
    itemCode: string;
    price: number;
}

interface CreditNoteLine {
    productId: string;
    productName: string;
    description: string;
    qty: number;
    unitPrice: number;
    vatClass?: string;
    vatAmount: number;
    lineTotalExVat: number;
    lineTotalIncVat: number;
}

export default function AddCreditNotePage() {
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        customerId: '',
        originalInvoiceId: '',
        reason: ''
    });
    const [lines, setLines] = useState<CreditNoteLine[]>([
        { productId: '', productName: '', description: '', qty: 1, unitPrice: 0, vatAmount: 0, lineTotalExVat: 0, lineTotalIncVat: 0 }
    ]);

    const calculateLine = (line: CreditNoteLine): CreditNoteLine => {
        const lineTotalExVat = Math.round(line.qty * line.unitPrice * 100) / 100;
        const vatAmount = (line.vatClass || 'STANDARD5') === 'STANDARD5' ? Math.round(lineTotalExVat * 5) / 100 : 0;
        const lineTotalIncVat = Math.round((lineTotalExVat + vatAmount) * 100) / 100;
        return { ...line, lineTotalExVat, vatAmount, lineTotalIncVat };
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.customerId) {
            toast.error('Please select a customer');
            return;
        }

        if (!formData.originalInvoiceId) {
            toast.error('Please choose the invoice this note corrects');
            return;
        }
        if (!formData.reason.trim()) {
            toast.error('Please enter the reason');
            return;
        }

        const validLines = lines.filter(line => line.productId && line.qty > 0);
        if (validLines.length === 0) {
            toast.error('Please add at least one product');
            return;
        }

        setLoading(true);

        try {
            await apiClient.createCreditNote({
                customerId: formData.customerId,
                originalInvoiceId: formData.originalInvoiceId,
                reason: formData.reason,
                lines: validLines.map(line => ({
                    productId: line.productId,
                    description: line.description || formData.reason,
                    qty: line.qty,
                    unitPrice: line.unitPrice,
                    vatClass: line.vatClass || 'STANDARD5',
                    vatAmount: line.vatAmount,
                    lineTotalExVat: line.lineTotalExVat,
                    lineTotalIncVat: line.lineTotalIncVat
                }))
            });

            toast.success('Credit note created successfully');
            router.push('/dashboard/credit-notes');
        } catch (error: any) {
            toast.error(error.message || 'Failed to create credit note');
        } finally {
            setLoading(false);
        }
    };

    const addLine = () => {
        setLines([...lines, { productId: '', productName: '', description: '', qty: 1, unitPrice: 0, vatAmount: 0, lineTotalExVat: 0, lineTotalIncVat: 0 }]);
    };

    const removeLine = (index: number) => {
        if (lines.length > 1) {
            setLines(lines.filter((_, i) => i !== index));
        }
    };

    const updateLine = (index: number, field: string, value: any) => {
        const newLines = [...lines];
        if (field === 'productId') {
            const product = pickedRecord('product', value);
            newLines[index] = calculateLine({
                ...newLines[index],
                productId: value,
                productName: product?.name || '',
                unitPrice: Number(product?.price) || 0,
                vatClass: product?.vatClass || 'STANDARD5'
            });
        } else {
            newLines[index] = calculateLine({ ...newLines[index], [field]: value });
        }
        setLines(newLines);
    };

    const totalAmount = lines.reduce((sum, line) => sum + line.lineTotalIncVat, 0);

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" onClick={() => router.back()}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
                <div>
                    <h1 className="text-3xl font-bold text-foreground">Create Credit Note</h1>
                    <p className="text-muted-foreground mt-1">Issue a new credit note to a customer</p>
                </div>
            </div>

            <Card className="max-w-4xl">
                <CardHeader>
                    <CardTitle>Credit Note Details</CardTitle>
                    <CardDescription>Enter the credit note information</CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="space-y-2">
                                <Label htmlFor="customerId">Customer *</Label>
                                <EntityPicker kind="customer" value={formData.customerId} onChange={(value) => setFormData({ ...formData, customerId: value, originalInvoiceId: '' })} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="originalInvoiceId">Invoice being corrected *</Label>
                                <InvoicePicker id="originalInvoiceId" customerId={formData.customerId} value={formData.originalInvoiceId} onChange={(value) => setFormData({ ...formData, originalInvoiceId: value })} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="reason">Reason *</Label>
                                <Input
                                    id="reason"
                                    value={formData.reason}
                                    onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                                    placeholder="e.g., Product return, billing correction..."
                                />
                            </div>
                        </div>

                        <div className="space-y-4">
                            <div className="flex justify-between items-center">
                                <Label>Line Items *</Label>
                                <Button type="button" variant="outline" size="sm" onClick={addLine}>
                                    <Plus className="h-4 w-4 mr-1" />
                                    Add Item
                                </Button>
                            </div>

                            {lines.map((line, index) => (
                                <div key={index} className="flex gap-4 items-end p-4 border rounded-lg">
                                    <div className="flex-1 space-y-2">
                                        <Label>Product</Label>
                                        <EntityPicker kind="product" value={line.productId} onChange={(value) => updateLine(index, 'productId', value)} />
                                    </div>
                                    <div className="w-24 space-y-2">
                                        <Label>Qty</Label>
                                        <Input
                                            type="number"
                                            min="1"
                                            value={line.qty}
                                            onChange={(e) => updateLine(index, 'qty', parseInt(e.target.value) || 1)}
                                        />
                                    </div>
                                    <div className="w-32 space-y-2">
                                        <Label>Unit Price</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            value={line.unitPrice}
                                            onChange={(e) => updateLine(index, 'unitPrice', parseFloat(e.target.value) || 0)}
                                        />
                                    </div>
                                    <div className="w-32 space-y-2">
                                        <Label>Total</Label>
                                        <Input
                                            type="text"
                                            value={`AED ${line.lineTotalIncVat.toFixed(2)}`}
                                            disabled
                                        />
                                    </div>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => removeLine(index)}
                                        disabled={lines.length === 1}
                                        className="text-red-600 hover:text-red-700"
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                            ))}

                            <div className="text-right text-lg font-semibold">
                                Total: AED {totalAmount.toFixed(2)}
                            </div>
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
                                        Create Credit Note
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
