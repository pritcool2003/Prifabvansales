'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RotateCcw, Search, Plus, FileText, CheckCircle, XCircle, Clock } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { creditNoteBadgeClass, describeApiError } from '@/lib/workflow-permissions';
import { ReturnLimits } from '@/components/return-limits';

export default function ReturnsPage() {
    const router = useRouter();
    const [returns, setReturns] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('ALL');

    useEffect(() => {
        fetchReturns();
    }, []);

    const fetchReturns = async () => {
        try {
            const data = await apiClient.request('/api/returns');
            setReturns(Array.isArray(data) ? data : []);
        } catch (error) {
            console.error('Error fetching returns:', error);
            toast.error(describeApiError(error, 'Failed to load returns'));
        } finally {
            setLoading(false);
        }
    };

    const filteredReturns = returns.filter(ret => {
        const matchesSearch = ret.returnNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
            ret.customer.name.toLowerCase().includes(searchTerm.toLowerCase());
        const matchesStatus = statusFilter === 'ALL' || ret.status === statusFilter;
        return matchesSearch && matchesStatus;
    });

    const getStatusBadge = (status: string) => {
        const variants: Record<string, { variant: any; icon: any; label: string }> = {
            PENDING: { variant: 'secondary', icon: Clock, label: 'Pending' },
            APPROVED: { variant: 'default', icon: CheckCircle, label: 'Approved' },
            REJECTED: { variant: 'destructive', icon: XCircle, label: 'Rejected' },
            COMPLETED: { variant: 'outline', icon: CheckCircle, label: 'Completed' },
        };
        const config = variants[status] || variants.PENDING;
        const Icon = config.icon;
        return (
            <Badge variant={config.variant} className="flex items-center gap-1">
                <Icon className="h-3 w-3" />
                {config.label}
            </Badge>
        );
    };

    if (loading) {
        return <div className="p-6">Loading...</div>;
    }

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold text-foreground">Returns Management</h1>
                    <p className="text-muted-foreground mt-1">Manage sales returns and approvals</p>
                </div>
                <Button onClick={() => router.push('/dashboard/returns/add')}>
                    <Plus className="h-4 w-4 mr-2" />
                    Create Return
                </Button>
            </div>

            <ReturnLimits />

            <div className="flex gap-4">
                <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
                    <Input
                        placeholder="Search by return number or customer..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="pl-10"
                    />
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-48">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="ALL">All Status</SelectItem>
                        <SelectItem value="PENDING">Pending</SelectItem>
                        <SelectItem value="APPROVED">Approved</SelectItem>
                        <SelectItem value="REJECTED">Rejected</SelectItem>
                        <SelectItem value="COMPLETED">Completed</SelectItem>
                    </SelectContent>
                </Select>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {filteredReturns.map((ret) => (
                    <Card key={ret.id} data-testid={`return-card-${ret.returnNumber}`} className="hover:shadow-lg transition-shadow cursor-pointer" onClick={() => router.push(`/dashboard/returns/${ret.id}`)}>
                        <CardHeader>
                            <div className="flex items-start justify-between">
                                <div>
                                    <CardTitle className="text-lg">{ret.returnNumber}</CardTitle>
                                    <p className="text-sm text-muted-foreground mt-1">{ret.customer.name}</p>
                                </div>
                                {getStatusBadge(ret.status)}
                            </div>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Date:</span>
                                <span>{new Date(ret.date).toLocaleDateString()}</span>
                            </div>
                            <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Amount:</span>
                                <span className="font-semibold">AED {Number(ret.totalAmount).toFixed(2)}</span>
                            </div>
                            {ret.invoice && (
                                <div className="flex justify-between text-sm">
                                    <span className="text-muted-foreground">Invoice:</span>
                                    <span>{ret.invoice.invoiceNo}</span>
                                </div>
                            )}
                            {ret.creditNote && (
                                <div className="flex justify-between items-center text-sm" data-testid="return-credit-note">
                                    <span className="text-muted-foreground">Credit note:</span>
                                    <span className="flex items-center gap-2">{ret.creditNote.number}<Badge className={creditNoteBadgeClass(ret.creditNote.status)}>{ret.creditNote.status}</Badge></span>
                                </div>
                            )}
                        </CardContent>
                    </Card>
                ))}
            </div>

            {filteredReturns.length === 0 && (
                <Card>
                    <CardContent className="flex flex-col items-center justify-center py-12">
                        <RotateCcw className="h-12 w-12 text-muted-foreground mb-4" />
                        <p className="text-muted-foreground">No returns found</p>
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
