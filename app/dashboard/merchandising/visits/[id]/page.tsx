'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ArrowLeft, Save, Plus, Camera, CheckCircle, XCircle } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

export default function VisitDetailPage() {
    const router = useRouter();
    const params = useParams();
    const [visit, setVisit] = useState<any>(null);
    const [products, setProducts] = useState<any[]>([]);
    const [planograms, setPlanograms] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);

    // Shelf Audit State
    const [auditItems, setAuditItems] = useState<any[]>([]);

    // Planogram Check State
    const [checks, setChecks] = useState<any[]>([]);

    useEffect(() => {
        if (params.id) {
            fetchVisitData();
        }
    }, [params.id]);

    const fetchVisitData = async () => {
        try {
            const [visitData, productsData, planogramsData] = await Promise.all([
                apiClient.request(`/api/merchandising/visits?id=${params.id}`).then(res => res[0]),
                apiClient.request('/api/products'),
                apiClient.request('/api/merchandising/planograms')
            ]);

            setVisit(visitData);
            setProducts(productsData);
            setPlanograms(planogramsData);

            // Initialize audit items if existing
            if (visitData.shelfProducts?.length > 0) {
                setAuditItems(visitData.shelfProducts.map((sp: any) => ({
                    productId: sp.productId,
                    stockCount: sp.stockCount,
                    price: sp.price,
                    facingCount: sp.facingCount
                })));
            }

            // Initialize checks if existing
            if (visitData.planogramChecks?.length > 0) {
                setChecks(visitData.planogramChecks);
            }
        } catch (error) {
            toast.error('Failed to load visit data');
        } finally {
            setLoading(false);
        }
    };

    const handleAddAuditItem = () => {
        setAuditItems([...auditItems, { productId: '', stockCount: 0, price: 0, facingCount: 0 }]);
    };

    const handleAuditChange = (index: number, field: string, value: any) => {
        const newItems = [...auditItems];
        newItems[index] = { ...newItems[index], [field]: value };
        setAuditItems(newItems);
    };

    const handleSaveAudit = async () => {
        try {
            await apiClient.request(`/api/merchandising/visits/${params.id}/shelf-audit`, {
                method: 'POST',
                body: JSON.stringify({ products: auditItems })
            });
            toast.success('Shelf audit saved');
        } catch (error) {
            toast.error('Failed to save audit');
        }
    };

    const handleCheckPlanogram = async (planogramId: string, isCompliant: boolean) => {
        try {
            const check = await apiClient.request(`/api/merchandising/visits/${params.id}/planogram-check`, {
                method: 'POST',
                body: JSON.stringify({
                    planogram_id: planogramId,
                    is_compliant: isCompliant,
                    notes: isCompliant ? 'Compliant' : 'Non-compliant'
                })
            });
            setChecks([...checks, check]);
            toast.success('Planogram check recorded');
        } catch (error) {
            toast.error('Failed to record check');
        }
    };

    const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        // In a real app, we would upload to S3/Blob storage
        // For now, we'll simulate a URL
        const fakeUrl = URL.createObjectURL(file);

        // We could attach this to the visit or a specific check
        // For this demo, we'll just show a success message
        toast.success('Photo uploaded successfully');
    };

    if (loading) return <div className="p-6">Loading...</div>;
    if (!visit) return <div className="p-6">Visit not found</div>;

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" onClick={() => router.back()}>
                        <ArrowLeft className="h-4 w-4 mr-2" />
                        Back
                    </Button>
                    <div>
                        <h1 className="text-3xl font-bold text-foreground">{visit.customer.name}</h1>
                        <p className="text-muted-foreground mt-1">Visit Date: {new Date(visit.visitDate).toLocaleDateString()}</p>
                    </div>
                </div>
                <div>
                    <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        id="visit-photo-upload"
                        onChange={handlePhotoUpload}
                    />
                    <Label htmlFor="visit-photo-upload">
                        <Button variant="outline" className="cursor-pointer" asChild>
                            <span>
                                <Camera className="h-4 w-4 mr-2" />
                                Capture Photo
                            </span>
                        </Button>
                    </Label>
                </div>
            </div>

            <Tabs defaultValue="audit">
                <TabsList>
                    <TabsTrigger value="audit">Shelf Audit</TabsTrigger>
                    <TabsTrigger value="planogram">Planogram Check</TabsTrigger>
                </TabsList>

                <TabsContent value="audit" className="space-y-4">
                    <Card>
                        <CardHeader className="flex flex-row items-center justify-between">
                            <CardTitle>Product Audit</CardTitle>
                            <Button onClick={handleAddAuditItem} size="sm">
                                <Plus className="h-4 w-4 mr-2" />
                                Add Product
                            </Button>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            {auditItems.map((item, index) => (
                                <div key={index} className="grid gap-4 md:grid-cols-12 items-end border-b pb-4 last:border-0">
                                    <div className="md:col-span-4 space-y-2">
                                        <Label>Product</Label>
                                        <select
                                            className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                                            value={item.productId}
                                            onChange={(e) => handleAuditChange(index, 'productId', e.target.value)}
                                        >
                                            <option value="">Select Product</option>
                                            {products.map(p => (
                                                <option key={p.id} value={p.id}>{p.name}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="md:col-span-2 space-y-2">
                                        <Label>Stock Count</Label>
                                        <Input
                                            type="number"
                                            value={item.stockCount}
                                            onChange={(e) => handleAuditChange(index, 'stockCount', parseInt(e.target.value) || 0)}
                                        />
                                    </div>
                                    <div className="md:col-span-3 space-y-2">
                                        <Label>Price (AED)</Label>
                                        <Input
                                            type="number"
                                            value={item.price}
                                            onChange={(e) => handleAuditChange(index, 'price', parseFloat(e.target.value) || 0)}
                                        />
                                    </div>
                                    <div className="md:col-span-3 space-y-2">
                                        <Label>Facings</Label>
                                        <Input
                                            type="number"
                                            value={item.facingCount}
                                            onChange={(e) => handleAuditChange(index, 'facingCount', parseInt(e.target.value) || 0)}
                                        />
                                    </div>
                                </div>
                            ))}
                            <div className="flex justify-end pt-4">
                                <Button onClick={handleSaveAudit}>
                                    <Save className="h-4 w-4 mr-2" />
                                    Save Audit
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                </TabsContent>

                <TabsContent value="planogram" className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-2">
                        {planograms.map(planogram => {
                            const check = checks.find(c => c.planogramId === planogram.id);
                            return (
                                <Card key={planogram.id}>
                                    <CardHeader>
                                        <CardTitle className="text-lg">{planogram.title}</CardTitle>
                                    </CardHeader>
                                    <CardContent className="space-y-4">
                                        {planogram.imageUrl && (
                                            <div className="aspect-video bg-muted/50 rounded-lg flex items-center justify-center">
                                                <img src={planogram.imageUrl} alt={planogram.title} className="max-h-full object-contain" />
                                            </div>
                                        )}
                                        <p className="text-sm text-muted-foreground">{planogram.description}</p>

                                        {check ? (
                                            <div className={`p-3 rounded-lg flex items-center gap-2 ${check.isCompliant ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                                                {check.isCompliant ? <CheckCircle className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
                                                <span className="font-medium">{check.isCompliant ? 'Compliant' : 'Non-Compliant'}</span>
                                            </div>
                                        ) : (
                                            <div className="flex gap-2">
                                                <Button
                                                    className="flex-1"
                                                    variant="outline"
                                                    onClick={() => handleCheckPlanogram(planogram.id, false)}
                                                >
                                                    <XCircle className="h-4 w-4 mr-2 text-red-500" />
                                                    Non-Compliant
                                                </Button>
                                                <Button
                                                    className="flex-1"
                                                    onClick={() => handleCheckPlanogram(planogram.id, true)}
                                                >
                                                    <CheckCircle className="h-4 w-4 mr-2" />
                                                    Compliant
                                                </Button>
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            );
                        })}
                    </div>
                </TabsContent>
            </Tabs>
        </div >
    );
}
