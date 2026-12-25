'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  MapPin,
  Plus,
  Search,
  Edit,
  Eye,
  Calendar,
  User,
  Route,
  Clock,
  Users
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

interface JourneyPlan {
  id: string;
  plan_name: string;
  salesman_id: string;
  salesman_name: string;
  start_date: string;
  end_date: string;
  description?: string;
  status: string;
  customer_count: number;
  customer_stops?: Array<{
    customer_name: string;
    visit_order: number;
    estimated_time: string;
    notes: string;
  }>;
}

export default function JourneyPlansPage() {
  const router = useRouter();
  const [journeyPlans, setJourneyPlans] = useState<JourneyPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedPlan, setSelectedPlan] = useState<JourneyPlan | null>(null);
  const [isViewDialogOpen, setIsViewDialogOpen] = useState(false);

  useEffect(() => {
    fetchPlans();
  }, []);

  const fetchPlans = async () => {
    try {
      setLoading(true);
      const data = await apiClient.getJourneyPlans();
      setJourneyPlans(data);
    } catch (error) {
      console.error('Error fetching journey plans:', error);
      toast.error('Failed to load journey plans');
    } finally {
      setLoading(false);
    }
  };

  const filteredPlans = journeyPlans.filter(plan =>
    plan.plan_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    plan.salesman_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    plan.description?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const getStatusColor = (status: string) => {
    switch (status.toLowerCase()) {
      case 'active': return 'bg-green-100 text-green-800';
      case 'planned': return 'bg-blue-100 text-blue-800';
      case 'completed': return 'bg-muted/50 text-foreground';
      case 'cancelled': return 'bg-red-100 text-red-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  const handleViewPlan = (plan: JourneyPlan) => {
    setSelectedPlan(plan);
    setIsViewDialogOpen(true);
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="space-y-4">
          {[...Array(4)].map((_, i) => (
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
          <h1 className="text-3xl font-bold text-foreground">Journey Plans</h1>
          <p className="text-muted-foreground mt-1">Plan and track sales routes</p>
        </div>
        <Button
          className="flex items-center gap-2"
          onClick={() => router.push('/dashboard/journey-plans/add')}
        >
          <Plus className="h-4 w-4" />
          Create Plan
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search journey plans..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredPlans.length} plans
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredPlans.map((plan) => (
          <Card key={plan.id} className="hover:shadow-lg transition-shadow">
            <CardHeader className="pb-4">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Route className="h-5 w-5 text-blue-600" />
                    {plan.plan_name}
                  </CardTitle>
                  <CardDescription className="flex items-center gap-4 mt-2">
                    <span className="flex items-center gap-1">
                      <User className="h-3 w-3" />
                      {plan.salesman_name}
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {formatDate(plan.start_date)} - {plan.end_date ? formatDate(plan.end_date) : 'no end date'}
                    </span>
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleViewPlan(plan)}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => router.push(`/dashboard/journey-plans/edit/${plan.id}`)}
                  >
                    <Edit className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">Status</p>
                  <Badge className={`mt-1 ${getStatusColor(plan.status)}`}>
                    {plan.status}
                  </Badge>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Customers</p>
                  <p className="text-lg font-semibold text-blue-600 mt-1 flex items-center gap-1">
                    <Users className="h-4 w-4" />
                    {plan.customer_count} customers
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Duration</p>
                  <p className="text-sm text-muted-foreground mt-1 flex items-center gap-1">
                    <Clock className="h-4 w-4" />
                    {plan.end_date ? `${Math.max(1, Math.ceil((new Date(plan.end_date).getTime() - new Date(plan.start_date).getTime()) / 86400000))} days` : 'Open-ended'}
                  </p>
                </div>
              </div>
              {plan.description && (
                <div className="mt-4 pt-4 border-t">
                  <p className="text-sm font-medium text-foreground">Description</p>
                  <p className="text-sm text-muted-foreground mt-1">{plan.description}</p>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredPlans.length === 0 && (
        <div className="text-center py-12">
          <MapPin className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No journey plans found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by creating your first journey plan.'}
          </p>
          <Button onClick={() => router.push('/dashboard/journey-plans/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Create Plan
          </Button>
        </div>
      )}

      {/* View Plan Dialog */}
      <Dialog open={isViewDialogOpen} onOpenChange={setIsViewDialogOpen}>
        <DialogContent className="max-w-2xl bg-card border-border p-0 overflow-hidden gap-0 shadow-2xl">
          <DialogHeader className="p-6 pb-4 border-b border-border">
            <div className="flex items-center justify-between">
              <div>
                <DialogTitle className="text-xl font-bold text-white">
                  {selectedPlan?.plan_name}
                </DialogTitle>
                <div className="flex items-center gap-2 mt-2">
                  <Badge variant="outline" className={`${selectedPlan && getStatusColor(selectedPlan.status)} border-0`}>
                    {selectedPlan?.status}
                  </Badge>
                  <span className="text-sm text-muted-foreground">Route Details</span>
                </div>
              </div>
            </div>
          </DialogHeader>

          {selectedPlan && (
            <div className="p-6 overflow-y-auto max-h-[70vh]">
              {/* Summary Cards */}
              <div className="grid grid-cols-2 gap-4 mb-6">
                <div className="bg-muted p-4 rounded-lg border border-input">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Assigned To</span>
                  <div className="flex items-center gap-2 mt-1">
                    <User className="h-4 w-4 text-blue-400" />
                    <span className="font-medium text-gray-200">{selectedPlan.salesman_name}</span>
                  </div>
                </div>
                <div className="bg-muted p-4 rounded-lg border border-input">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Duration</span>
                  <div className="flex items-center gap-2 mt-1">
                    <Calendar className="h-4 w-4 text-blue-400" />
                    <span className="font-medium text-gray-200">
                      {formatDate(selectedPlan.start_date)} - {selectedPlan.end_date ? formatDate(selectedPlan.end_date) : 'no end date'}
                    </span>
                  </div>
                </div>
              </div>

              {selectedPlan.description && (
                <div className="mb-8 text-sm text-muted-foreground bg-blue-900/20 p-3 rounded border border-blue-900/30">
                  {selectedPlan.description}
                </div>
              )}

              {/* Timeline */}
              {selectedPlan.customer_stops && selectedPlan.customer_stops.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold text-gray-200 mb-4 flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-muted-foreground" />
                    Route Itinerary
                  </h3>

                  <div className="ml-2 pl-4 border-l-2 border-input space-y-6">
                    {selectedPlan.customer_stops.map((stop, index) => (
                      <div key={index} className="relative">
                        {/* Dot */}
                        <div className="absolute -left-[21px] top-1 h-3 w-3 rounded-full bg-blue-500 ring-4 ring-card" />

                        <div className="bg-muted rounded-lg border border-input p-3 hover:border-blue-900/50 transition-colors shadow-sm">
                          <div className="flex justify-between items-start mb-1">
                            <div className="flex items-center gap-2">
                              <span className="flex items-center justify-center w-5 h-5 rounded-full bg-blue-900/30 text-blue-400 text-xs font-bold">
                                {stop.visit_order}
                              </span>
                              <span className="font-semibold text-gray-200">{stop.customer_name}</span>
                            </div>
                            <div className="flex items-center text-xs text-muted-foreground bg-[#333] px-2 py-1 rounded">
                              <Clock className="h-3 w-3 mr-1" />
                              {stop.estimated_time}
                            </div>
                          </div>
                          {stop.notes && (
                            <p className="text-sm text-muted-foreground pl-7 mt-1">
                              {stop.notes}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}