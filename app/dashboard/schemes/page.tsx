'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Plus, Pencil, Trash, Tag, Calendar } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useCurrency } from '@/components/providers/currency-provider';
import { useConfirm } from '@/components/confirm-dialog';

export default function SchemesPage() {
    const { formatAmount } = useCurrency();
    const [schemes, setSchemes] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [isDialogOpen, setIsDialogOpen] = useState(false);
    const [editingScheme, setEditingScheme] = useState<any>(null);
    const [submitting, setSubmitting] = useState(false);

    const [formData, setFormData] = useState({
        name: '',
        description: '',
        type: 'DISCOUNT',
        value: '',
        startDate: '',
        endDate: '',
        isActive: true
    });

    useEffect(() => {
        fetchSchemes();
    }, []);

    const fetchSchemes = async () => {
        try {
            const data = await apiClient.request('/api/schemes');
            setSchemes(data);
        } catch (error) {
            toast.error('Failed to load schemes');
        } finally {
            setLoading(false);
        }
    };

    const handleOpenDialog = (scheme?: any) => {
        if (scheme) {
            setEditingScheme(scheme);
            setFormData({
                name: scheme.name,
                description: scheme.description || '',
                type: scheme.type,
                value: scheme.value,
                startDate: new Date(scheme.startDate).toISOString().split('T')[0],
                endDate: new Date(scheme.endDate).toISOString().split('T')[0],
                isActive: scheme.isActive
            });
        } else {
            setEditingScheme(null);
            setFormData({
                name: '',
                description: '',
                type: 'DISCOUNT',
                value: '',
                startDate: '',
                endDate: '',
                isActive: true
            });
        }
        setIsDialogOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.name || !formData.value || !formData.startDate || !formData.endDate) {
            toast.error('Please fill all required fields');
            return;
        }

        setSubmitting(true);
        try {
            if (editingScheme) {
                await apiClient.request(`/api/schemes/${editingScheme.id}`, {
                    method: 'PUT',
                    body: JSON.stringify(formData)
                });
                toast.success('Scheme updated successfully');
            } else {
                await apiClient.request('/api/schemes', {
                    method: 'POST',
                    body: JSON.stringify(formData)
                });
                toast.success('Scheme created successfully');
            }
            setIsDialogOpen(false);
            fetchSchemes();
        } catch (error) {
            toast.error('Failed to save scheme');
        } finally {
            setSubmitting(false);
        }
    };

    const { ask, dialog } = useConfirm();

  const handleDelete = async (id: string) => {
        if (!await ask({ title: 'Delete?', description: 'Are you sure you want to delete this scheme?', confirmLabel: 'Delete', destructive: true })) return;
        try {
            await apiClient.request(`/api/schemes/${id}`, { method: 'DELETE' });
            toast.success('Scheme deleted');
            fetchSchemes();
        } catch (error) {
            toast.error('Failed to delete scheme');
        }
    };

    if (loading) return <div className="p-6">Loading...</div>;

    return (
        <div className="p-6 space-y-6">
      {dialog}
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold text-foreground">Promotional Schemes</h1>
                    <p className="text-muted-foreground mt-1">Manage discounts and offers</p>
                </div>

                <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
                    <DialogTrigger asChild>
                        <Button onClick={() => handleOpenDialog()}>
                            <Plus className="h-4 w-4 mr-2" />
                            Add Scheme
                        </Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-md">
                        <DialogHeader>
                            <DialogTitle>{editingScheme ? 'Edit Scheme' : 'Add New Scheme'}</DialogTitle>
                        </DialogHeader>
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="space-y-2">
                                <Label>Scheme Name *</Label>
                                <Input
                                    value={formData.name}
                                    onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                                    placeholder="e.g., Summer Sale"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label>Type</Label>
                                    <Select value={formData.type} onValueChange={(val) => setFormData(prev => ({ ...prev, type: val }))}>
                                        <SelectTrigger>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="DISCOUNT">Discount</SelectItem>
                                            <SelectItem value="BOGO">Buy One Get One</SelectItem>
                                            <SelectItem value="FREE_ITEM">Free Item</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="space-y-2">
                                    <Label>Value *</Label>
                                    <Input
                                        type="number"
                                        value={formData.value}
                                        onChange={(e) => setFormData(prev => ({ ...prev, value: e.target.value }))}
                                        placeholder="Amount or %"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label>Start Date *</Label>
                                    <Input
                                        type="date"
                                        value={formData.startDate}
                                        onChange={(e) => setFormData(prev => ({ ...prev, startDate: e.target.value }))}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>End Date *</Label>
                                    <Input
                                        type="date"
                                        value={formData.endDate}
                                        onChange={(e) => setFormData(prev => ({ ...prev, endDate: e.target.value }))}
                                    />
                                </div>
                            </div>

                            <div className="space-y-2">
                                <Label>Description</Label>
                                <Input
                                    value={formData.description}
                                    onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                                    placeholder="Terms and conditions..."
                                />
                            </div>

                            <Button type="submit" className="w-full" disabled={submitting}>
                                {editingScheme ? 'Update Scheme' : 'Create Scheme'}
                            </Button>
                        </form>
                    </DialogContent>
                </Dialog>
            </div>

            <Card>
                <CardContent className="p-0">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Name</TableHead>
                                <TableHead>Type</TableHead>
                                <TableHead>Value</TableHead>
                                <TableHead>Validity</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {schemes.map((scheme) => (
                                <TableRow key={scheme.id}>
                                    <TableCell className="font-medium">
                                        <div className="flex items-center gap-2">
                                            <Tag className="h-4 w-4 text-blue-500" />
                                            {scheme.name}
                                        </div>
                                        <p className="text-xs text-muted-foreground mt-1">{scheme.description}</p>
                                    </TableCell>
                                    <TableCell>
                                        <Badge variant="outline">{scheme.type}</Badge>
                                    </TableCell>
                                    <TableCell className="font-bold">
                                        {scheme.type === 'DISCOUNT' ? formatAmount(scheme.value) : scheme.value}
                                    </TableCell>
                                    <TableCell>
                                        <div className="flex items-center gap-1 text-sm text-muted-foreground">
                                            <Calendar className="h-3 w-3" />
                                            {new Date(scheme.startDate).toLocaleDateString()} - {new Date(scheme.endDate).toLocaleDateString()}
                                        </div>
                                    </TableCell>
                                    <TableCell>
                                        <Badge variant={scheme.isActive ? 'default' : 'secondary'}>
                                            {scheme.isActive ? 'Active' : 'Inactive'}
                                        </Badge>
                                    </TableCell>
                                    <TableCell className="text-right">
                                        <div className="flex justify-end gap-2">
                                            <Button variant="ghost" size="icon" onClick={() => handleOpenDialog(scheme)}>
                                                <Pencil className="h-4 w-4" />
                                            </Button>
                                            <Button variant="ghost" size="icon" className="text-red-500 hover:text-red-600" onClick={() => handleDelete(scheme.id)}>
                                                <Trash className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))}
                            {schemes.length === 0 && (
                                <TableRow>
                                    <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                                        No schemes found
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                </CardContent>
            </Card>
        </div>
    );
}
