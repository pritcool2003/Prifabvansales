'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Route,
  Plus,
  Search,
  Edit,
  Eye,
  Users,
  MapPin,
  Calendar
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useAuth } from '@/components/providers/auth-provider';

interface BeatRoute {
  id: string;
  name: string;
  description?: string;
  customer_count: number;
  created_at: string;
}

export default function BeatPlansPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [routes, setRoutes] = useState<BeatRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    fetchRoutes();
  }, []);

  const fetchRoutes = async () => {
    try {
      const data = await apiClient.getRoutes();
      setRoutes(data);
    } catch (error: any) {
      toast.error(error.message || 'Failed to load routes');
    } finally {
      setLoading(false);
    }
  };

  const filteredRoutes = routes.filter(route =>
    route.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    route.description?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <div className="h-4 bg-muted rounded animate-pulse mb-2"></div>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
              </CardHeader>
              <CardContent>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
              </CardContent>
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
          <h1 className="text-3xl font-bold text-foreground">Beat Plans (Routes)</h1>
          <p className="text-muted-foreground mt-1">Organize customers into sales routes with visit schedules</p>
        </div>
        {user?.role !== 'salesman' && (
          <Button
            className="flex items-center gap-2"
            onClick={() => router.push('/dashboard/routes/add')}
          >
            <Plus className="h-4 w-4" />
            Create Route
          </Button>
        )}
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search routes..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Button
          variant="outline"
          onClick={() => router.push('/dashboard/routes/today')}
        >
          <Calendar className="h-4 w-4 mr-2" />
          Today&apos;s Beat
        </Button>
        <Badge variant="secondary" className="text-sm">
          {filteredRoutes.length} routes
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredRoutes.map((route) => (
          <Card key={route.id} className="hover:shadow-lg transition-shadow">
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
                    <Route className="h-5 w-5 text-blue-600" />
                  </div>
                  <div>
                    <CardTitle className="text-lg">{route.name}</CardTitle>
                    <CardDescription className="text-sm text-muted-foreground">
                      Created {formatDate(route.created_at || (route as any).createdAt)}
                    </CardDescription>
                  </div>
                </div>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => router.push(`/dashboard/routes/${route.id}`)}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  {user?.role !== 'salesman' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => router.push(`/dashboard/routes/edit/${route.id}`)}
                    >
                      <Edit className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Users className="h-4 w-4" />
                {(route as any)._count?.routeCustomers ?? 0} customers assigned
              </div>

              {route.description && (
                <p className="text-sm text-muted-foreground">{route.description}</p>
              )}

              <div className="flex gap-2 pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => router.push(`/dashboard/routes/${route.id}`)}
                >
                  <MapPin className="h-4 w-4 mr-1" />
                  View Plan
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredRoutes.length === 0 && (
        <div className="text-center py-12">
          <Route className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No routes found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by creating your first beat plan.'}
          </p>
          {user?.role !== 'salesman' && (
            <Button onClick={() => router.push('/dashboard/routes/add')}>
              <Plus className="h-4 w-4 mr-2" />
              Create Route
            </Button>
          )}
        </div>
      )}
    </div>
  );
}