'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Receipt,
  Plus,
  Search,
  Edit,
  Eye,
  Calendar,
  User,
  Package,
  ArrowRight,
  CheckCircle,
  Clock,
  X
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';

interface VanTransferItem {
  id: string;
  product_id: string;
  product_name: string;
  product_sku: string;
  quantity: number;
}

interface VanTransfer {
  id: string;
  transfer_number: string;
  from_salesman_id: string;
  from_salesman_name: string;
  to_salesman_id: string;
  to_salesman_name: string;
  items: VanTransferItem[];
  date_initiated: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  reason?: string;
  approved_by_id?: string;
  approved_by_name?: string;
  date_completed?: string;
}

export default function VanTransfersPage() {
  const router = useRouter();
  const [vanTransfers, setVanTransfers] = useState<VanTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    fetchTransfers();
  }, []);

  const fetchTransfers = async () => {
    try {
      setLoading(true);
      const data = await apiClient.getVanTransfers();
      setVanTransfers(data);
    } catch (error) {
      console.error('Error fetching transfers:', error);
      toast.error('Failed to load transfers');
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await apiClient.approveVanTransfer(id);
      toast.success('Transfer approved!');
      fetchTransfers();
    } catch (error) {
      toast.error('Failed to approve transfer');
    }
  };

  const handleReject = async (id: string) => {
    try {
      await apiClient.rejectVanTransfer(id);
      toast.success('Transfer rejected');
      fetchTransfers();
    } catch (error) {
      toast.error('Failed to reject transfer');
    }
  };

  const handleComplete = async (id: string) => {
    try {
      await apiClient.completeVanTransfer(id);
      toast.success('Transfer completed!');
      fetchTransfers();
    } catch (error) {
      toast.error('Failed to complete transfer');
    }
  };

  const filteredTransfers = vanTransfers.filter(transfer =>
    transfer.from_salesman_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    transfer.to_salesman_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    transfer.items?.some(item =>
      item.product_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.product_sku?.toLowerCase().includes(searchTerm.toLowerCase())
    )
  );

  const formatDateTime = (dateString: string) => {
    return new Date(dateString).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'COMPLETED': return 'bg-green-100 text-green-800';
      case 'APPROVED': return 'bg-blue-100 text-blue-800';
      case 'PENDING': return 'bg-yellow-100 text-yellow-800';
      case 'REJECTED': return 'bg-red-100 text-red-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Completed': return CheckCircle;
      case 'Approved': return CheckCircle;
      case 'Pending': return Clock;
      case 'Rejected': return X;
      default: return Clock;
    }
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <div className="h-4 bg-muted rounded animate-pulse mb-2"></div>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
              </CardHeader>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Van Transfers</h1>
          <p className="text-muted-foreground mt-1">Manage stock transfers between sales vans</p>
        </div>
        <Button className="flex items-center gap-2" onClick={() => router.push('/dashboard/van-transfers/add')}>
          <Plus className="h-4 w-4" />
          Request Transfer
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search van transfers..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredTransfers.length} transfers
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredTransfers.map((transfer) => {
          const StatusIcon = getStatusIcon(transfer.status);

          return (
            <Card key={transfer.id} className="hover:shadow-lg transition-shadow">
              <CardHeader className="pb-4">
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Receipt className="h-5 w-5 text-blue-600" />
                      Transfer #{transfer.id.slice(-6)}
                    </CardTitle>
                    <CardDescription className="flex items-center gap-4 mt-2">
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {formatDateTime(transfer.date_initiated)}
                      </span>
                      <span className="flex items-center gap-1">
                        <Package className="h-3 w-3" />
                        {transfer.items?.length || 0} product(s)
                      </span>
                    </CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/van-transfers/${transfer.id}`)}>
                      <Eye className="h-4 w-4" />
                    </Button>
                    {transfer.status === 'PENDING' && (
                      <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/van-transfers/edit/${transfer.id}`)}>
                        <Edit className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <p className="text-sm font-medium text-foreground">Transfer Route</p>
                    <div className="flex items-center gap-2 mt-1">
                      <div className="text-sm">
                        <p className="font-medium">{transfer.from_salesman_name}</p>
                        <p className="text-muted-foreground">From</p>
                      </div>
                      <ArrowRight className="h-4 w-4 text-muted-foreground" />
                      <div className="text-sm">
                        <p className="font-medium">{transfer.to_salesman_name}</p>
                        <p className="text-muted-foreground">To</p>
                      </div>
                    </div>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Items</p>
                    <p className="text-lg font-semibold text-blue-600 mt-1">
                      {transfer.items?.reduce((sum, item) => sum + item.quantity, 0) || 0} units
                    </p>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Status</p>
                    <Badge className={`mt-1 flex items-center gap-1 w-fit ${getStatusColor(transfer.status)}`}>
                      <StatusIcon className="h-3 w-3" />
                      {transfer.status}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Actions</p>
                    <div className="flex gap-2 mt-1">
                      {transfer.status === 'PENDING' && (
                        <>
                          <Button variant="outline" size="sm" className="text-green-600" onClick={() => handleApprove(transfer.id)}>
                            Approve
                          </Button>
                          <Button variant="outline" size="sm" className="text-red-600" onClick={() => handleReject(transfer.id)}>
                            Reject
                          </Button>
                        </>
                      )}
                      {transfer.status === 'APPROVED' && (
                        <Button variant="outline" size="sm" onClick={() => handleComplete(transfer.id)}>
                          Mark Complete
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {transfer.reason && (
                  <div className="mt-4 pt-4 border-t">
                    <p className="text-sm font-medium text-foreground">Reason</p>
                    <p className="text-sm text-muted-foreground mt-1">{transfer.reason}</p>
                  </div>
                )}

                {transfer.approved_by_name && (
                  <div className="mt-4 pt-4 border-t">
                    <p className="text-sm font-medium text-foreground">Approval Details</p>
                    <p className="text-sm text-muted-foreground mt-1">
                      Approved by: {transfer.approved_by_name}
                      {transfer.date_completed && (
                        <span> • Completed: {formatDateTime(transfer.date_completed)}</span>
                      )}
                    </p>
                  </div>
                )}

                {transfer.status === 'COMPLETED' && (
                  <div className="mt-4 pt-4 border-t border-green-500/20 bg-green-500/10 -mx-6 -mb-6 px-6 py-4 rounded-b-lg">
                    <p className="text-sm text-green-800">
                      Transfer completed successfully on {transfer.date_completed ? formatDateTime(transfer.date_completed) : 'N/A'}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {filteredTransfers.length === 0 && (
        <div className="text-center py-12">
          <Receipt className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No van transfers found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Van transfer requests will appear here.'}
          </p>
          <Button onClick={() => router.push('/dashboard/van-transfers/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Request Transfer
          </Button>
        </div>
      )}
    </div>
  );
}