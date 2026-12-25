'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Search, Plus, MapPin, Calendar, LayoutGrid } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function MerchandisingPage() {
    const router = useRouter();
    const [visits, setVisits] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');

    useEffect(() => {
        fetchVisits();
    }, []);

    const fetchVisits = async () => {
        try {
            const data = await apiClient.request('/api/merchandising/visits');
            setVisits(data);
        } catch (error) {
            toast.error('Failed to load visits');
        } finally {
            setLoading(false);
        }
    };

    const filteredVisits = visits.filter(visit =>
        visit.customer.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        visit.salesman.name.toLowerCase().includes(searchTerm.toLowerCase())
    );

    if (loading) return <div className="p-6">Loading...</div>;

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold text-foreground">Merchandising</h1>
                    <p className="text-muted-foreground mt-1">Track visits and shelf audits</p>
                </div>
                <div className="flex gap-2">
                    <Button variant="outline" onClick={() => router.push('/dashboard/merchandising/planograms')}>
                        <LayoutGrid className="h-4 w-4 mr-2" />
                        Planograms
                    </Button>
                    <Button onClick={() => router.push('/dashboard/merchandising/visits/add')}>
                        <Plus className="h-4 w-4 mr-2" />
                        Start Visit
                    </Button>
                </div>
            </div>

            <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
                <Input
                    placeholder="Search visits..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10"
                />
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {filteredVisits.map((visit) => (
                    <Card key={visit.id} className="hover:shadow-lg transition-shadow cursor-pointer" onClick={() => router.push(`/dashboard/merchandising/visits/${visit.id}`)}>
                        <CardHeader>
                            <div className="flex justify-between items-start">
                                <div>
                                    <CardTitle className="text-lg">{visit.customer.name}</CardTitle>
                                    <p className="text-sm text-muted-foreground mt-1">{visit.salesman.name}</p>
                                </div>
                                <Badge variant="outline">
                                    <Calendar className="h-3 w-3 mr-1" />
                                    {new Date(visit.visitDate).toLocaleDateString()}
                                </Badge>
                            </div>
                        </CardHeader>
                        <CardContent>
                            <div className="space-y-2 text-sm">
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Shelf Products:</span>
                                    <span className="font-medium">{visit.shelfProducts.length}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Planogram Checks:</span>
                                    <span className="font-medium">{visit.planogramChecks.length}</span>
                                </div>
                                {visit.notes && (
                                    <p className="text-muted-foreground italic mt-2 line-clamp-2">{visit.notes}</p>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>

            {filteredVisits.length === 0 && (
                <Card>
                    <CardContent className="flex flex-col items-center justify-center py-12">
                        <MapPin className="h-12 w-12 text-muted-foreground mb-4" />
                        <p className="text-muted-foreground">No visits found</p>
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
