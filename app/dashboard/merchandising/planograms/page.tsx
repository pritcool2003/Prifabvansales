'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ArrowLeft, Plus, Image as ImageIcon, Trash } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function PlanogramsPage() {
    const router = useRouter();
    const [planograms, setPlanograms] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [isDialogOpen, setIsDialogOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    const [formData, setFormData] = useState({
        title: '',
        description: '',
        imageUrl: ''
    });

    useEffect(() => {
        fetchPlanograms();
    }, []);

    const fetchPlanograms = async () => {
        try {
            const data = await apiClient.request('/api/merchandising/planograms');
            setPlanograms(data);
        } catch (error) {
            toast.error('Failed to load planograms');
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.title) {
            toast.error('Title is required');
            return;
        }

        setSubmitting(true);
        try {
            await apiClient.request('/api/merchandising/planograms', {
                method: 'POST',
                body: JSON.stringify({ name: formData.title, description: formData.description, imageUrl: formData.imageUrl })
            });
            toast.success('Planogram created successfully');
            setIsDialogOpen(false);
            setFormData({ title: '', description: '', imageUrl: '' });
            fetchPlanograms();
        } catch (error: any) {
            toast.error(error?.message || 'Failed to create planogram');
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) return <div className="p-6">Loading...</div>;

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" onClick={() => router.back()}>
                        <ArrowLeft className="h-4 w-4 mr-2" />
                        Back
                    </Button>
                    <div>
                        <h1 className="text-3xl font-bold text-foreground">Planograms</h1>
                        <p className="text-muted-foreground mt-1">Manage shelf display standards</p>
                    </div>
                </div>

                <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
                    <DialogTrigger asChild>
                        <Button>
                            <Plus className="h-4 w-4 mr-2" />
                            Add Planogram
                        </Button>
                    </DialogTrigger>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>Add New Planogram</DialogTitle>
                        </DialogHeader>
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="space-y-2">
                                <Label>Title *</Label>
                                <Input
                                    value={formData.title}
                                    onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
                                    placeholder="e.g., Summer Promotion Display"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="pl-img">Shelf picture</Label>
                                <Input id="pl-img" type="file" accept="image/*" onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    const body = new FormData(); body.append('photo', file);
                                    try { const r = await apiClient.request('/api/merchandising/photos', { method: 'POST', body }); setFormData(prev => ({ ...prev, imageUrl: r.photoUrl })); }
                                    catch (err: any) { e.target.value = ''; toast.error(err?.message || 'Upload failed'); }
                                }} />
                                {formData.imageUrl && <p className="text-xs text-muted-foreground">Picture uploaded</p>}
                            </div>
                            <div className="space-y-2">
                                <Label>Description</Label>
                                <Textarea
                                    value={formData.description}
                                    onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                                    placeholder="Instructions for display..."
                                />
                            </div>
                            <Button type="submit" className="w-full" disabled={submitting}>
                                Create Planogram
                            </Button>
                        </form>
                    </DialogContent>
                </Dialog>
            </div>

            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {planograms.map((planogram) => (
                    <Card key={planogram.id} className="overflow-hidden">
                        <div className="aspect-video bg-muted/50 relative group">
                            {planogram.imageUrl ? (
                                <img
                                    src={planogram.imageUrl}
                                    alt={planogram.name}
                                    className="w-full h-full object-cover"
                                />
                            ) : (
                                <div className="flex items-center justify-center h-full text-muted-foreground">
                                    <ImageIcon className="h-12 w-12" />
                                </div>
                            )}
                        </div>
                        <CardHeader>
                            <CardTitle className="text-lg">{planogram.name}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <p className="text-sm text-muted-foreground">{planogram.description || 'No description provided'}</p>
                            <div className="mt-4 text-xs text-muted-foreground">
                                Created: {new Date(planogram.createdAt).toLocaleDateString()}
                            </div>
                        </CardContent>
                    </Card>
                ))}

                {planograms.length === 0 && (
                    <Card className="col-span-full">
                        <CardContent className="flex flex-col items-center justify-center py-12">
                            <ImageIcon className="h-12 w-12 text-muted-foreground mb-4" />
                            <p className="text-muted-foreground">No planograms found</p>
                        </CardContent>
                    </Card>
                )}
            </div>
        </div>
    );
}
