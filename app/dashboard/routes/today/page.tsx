'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { 
  Calendar,
  MapPin,
  User,
  Phone,
  Plus,
  ShoppingCart,
  Route
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

interface TodayCustomer {
  id: string;
  route_id: string;
  route_name: string;
  customer_id: string;
  customer_name: string;
  address: string;
  phone: string;
  sequence: number;
  visit_days: string;
  visited_today: boolean;
}

export default function TodaysBeatPage() {
  const router = useRouter();
  const [todaysCustomers, setTodaysCustomers] = useState<TodayCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentDay, setCurrentDay] = useState('');

  useEffect(() => {
    const today = new Date().toLocaleDateString('en-US-u-nu-latn', { weekday: 'short' }) /* sent to the server: always English */;
    setCurrentDay(today);
    fetchTodaysRoute(today);
  }, []);

  const fetchTodaysRoute = async (weekday: string) => {
    try {
      const data = await apiClient.getTodaysRoute(weekday);
      setTodaysCustomers(data);
    } catch (error: any) {
      toast.error(error.message || 'Failed to load today\'s route');
    } finally {
      setLoading(false);
    }
  };

  const getVisitDaysArray = (visitDays: string) => {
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
          <h1 className="text-3xl font-bold text-foreground">Today&apos;s Beat Plan</h1>
          <p className="text-muted-foreground mt-1">
            {new Date().toLocaleDateString('en-GB', { 
              weekday: 'long', 
              year: 'numeric', 
              month: 'long', 
              day: 'numeric' 
            })}
          </p>
        </div>
        <Button 
          variant="outline"
          onClick={() => router.push('/dashboard/routes')}
        >
          <Route className="h-4 w-4 mr-2" />
          All Routes
        </Button>
      </div>

      {todaysCustomers.length > 0 && (
        <div className="grid gap-4 md:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Total Visits</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-blue-600">{todaysCustomers.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Routes</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-green-600">
                {new Set(todaysCustomers.map(c => c.route_id)).size}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Completed</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-muted-foreground">{todaysCustomers.filter(c => c.visited_today).length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Pending</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-yellow-600">{todaysCustomers.filter(c => !c.visited_today).length}</div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="space-y-4">
        {todaysCustomers.map((customer) => (
          <Card key={customer.id} className="hover:shadow-lg transition-shadow">
            <CardHeader className="pb-4">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <div className="w-6 h-6 bg-blue-100 rounded-full flex items-center justify-center text-sm font-medium text-blue-600">
                      {customer.sequence}
                    </div>
                    {customer.customer_name}
                  </CardTitle>
                  <CardDescription className="flex items-center gap-4 mt-2">
                    <span className="flex items-center gap-1">
                      <Route className="h-3 w-3" />
                      {customer.route_name}
                    </span>
                    <span className="flex items-center gap-1">
                      <Phone className="h-3 w-3" />
                      {customer.phone || 'No phone'}
                    </span>
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button 
                    variant="outline" 
                    size="sm"
                    onClick={() => router.push(`/dashboard/orders/add?customer_id=${customer.customer_id}`)}
                  >
                    <ShoppingCart className="h-4 w-4 mr-1" />
                    New Order
                  </Button>
                  <Button 
                    variant="outline" 
                    size="sm"
                    onClick={() => router.push(`/dashboard/customers/view/${customer.customer_id}`)}
                  >
                    <User className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">Address</p>
                  <div className="flex items-start gap-2 mt-1">
                    <MapPin className="h-4 w-4 text-muted-foreground mt-0.5" />
                    <p className="text-sm text-muted-foreground">{customer.address || 'Not set'}</p>
                  </div>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Visit Days</p>
                  <div className="flex gap-1 mt-1">
                    {getVisitDaysArray(customer.visit_days).map((day) => (
                      <Badge key={day} className={`text-xs ${getDayColor(day)}`}>
                        {day}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {todaysCustomers.length === 0 && (
        <div className="text-center py-12">
          <Calendar className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No visits scheduled for today</h3>
          <p className="text-muted-foreground mb-4">
            No customers are scheduled for visits on {currentDay}. Check your route plans or create new ones.
          </p>
          <Button onClick={() => router.push('/dashboard/routes')}>
            <Route className="h-4 w-4 mr-2" />
            Manage Routes
          </Button>
        </div>
      )}
    </div>
  );
}