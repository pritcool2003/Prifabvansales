'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Mail, Phone, Calendar, User, Shield, MapPin, Truck, History } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

interface SalesExecutive {
    id: string;
    name: string;
    email: string;
    role: string;
    phone?: string;
    created_at: string;
    updated_at: string;
}

export default function ViewSalesExecutivePage() {
    const params = useParams<{ id: string }>();
    const router = useRouter();
    const [executive, setExecutive] = useState<SalesExecutive | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        fetchExecutive();
    }, [params.id]);

    const fetchExecutive = async () => {
        try {
            const data = await apiClient.getUserById(params.id);
            setExecutive(data.user);
        } catch (error) {
            console.error('Error fetching sales executive:', error);
            toast.error('Failed to load sales executive details');
        } finally {
            setLoading(false);
        }
    };

    if (loading) {
        return (
            <div className="p-6">
                <div className="animate-pulse space-y-4">
                    <div className="h-8 bg-slate-800 rounded w-1/4"></div>
                    <div className="h-64 bg-slate-800 rounded"></div>
                </div>
            </div>
        );
    }

    if (!executive) {
        return (
            <div className="p-6 text-center">
                <h3 className="text-xl font-semibold text-slate-200">Sales Executive not found</h3>
                <Button
                    variant="ghost"
                    onClick={() => router.back()}
                    className="mt-4"
                >
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Go Back
                </Button>
            </div>
        );
    }

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => router.back()}
                    className="text-slate-400 hover:text-slate-100"
                >
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                </Button>
            </div>

            <div className="grid gap-6 md:grid-cols-3">
                {/* Profile Card */}
                <Card className="glass-card border-slate-800 md:col-span-1">
                    <CardHeader className="text-center">
                        <div className="w-24 h-24 mx-auto bg-gradient-to-br from-blue-600 to-purple-600 rounded-full flex items-center justify-center mb-4">
                            <span className="text-3xl font-bold text-white">
                                {executive.name.charAt(0).toUpperCase()}
                            </span>
                        </div>
                        <CardTitle className="text-2xl text-slate-100">{executive.name}</CardTitle>
                        <Badge variant="secondary" className="mt-2">
                            {executive.role}
                        </Badge>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="flex items-center gap-3 text-slate-300">
                            <Mail className="h-4 w-4 text-slate-500" />
                            <span>{executive.email}</span>
                        </div>
                        {executive.phone && (
                            <div className="flex items-center gap-3 text-slate-300">
                                <Phone className="h-4 w-4 text-slate-500" />
                                <span>{executive.phone}</span>
                            </div>
                        )}
                        <div className="flex items-center gap-3 text-slate-300">
                            <Calendar className="h-4 w-4 text-slate-500" />
                            <span>Joined {new Date(executive.created_at || (executive as any).createdAt).toLocaleDateString()}</span>
                        </div>
                    </CardContent>
                </Card>

                {/* Stats/Details Card */}
                <Card className="glass-card border-slate-800 md:col-span-2">
                    <CardHeader>
                        <CardTitle className="text-xl text-slate-100">Performance Overview</CardTitle>
                        <CardDescription>Key metrics and recent activity</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="grid gap-4 md:grid-cols-3 mb-6">
                            <div className="p-4 rounded-lg bg-slate-900/50 border border-slate-800">
                                <div className="text-sm text-slate-400 mb-1">Total Sales</div>
                                <div className="text-2xl font-bold text-slate-100">AED 0.00</div>
                            </div>
                            <div className="p-4 rounded-lg bg-slate-900/50 border border-slate-800">
                                <div className="text-sm text-slate-400 mb-1">Visits This Month</div>
                                <div className="text-2xl font-bold text-slate-100">0</div>
                            </div>
                            <div className="p-4 rounded-lg bg-slate-900/50 border border-slate-800">
                                <div className="text-sm text-slate-400 mb-1">Active Customers</div>
                                <div className="text-2xl font-bold text-slate-100">0</div>
                            </div>
                        </div>

                        <div className="space-y-4">
                            <h4 className="font-medium text-slate-200 flex items-center gap-2">
                                <History className="h-4 w-4" />
                                Recent Activity
                            </h4>
                            <div className="text-sm text-slate-500 text-center py-8 bg-slate-900/30 rounded-lg border border-slate-800 border-dashed">
                                No recent activity found
                            </div>
                        </div>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
