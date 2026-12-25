'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Clock, User, DollarSign, ShoppingCart, CreditCard, Calendar } from 'lucide-react';
import { toast } from '@/lib/toast';

interface SalesSession {
    id: string;
    salesman_id: string;
    salesman_name: string;
    session_date: string;
    start_time: string;
    end_time?: string;
    status: 'Open' | 'Closed' | 'Reconciled';
    opening_cash?: number;
    closing_cash?: number;
    total_orders_value: number;
    total_collections_value: number;
    discrepancy_notes?: string;
    duration?: string;
}

export default function SalesSessionDetailsPage() {
    const params = useParams<{ id: string }>();
    const router = useRouter();
    const { formatAmount } = useCurrency();
    const [session, setSession] = useState<SalesSession | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const fetchSession = async () => {
            try {
                setLoading(true);
                const data = await apiClient.getSalesSession(params.id);
                setSession(data);
            } catch (error) {
                console.error('Failed to fetch session details:', error);
                toast.error('Failed to load session details');
            } finally {
                setLoading(false);
            }
        };

        if (params.id) {
            fetchSession();
        }
    }, [params.id]);

    const formatCurrency = (amount: number) => {
        return formatAmount(amount);
    };

    const formatDate = (dateString: string) => {
        return new Date(dateString).toLocaleDateString('en-GB', {
            day: '2-digit',
            month: 'short',
            year: 'numeric'
        });
    };

    const formatTime = (dateString: string) => {
        return new Date(dateString).toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    if (loading) {
        return <div className="p-6">Loading...</div>;
    }

    if (!session) {
        return <div className="p-6">Session not found</div>;
    }

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" size="icon" onClick={() => router.back()}>
                    <ArrowLeft className="h-5 w-5" />
                </Button>
                <div>
                    <h1 className="text-2xl font-bold text-foreground">Session Details</h1>
                    <p className="text-muted-foreground">ID: {session.id}</p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <Card className="md:col-span-2">
                    <CardHeader>
                        <div className="flex justify-between items-start">
                            <div>
                                <CardTitle className="text-xl flex items-center gap-2">
                                    <User className="h-5 w-5 text-muted-foreground" />
                                    {session.salesman_name}
                                </CardTitle>
                                <CardDescription className="mt-1">
                                    Salesman ID: {session.salesman_id}
                                </CardDescription>
                            </div>
                            <Badge>{session.status}</Badge>
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-6">
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-1">
                                <span className="text-sm text-muted-foreground flex items-center gap-1">
                                    <Calendar className="h-4 w-4" /> Date
                                </span>
                                <p className="font-medium">{formatDate(session.session_date)}</p>
                            </div>
                            <div className="space-y-1">
                                <span className="text-sm text-muted-foreground flex items-center gap-1">
                                    <Clock className="h-4 w-4" /> Time
                                </span>
                                <p className="font-medium">
                                    {formatTime(session.start_time)} - {session.end_time ? formatTime(session.end_time) : 'Active'}
                                </p>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4 pt-4 border-t">
                            <div className="space-y-1">
                                <span className="text-sm text-muted-foreground">Opening Cash</span>
                                <p className="text-lg font-semibold">{session.opening_cash ? formatCurrency(session.opening_cash) : 'N/A'}</p>
                            </div>
                            <div className="space-y-1">
                                <span className="text-sm text-muted-foreground">Closing Cash</span>
                                <p className="text-lg font-semibold">{session.closing_cash ? formatCurrency(session.closing_cash) : 'Pending'}</p>
                            </div>
                        </div>

                        {session.discrepancy_notes && (
                            <div className="pt-4 border-t">
                                <span className="text-sm text-muted-foreground">Discrepancy Notes</span>
                                <p className="mt-1 p-3 bg-yellow-50 text-yellow-800 rounded-md text-sm">
                                    {session.discrepancy_notes}
                                </p>
                            </div>
                        )}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Financial Summary</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="flex justify-between items-center p-3 bg-blue-50 rounded-lg">
                            <div className="flex items-center gap-2">
                                <ShoppingCart className="h-5 w-5 text-blue-600" />
                                <span className="font-medium text-blue-900">Total Orders</span>
                            </div>
                            <span className="font-bold text-blue-700">{formatCurrency(session.total_orders_value)}</span>
                        </div>

                        <div className="flex justify-between items-center p-3 bg-green-50 rounded-lg">
                            <div className="flex items-center gap-2">
                                <CreditCard className="h-5 w-5 text-green-600" />
                                <span className="font-medium text-green-900">Collections</span>
                            </div>
                            <span className="font-bold text-green-700">{formatCurrency(session.total_collections_value)}</span>
                        </div>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
