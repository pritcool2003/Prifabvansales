'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Loader2, User } from 'lucide-react';
import { apiClient } from '@/lib/api';

// Takeover: this page showed invented values (phone, department, location) and "saved" profile and preference changes
// without calling any API. There is no self-service profile or password API, so the page now shows the signed-in account
// as stored on the server, read-only, and says who can change it.
export default function ProfilePage() {
  const [me, setMe] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiClient.getCurrentUser().then((r: any) => setMe(r?.user || r)).catch((e: any) => setError(e?.message || 'Failed to load your account'));
  }, []);

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground">My Account</h1>
        <p className="text-muted-foreground mt-1">The account you are signed in with</p>
      </div>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><User className="h-5 w-5" /> Account details</CardTitle>
          <CardDescription>Name, e-mail, role and password are changed by an administrator under Users.</CardDescription>
        </CardHeader>
        <CardContent>
          {error ? <p className="text-destructive">{error}</p> : !me ? <Loader2 className="h-6 w-6 animate-spin" /> : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="p-name">Name</Label><Input id="p-name" value={me.name || ''} readOnly /></div>
              <div className="space-y-2"><Label htmlFor="p-email">E-mail</Label><Input id="p-email" value={me.email || ''} readOnly /></div>
              <div className="space-y-2"><Label htmlFor="p-phone">Phone</Label><Input id="p-phone" value={me.phone || '—'} readOnly /></div>
              <div className="space-y-2"><Label>Role</Label><div><Badge variant="secondary">{me.role}</Badge></div></div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
