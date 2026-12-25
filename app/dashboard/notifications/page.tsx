'use client';

/** Notification log (competitor coverage, 2026-12-24): invoice emails and SMS/WhatsApp delivery notices, with channel readiness. */
import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Bell } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

export default function NotificationLogPage() {
  const [data, setData] = useState<any>({ readiness: {}, logs: [] });
  useEffect(() => { apiClient.request('/api/notification-log').then(setData).catch((e: any) => toast.error(describeApiError(e, 'Failed to load the notification log'))); }, []);
  const r = data.readiness || {};
  return (
    <div className="space-y-6 p-6">
      <div><h1 className="text-2xl font-bold">Customer Notifications</h1><p className="text-sm text-muted-foreground">Invoice emails and delivery notices. A channel sends nothing until its provider is configured on the server; SMS and WhatsApp go only to customers who agreed.</p></div>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Bell className="h-5 w-5" />Channels</CardTitle><CardDescription>Configured on the server (SMTP_*, NOTIFY_SMS_*, NOTIFY_WHATSAPP_*).</CardDescription></CardHeader>
        <CardContent className="flex gap-3">
          {['email', 'sms', 'whatsapp'].map((k) => <Badge key={k} variant={r[k] ? 'default' : 'secondary'}>{k.toUpperCase()}: {r[k] ? 'configured' : 'not configured'}</Badge>)}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <Table>
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Channel</TableHead><TableHead>To</TableHead><TableHead>Subject / text</TableHead><TableHead>Status</TableHead><TableHead>Detail</TableHead></TableRow></TableHeader>
            <TableBody>
              {(data.logs || []).map((l: any) => (
                <TableRow key={l.id}><TableCell>{new Date(l.createdAt).toLocaleString()}</TableCell><TableCell>{l.channel}</TableCell><TableCell>{l.recipient}</TableCell>
                  <TableCell className="max-w-80 truncate" title={l.body}>{l.subject || l.body}</TableCell>
                  <TableCell><Badge variant={l.status === 'SENT' ? 'default' : l.status === 'FAILED' ? 'destructive' : 'secondary'}>{l.status}</Badge></TableCell>
                  <TableCell className="max-w-64 truncate text-xs" title={l.error || l.providerRef || ''}>{l.error || l.providerRef || ''}</TableCell></TableRow>
              ))}
              {!(data.logs || []).length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Nothing sent yet</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
