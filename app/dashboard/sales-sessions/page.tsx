'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  Clock,
  Plus,
  Search,
  Edit,
  Eye,
  Calendar,
  User,
  ShoppingCart,
  CreditCard,
  Play,
  Square
} from 'lucide-react';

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

interface Salesman {
  id: string;
  name: string;
  email: string;
}

export default function SalesSessionsPage() {
  const router = useRouter();
  const { formatAmount } = useCurrency();
  const [salesSessions, setSalesSessions] = useState<SalesSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  // Start Session State
  const [isStartSessionOpen, setIsStartSessionOpen] = useState(false);
  const [salesmen, setSalesmen] = useState<Salesman[]>([]);
  const [selectedSalesmanId, setSelectedSalesmanId] = useState('');
  const [openingCash, setOpeningCash] = useState('0');
  const [startingSession, setStartingSession] = useState(false);

  const fetchSessions = async () => {
    try {
      setLoading(true);
      const data = await apiClient.getSalesSessions();
      setSalesSessions(data);
    } catch (error) {
      console.error('Failed to fetch sessions:', error);
      toast.error('Failed to load sales sessions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSessions();
  }, []);

  const handleOpenStartSession = async () => {
    try {
      setIsStartSessionOpen(true);
      // Fetch salesmen
      const data = await apiClient.getUsers('SALESMAN');
      setSalesmen(data);
    } catch (error) {
      console.error('Failed to fetch salesmen:', error);
      toast.error('Failed to load salesmen list');
    }
  };

  const handleStartSession = async () => {
    if (!selectedSalesmanId) {
      toast.error('Please select a salesman');
      return;
    }

    try {
      setStartingSession(true);
      await apiClient.startSalesSession({
        salesman_id: selectedSalesmanId,
        opening_cash: parseFloat(openingCash) || 0
      });

      toast.success('Sales session started successfully');
      setIsStartSessionOpen(false);
      setSelectedSalesmanId('');
      setOpeningCash('0');
      fetchSessions(); // Refresh list
    } catch (error: any) {
      console.error('Failed to start session:', error);
      toast.error(error.response?.data?.error || 'Failed to start session');
    } finally {
      setStartingSession(false);
    }
  };

  const filteredSessions = salesSessions.filter(session =>
    session.salesman_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    session.session_date.includes(searchTerm)
  );

  const formatCurrency = (amount: number) => {
    return formatAmount(amount);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const formatTime = (dateString: string) => {
    return new Date(dateString).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'Reconciled': return 'bg-green-100 text-green-800';
      case 'Closed': return 'bg-blue-100 text-blue-800';
      case 'Open': return 'bg-yellow-100 text-yellow-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Reconciled': return Square;
      case 'Closed': return Square;
      case 'Open': return Play;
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
          <h1 className="text-3xl font-bold text-foreground">Sales Sessions</h1>
          <p className="text-muted-foreground mt-1">Track daily sales activities and cash reconciliation</p>
        </div>
        <Button onClick={handleOpenStartSession} className="flex items-center gap-2">
          <Plus className="h-4 w-4" />
          Start Session
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search sales sessions..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredSessions.length} sessions
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredSessions.length === 0 ? (
          <div className="text-center py-12">
            <Clock className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-2">No sales sessions found</h3>
            <p className="text-muted-foreground mb-4">
              {searchTerm ? 'Try adjusting your search terms.' : 'Sales sessions will appear here when started.'}
            </p>
            <Button onClick={handleOpenStartSession}>
              <Plus className="h-4 w-4 mr-2" />
              Start Session
            </Button>
          </div>
        ) : (
          filteredSessions.map((session) => {
            const StatusIcon = getStatusIcon(session.status);

            return (
              <Card key={session.id} className="hover:shadow-lg transition-shadow">
                <CardHeader className="pb-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Clock className="h-5 w-5 text-blue-600" />
                        Sales Session - {formatDate(session.session_date)}
                      </CardTitle>
                      <CardDescription className="flex items-center gap-4 mt-2">
                        <span className="flex items-center gap-1">
                          <User className="h-3 w-3" />
                          {session.salesman_name}
                        </span>
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {formatTime(session.start_time)}
                          {session.end_time && ` - ${formatTime(session.end_time)}`}
                        </span>
                        {session.duration && (
                          <span className="flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            Duration: {session.duration}
                          </span>
                        )}
                      </CardDescription>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/sales-sessions/${session.id}`)}>
                        <Eye className="h-4 w-4" />
                      </Button>
                      {session.status === 'Open' && (
                        <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/sales-sessions/${session.id}`)}>
                          <Edit className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                    <div>
                      <p className="text-sm font-medium text-foreground">Status</p>
                      <Badge className={`mt-1 flex items-center gap-1 w-fit ${getStatusColor(session.status)}`}>
                        <StatusIcon className="h-3 w-3" />
                        {session.status}
                      </Badge>
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">Orders Value</p>
                      <p className="text-lg font-semibold text-blue-600 flex items-center gap-1 mt-1">
                        <ShoppingCart className="h-4 w-4" />
                        {formatCurrency(session.total_orders_value)}
                      </p>
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">Collections</p>
                      <p className="text-lg font-semibold text-green-600 flex items-center gap-1 mt-1">
                        <CreditCard className="h-4 w-4" />
                        {formatCurrency(session.total_collections_value)}
                      </p>
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">Opening Cash</p>
                      <p className="text-sm text-muted-foreground mt-1">
                        {session.opening_cash ? formatCurrency(session.opening_cash) : 'Not set'}
                      </p>
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">Closing Cash</p>
                      <p className="text-sm text-muted-foreground mt-1">
                        {session.closing_cash ? formatCurrency(session.closing_cash) : 'Pending'}
                      </p>
                    </div>
                  </div>

                  {session.status === 'Open' && (
                    <div className="mt-4 pt-4 border-t">
                      <div className="flex gap-2">
                        {/* 
                          TODO: Implement these actions 
                          <Button variant="outline" size="sm">Add Order</Button>
                          <Button variant="outline" size="sm">Record Collection</Button>
                          <Button variant="outline" size="sm" className="text-red-600">Close Session</Button> 
                        */}
                      </div>
                    </div>
                  )}

                  {session.discrepancy_notes && (
                    <div className="mt-4 pt-4 border-t">
                      <p className="text-sm font-medium text-foreground">Discrepancy Notes</p>
                      <p className="text-sm text-yellow-300 mt-1 bg-yellow-500/10 border border-yellow-500/20 p-2 rounded">
                        {session.discrepancy_notes}
                      </p>
                    </div>
                  )}

                  {session.status === 'Reconciled' && (
                    <div className="mt-4 pt-4 border-t border-green-500/20 bg-green-500/10 -mx-6 -mb-6 px-6 py-4 rounded-b-lg">
                      <p className="text-sm text-green-800">
                        Session reconciled successfully. All cash and transactions balanced.
                      </p>
                    </div>
                  )}

                  {session.status === 'Closed' && (
                    <div className="mt-4 pt-4 border-t border-blue-500/20 bg-blue-500/10 -mx-6 -mb-6 px-6 py-4 rounded-b-lg">
                      <div className="flex items-center justify-between">
                        <p className="text-sm text-blue-800">
                          Session closed. Pending reconciliation.
                        </p>
                        <Button variant="outline" size="sm">
                          Reconcile
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      <Dialog open={isStartSessionOpen} onOpenChange={setIsStartSessionOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start New Sales Session</DialogTitle>
            <DialogDescription>
              Select a salesman and initialize funds to start the day.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Salesman</Label>
              <Select value={selectedSalesmanId} onValueChange={setSelectedSalesmanId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select salesman" />
                </SelectTrigger>
                <SelectContent>
                  {salesmen.map(salesman => (
                    <SelectItem key={salesman.id} value={salesman.id}>
                      {salesman.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Opening Cash</Label>
              <Input
                type="number"
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                min="0"
                step="0.01"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsStartSessionOpen(false)}>Cancel</Button>
            <Button onClick={handleStartSession} disabled={startingSession}>
              {startingSession ? 'Starting...' : 'Start Session'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}