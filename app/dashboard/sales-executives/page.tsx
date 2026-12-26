'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
    Users,
    Plus,
    Search,
    Edit,
    Trash2,
    Phone,
    Mail,
    Shield,
    User,
    Eye,
    UserCheck
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useConfirm } from '@/components/confirm-dialog';

interface SalesExecutive {
    id: string;
    name: string;
    email: string;
    role: string;
    phone?: string;
    created_at: string;
    updated_at: string;
}

export default function SalesExecutivesPage() {
    const router = useRouter();
    const [executives, setExecutives] = useState<SalesExecutive[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');

    useEffect(() => {
        fetchExecutives();
    }, []);

    const fetchExecutives = async () => {
        try {
            const data = await apiClient.getUsers('SALESMAN');
            setExecutives(Array.isArray(data) ? data : []);
        } catch (error) {
            console.error('Error fetching sales executives:', error);
            toast.error('Failed to load sales executives');
        } finally {
            setLoading(false);
        }
    };

    const handleEdit = (executiveId: string) => {
        router.push(`/dashboard/sales-executives/edit/${executiveId}`);
    };

    const handleView = (executiveId: string) => {
        router.push(`/dashboard/sales-executives/view/${executiveId}`);
    };

    const { ask, dialog } = useConfirm();

  const handleDelete = async (executiveId: string) => {
        if (await ask({ title: 'Delete?', description: 'Are you sure you want to delete this sales executive?', confirmLabel: 'Delete', destructive: true })) {
            try {
                await apiClient.deleteUser(executiveId);
                setExecutives(prev => prev.filter(exec => exec.id !== executiveId));
                toast.success('Sales executive deleted successfully');
            } catch (error) {
                console.error('Error deleting sales executive:', error);
                toast.error('Failed to delete sales executive');
            }
        }
    };

    const filteredExecutives = executives.filter(exec =>
        exec.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        exec.email.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const getRoleBadge = (role: string) => {
        const variants: Record<string, 'default' | 'secondary' | 'destructive'> = {
            ADMIN: 'destructive',
            SALESMAN: 'default',
            USER: 'secondary',
        };
        return variants[role] || 'secondary';
    };

    if (loading) {
        return (
            <div className="p-6">
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {[...Array(6)].map((_, i) => (
                        <Card key={i} className="glass-card border-slate-800">
                            <CardHeader>
                                <div className="h-4 bg-slate-700 rounded animate-pulse mb-2"></div>
                                <div className="h-3 bg-slate-700 rounded animate-pulse"></div>
                            </CardHeader>
                            <CardContent>
                                <div className="space-y-2">
                                    <div className="h-3 bg-slate-700 rounded animate-pulse"></div>
                                    <div className="h-3 bg-slate-700 rounded animate-pulse"></div>
                                </div>
                            </CardContent>
                        </Card>
                    ))}
                </div>
            </div>
        );
    }

    return (
        <div className="p-6 space-y-6">
      {dialog}
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold text-slate-100">Sales Executives</h1>
                    <p className="text-slate-400 mt-1">Manage your sales team members</p>
                </div>
                <Button
                    className="flex items-center gap-2 bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700"
                    onClick={() => router.push('/dashboard/sales-executives/add')}
                >
                    <Plus className="h-4 w-4" />
                    Add Sales Executive
                </Button>
            </div>

            <div className="flex items-center gap-4">
                <div className="relative flex-1 max-w-md">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400 h-4 w-4" />
                    <Input
                        placeholder="Search sales executives..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="pl-10 bg-slate-900/50 border-slate-700 text-slate-100"
                    />
                </div>
                <Badge variant="secondary" className="text-sm bg-slate-800 text-slate-300">
                    {filteredExecutives.length} executives
                </Badge>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {filteredExecutives.map((executive) => (
                    <Card key={executive.id} className="glass-card border-slate-800 hover:border-slate-700 transition-all">
                        <CardHeader className="pb-3">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="p-2 bg-gradient-to-br from-blue-600 to-purple-600 rounded-lg shrink-0">
                                        <UserCheck className="h-5 w-5 text-white" />
                                    </div>
                                    <div className="min-w-0">
                                        <CardTitle className="text-lg text-slate-100 truncate" title={executive.name}>{executive.name}</CardTitle>
                                        <CardDescription className="flex items-center gap-1 mt-1 text-slate-400 min-w-0" title={executive.email}>
                                            <Mail className="h-3 w-3 shrink-0" />
                                            <span className="truncate">{executive.email}</span>
                                        </CardDescription>
                                    </div>
                                </div>
                                <Badge variant={getRoleBadge(executive.role)} className="text-xs shrink-0">
                                    {executive.role}
                                </Badge>
                            </div>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            {executive.phone && (
                                <div className="flex items-center gap-2 text-sm text-slate-300">
                                    <Phone className="h-4 w-4 text-slate-500" />
                                    {executive.phone}
                                </div>
                            )}

                            <div className="flex items-center gap-2 pt-2 border-t border-slate-800">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleView(executive.id)}
                                    className="flex-1 text-slate-300 hover:text-slate-100 hover:bg-slate-800"
                                >
                                    <Eye className="h-4 w-4 mr-1" />
                                    View
                                </Button>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleEdit(executive.id)}
                                    className="flex-1 text-slate-300 hover:text-slate-100 hover:bg-slate-800"
                                >
                                    <Edit className="h-4 w-4 mr-1" />
                                    Edit
                                </Button>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="text-red-400 hover:text-red-300 hover:bg-red-950/20"
                                    onClick={() => handleDelete(executive.id)}
                                >
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>

            {filteredExecutives.length === 0 && (
                <div className="text-center py-12">
                    <Users className="h-12 w-12 text-slate-600 mx-auto mb-4" />
                    <h3 className="text-lg font-medium text-slate-300 mb-2">No sales executives found</h3>
                    <p className="text-slate-500 mb-4">
                        {searchTerm ? 'Try adjusting your search terms.' : 'Get started by adding your first sales executive.'}
                    </p>
                    <Button
                        onClick={() => router.push('/dashboard/sales-executives/add')}
                        className="bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700"
                    >
                        <Plus className="h-4 w-4 mr-2" />
                        Add Sales Executive
                    </Button>
                </div>
            )}
        </div>
    );
}
