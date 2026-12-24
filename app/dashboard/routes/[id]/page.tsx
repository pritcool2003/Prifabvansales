'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { 
  Route,
  ArrowLeft,
  Plus,
  Users,
  MapPin,
  Calendar,
  Save,
  Trash2
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers/auth-provider';

interface RouteCustomer {
  id: string;
  customer_id: string;
  customer_name: string;
  address: string;
  phone: string;
  sequence: number;
  visit_days: string;
}

interface Customer {
  id: string;
  name: string;
}

const normalizeRouteCustomer = (rc: any): RouteCustomer => ({
  id: rc?.id || '',
  customer_id: rc?.customer_id || rc?.customerId || rc?.customer?.id || '',
  customer_name: rc?.customer_name || rc?.customer?.name || 'Unknown customer',
  address: rc?.address || rc?.customer?.address || '',
  phone: rc?.phone || rc?.customer?.phone || '',
  sequence: Number(rc?.sequence ?? 0),
  visit_days: rc?.visit_days ?? rc?.visitDays ?? '',
});

export default function RouteDetailPage() {
  const router = useRouter();
  const params = useParams();
  const { user } = useAuth();
  const routeId = params.id as string;
  
  const [routeCustomers, setRouteCustomers] = useState<RouteCustomer[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [newAssignment, setNewAssignment] = useState({
    customer_id: '',
    sequence: 1,
    visit_days: ''
  });

  useEffect(() => {
    fetchRoutePlan();
    fetchCustomers();
  }, [routeId]);

  const fetchRoutePlan = async () => {
    try {
      const data = await apiClient.getRoutePlan(routeId);
      const list = Array.isArray(data) ? data : [];
      setRouteCustomers(list.map(normalizeRouteCustomer));
    } catch (error: any) {
      toast.error(error.message || 'Failed to load route plan');
    } finally {
      setLoading(false);
    }
  };

  const fetchCustomers = async () => {
    try {
      const data = await apiClient.getCustomers();
      setCustomers(data);
    } catch (error) {
      console.error('Error fetching customers:', error);
    }
  };

  const handleAddCustomer = async () => {
    if (!newAssignment.customer_id || !newAssignment.visit_days) {
      toast.error('Please select customer and visit days');
      return;
    }

    setAdding(true);
    try {
      await apiClient.assignCustomerToRoute(routeId, {
        customer_id: newAssignment.customer_id,
        sequence: newAssignment.sequence,
        visit_days: newAssignment.visit_days
      });
      
      toast.success('Customer assigned to route');
      fetchRoutePlan();
      setNewAssignment({ customer_id: '', sequence: routeCustomers.length + 1, visit_days: '' });
    } catch (error: any) {
      toast.error(error.message || 'Failed to assign customer');
    } finally {
      setAdding(false);
    }
  };

  const getVisitDaysArray = (visitDays?: string) => {
    return (visitDays || '').split(',').filter(day => day.trim());
  };

  const getDayColor = (day: string) => {
    const colors: { [key: string]: string } = {
      'Mon': 'bg-blue-100 text-blue-800',
      'Tue': 'bg-green-100 text-green-800',
      'Wed': 'bg-yellow-100 text-yellow-800',
      'Thu': 'bg-purple-100 text-purple-800',
      'Fri': 'bg-red-100 text-red-800',
      'Sat': 'bg-orange-100 text-orange-800',
      'Sun': 'bg-muted/50 text-foreground'
    };
    return colors[day] || 'bg-muted/50 text-foreground';
  };

  if (loading) {
    return (
      <div className="p-6">
        <Card>
          <CardHeader>
            <div className="h-6 bg-muted rounded animate-pulse mb-2"></div>
            <div className="h-4 bg-muted rounded animate-pulse"></div>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="h-4 bg-muted rounded animate-pulse"></div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">Route Plan</h1>
          <p className="text-muted-foreground mt-1">Manage customer assignments and visit schedules</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          {/* Route Customers */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5 text-blue-600" />
                Assigned Customers ({routeCustomers.length})
              </CardTitle>
              <CardDescription>Customers assigned to this route with visit schedule</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {routeCustomers.map((customer) => (
                  <div key={customer.id} className="flex items-center justify-between p-4 border rounded-lg">
                    <div className="flex items-center gap-4">
                      <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center text-sm font-medium text-blue-600">
                        {customer.sequence}
                      </div>
                      <div>
                        <h4 className="font-medium">{customer.customer_name}</h4>
                        <p className="text-sm text-muted-foreground">{customer.address}</p>
                        <p className="text-sm text-muted-foreground">{customer.phone}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex gap-1">
                        {getVisitDaysArray(customer.visit_days).map((day) => (
                          <Badge key={day} className={`text-xs ${getDayColor(day)}`}>
                            {day}
                          </Badge>
                        ))}
                      </div>
                      {user?.role !== 'salesman' && (
                        <Button variant="ghost" size="sm" className="text-red-600">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}

                {routeCustomers.length === 0 && (
                  <div className="text-center py-8">
                    <Users className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                    <p className="text-muted-foreground">No customers assigned to this route yet</p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Add Customer Sidebar */}
        {user?.role !== 'salesman' && (
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Plus className="h-5 w-5 text-green-600" />
                  Add Customer
                </CardTitle>
                <CardDescription>Assign a customer to this route</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="customer_id">Customer *</Label>
                  <Select 
                    value={newAssignment.customer_id} 
                    onValueChange={(value) => setNewAssignment(prev => ({ ...prev, customer_id: value }))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select customer" />
                    </SelectTrigger>
                    <SelectContent>
                      {customers
                        .filter(c => !routeCustomers.find(rc => rc.customer_id === c.id))
                        .map((customer) => (
                        <SelectItem key={customer.id} value={customer.id}>
                          {customer.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="sequence">Visit Sequence</Label>
                  <Input
                    id="sequence"
                    type="number"
                    min="1"
                    value={newAssignment.sequence}
                    onChange={(e) => setNewAssignment(prev => ({ 
                      ...prev, 
                      sequence: parseInt(e.target.value) || 1 
                    }))}
                  />
                </div>

                <div className="space-y-2">
                  <Label>Visit Days *</Label>
                  <div className="grid grid-cols-4 gap-2">
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => {
                      const isSelected = newAssignment.visit_days.includes(day);
                      return (
                        <Button
                          key={day}
                          type="button"
                          variant={isSelected ? "default" : "outline"}
                          size="sm"
                          onClick={() => {
                            const days = getVisitDaysArray(newAssignment.visit_days);
                            if (isSelected) {
                              const filtered = days.filter(d => d !== day);
                              setNewAssignment(prev => ({ ...prev, visit_days: filtered.join(',') }));
                            } else {
                              setNewAssignment(prev => ({ ...prev, visit_days: [...days, day].join(',') }));
                            }
                          }}
                        >
                          {day}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                <Button 
                  onClick={handleAddCustomer}
                  disabled={adding || !newAssignment.customer_id || !newAssignment.visit_days}
                  className="w-full"
                >
                  <Save className="h-4 w-4 mr-2" />
                  {adding ? 'Adding...' : 'Add Customer'}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Quick Actions</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Button 
                  className="w-full justify-start"
                  variant="outline"
                  onClick={() => router.push('/dashboard/routes/today')}
                >
                  <Calendar className="h-4 w-4 mr-2" />
                  View Today&apos;s Beat
                </Button>
                <Button 
                  className="w-full justify-start"
                  variant="outline"
                  onClick={() => router.push('/dashboard/routes')}
                >
                  <MapPin className="h-4 w-4 mr-2" />
                  All Routes
                </Button>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
