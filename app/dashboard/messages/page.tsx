'use client';

/**
 * Messages (competitor coverage, 2026-12-24): direct messages and broadcasts between the office/supervisors and salesmen.
 * Salesmen read and reply on the phone (also offline; replies are sent when the phone syncs).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { MessageSquare, Send, Loader2 } from 'lucide-react';
import { toast } from '@/lib/toast';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';

export default function MessagesPage() {
  const [messages, setMessages] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [to, setTo] = useState('BROADCAST:SALESMAN');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState('NORMAL');
  const [thread, setThread] = useState<string | null>(null);
  const [reply, setReply] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, c] = await Promise.all([apiClient.request('/api/messages'), apiClient.request('/api/messages/contacts')]);
      setMessages(m); setContacts(c);
      const unread = m.filter((x: any) => !x.read).map((x: any) => x.id);
      if (unread.length) apiClient.request('/api/messages/read', { method: 'POST', body: JSON.stringify({ ids: unread }) }).catch(() => undefined);
    } catch (e) { toast.error(describeApiError(e, 'Failed to load messages')); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const threads = useMemo(() => {
    const map: Record<string, any[]> = {};
    for (const m of messages) { const k = m.threadId || m.id; (map[k] ||= []).push(m); }
    return Object.keys(map).map((id) => ({ id, list: map[id].sort((a: any, b: any) => +new Date(a.createdAt) - +new Date(b.createdAt)) }))
      .sort((a, b) => +new Date(b.list[b.list.length - 1].createdAt) - +new Date(a.list[a.list.length - 1].createdAt));
  }, [messages]);

  const send = async () => {
    try {
      const target = to.startsWith('BROADCAST:') ? { broadcastRole: to.split(':')[1] } : { recipientId: to };
      await apiClient.request('/api/messages', { method: 'POST', body: JSON.stringify({ ...target, body, priority }) });
      setBody(''); toast.success('Sent'); load();
    } catch (e) { toast.error(describeApiError(e, 'Could not send')); }
  };
  const sendReply = async (threadId: string) => {
    try { await apiClient.request('/api/messages', { method: 'POST', body: JSON.stringify({ threadId, body: reply }) }); setReply(''); load(); }
    catch (e) { toast.error(describeApiError(e, 'Could not send')); }
  };
  const label = (m: any) => (m.recipientId ? `${m.sender?.name} → ${m.recipient?.name}` : `${m.sender?.name} → all ${m.broadcastRole === 'ALL' ? 'staff' : 'salesmen'}`);

  return (
    <div className="space-y-6 p-6">
      <h1 className="text-2xl font-bold">Messages</h1>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Send className="h-5 w-5" />New message</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <select className="h-9 rounded-md border border-border bg-card px-2 text-sm text-foreground" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="BROADCAST:SALESMAN">Broadcast: all salesmen</option>
              <option value="BROADCAST:ALL">Broadcast: all staff</option>
              {contacts.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.role.toLowerCase()})</option>)}
            </select>
            <select className="h-9 rounded-md border border-border bg-card px-2 text-sm text-foreground" value={priority} onChange={(e) => setPriority(e.target.value)}><option>NORMAL</option><option>URGENT</option></select>
          </div>
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Message" maxLength={2000} />
          <Button onClick={send} disabled={!body.trim()}>Send</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><MessageSquare className="h-5 w-5" />Conversations</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {loading && <Loader2 className="h-5 w-5 animate-spin" />}
          {threads.map((t) => (
            <div key={t.id} className="rounded-md border p-3">
              <button className="w-full text-left" onClick={() => setThread(thread === t.id ? null : t.id)}>
                <div className="flex items-center gap-2 text-sm font-semibold">{label(t.list[0])}{t.list[0].priority === 'URGENT' && <Badge variant="destructive">Urgent</Badge>}<span className="ml-auto text-xs font-normal text-muted-foreground">{t.list.length} message(s)</span></div>
                <div className="truncate text-sm text-muted-foreground">{t.list[t.list.length - 1].body}</div>
              </button>
              {thread === t.id && (
                <div className="mt-3 space-y-2">
                  {t.list.map((m: any) => (
                    <div key={m.id} className="rounded bg-muted p-2 text-sm"><div className="text-xs text-muted-foreground">{m.sender?.name} · {new Date(m.createdAt).toLocaleString()}</div>{m.body}</div>
                  ))}
                  <Textarea value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply" maxLength={2000} />
                  <Button size="sm" onClick={() => sendReply(t.id)} disabled={!reply.trim()}>Reply</Button>
                </div>
              )}
            </div>
          ))}
          {!loading && !threads.length && <p className="text-sm text-muted-foreground">No messages yet</p>}
        </CardContent>
      </Card>
    </div>
  );
}
