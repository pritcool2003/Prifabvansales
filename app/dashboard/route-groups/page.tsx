'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { 
  Route,
  Plus,
  Search,
  Edit,
  Trash2,
  Package,
  User
} from 'lucide-react';

interface RouteGroup {
  id: string;
  group_name: string;
  salesman_id?: string;
  salesman_name?: string;
  journey_plan_id?: string;
  journey_plan_name?: string;
  description?: string;
  product_count: number;
  last_updated: string;
}

export default function RouteGroupsPage() {
  const [routeGroups, setRouteGroups] = useState<RouteGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    // Mock data for route groups
    setTimeout(() => {
      setRouteGroups([
        {
          id: '1',
          group_name: 'Beverages Group A',
          salesman_id: 'sales-1',
          salesman_name: 'John Doe',
          journey_plan_id: 'plan-1',
          journey_plan_name: 'Mumbai Route A',
          description: 'Cold drinks and juices for summer season',
          product_count: 15,
          last_updated: new Date().toISOString()
        },
        {
          id: '2',
          group_name: 'Snacks Bundle',
          salesman_id: 'sales-2',
          salesman_name: 'Jane Smith',
          description: 'Popular snack items for office areas',
          product_count: 8,
          last_updated: new Date().toISOString()
        }
      ]);
      setLoading(false);
    }, 1000);
  }, []);

  const filteredGroups = routeGroups.filter(group =>
    group.group_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    group.salesman_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    group.description?.toLowerCase().includes(searchTerm.toLowerCase())
  );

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
          <h1 className="text-3xl font-bold text-foreground">Route Groups</h1>
          <p className="text-muted-foreground mt-1">Organize products into route-specific groups</p>
        </div>
        <Button className="flex items-center gap-2">
          <Plus className="h-4 w-4" />
          Create Group
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search route groups..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredGroups.length} groups
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredGroups.map((group) => (
          <Card key={group.id} className="hover:shadow-lg transition-shadow">
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
                    <Route className="h-5 w-5 text-purple-600" />
                  </div>
                  <div>
                    <CardTitle className="text-lg">{group.group_name}</CardTitle>
                    <CardDescription className="text-sm text-muted-foreground">
                      {group.product_count} products
                    </CardDescription>
                  </div>
                </div>
                <div className="flex gap-1">
                  <Button variant="ghost" size="sm">
                    <Edit className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" className="text-red-600 hover:text-red-700">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {group.salesman_name && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <User className="h-4 w-4" />
                  {group.salesman_name}
                </div>
              )}
              
              {group.journey_plan_name && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Route className="h-4 w-4" />
                  {group.journey_plan_name}
                </div>
              )}

              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Package className="h-4 w-4" />
                {group.product_count} products included
              </div>

              {group.description && (
                <p className="text-sm text-muted-foreground mt-2">{group.description}</p>
              )}

              <div className="text-xs text-muted-foreground pt-2 border-t">
                Last updated: {new Date(group.last_updated).toLocaleDateString()}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredGroups.length === 0 && (
        <div className="text-center py-12">
          <Route className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No route groups found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by creating your first route group.'}
          </p>
          <Button>
            <Plus className="h-4 w-4 mr-2" />
            Create Group
          </Button>
        </div>
      )}
    </div>
  );
}