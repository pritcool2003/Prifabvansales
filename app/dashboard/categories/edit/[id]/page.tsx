'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Panel, RecordHeader, RecordState, useRecord } from '@/components/record-view';
import { apiClient } from '@/lib/api';

export default function EditCategoryPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const all = useRecord<any[]>('/api/categories');
  const c = all.data?.find((x) => x.id === id);
  const [form, setForm] = useState({ name: '', description: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (c) setForm({ name: c.name, description: c.description || '' }); }, [c]);
  if (!c) return <RecordState state={all.state === 'ready' ? 'missing' : all.state} message={all.message} noun="Category" back="/dashboard/categories" />;
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); try { await apiClient.request(`/api/categories/${id}`, { method: 'PUT', body: JSON.stringify(form) }); toast.success('Category saved'); router.push('/dashboard/categories'); } catch (err: any) { toast.error(err?.message || 'Could not save'); setBusy(false); } };
  return (
    <form onSubmit={save} className="max-w-xl space-y-5">
      <RecordHeader back="/dashboard/categories" title="Edit category" />
      <Panel title="Category"><div className="space-y-3">
        <div className="space-y-1"><Label htmlFor="cat-name">Name</Label><Input id="cat-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="cat-desc">Description</Label><Textarea id="cat-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
      </div></Panel>
      <Button type="submit" disabled={busy || !form.name.trim()}>Save</Button>
    </form>
  );
}
