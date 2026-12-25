'use client';

import { useState } from 'react';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ArticleBody } from '@/components/article-body';
import { apiClient } from '@/lib/api';

const ROLES = ['SALESMAN', 'WAREHOUSE', 'SUPERVISOR', 'ACCOUNTANT', 'AUDITOR'];
const CATEGORIES = ['Getting started', 'On the road', 'Money', 'Stock', 'Office', 'Setup', 'Problems'];

export function ArticleEditor({ article, onDone }: { article?: any; onDone: (saved: any | null) => void }) {
  const [f, setF] = useState({ titleEn: article?.titleEn || '', titleAr: article?.titleAr || '', category: article?.category || 'Getting started', keywords: article?.keywords || '', bodyEn: article?.bodyEn || '', bodyAr: article?.bodyAr || '', roles: (article?.roles || []) as string[], published: article?.published ?? true });
  const [busy, setBusy] = useState(false); const [preview, setPreview] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await apiClient.request(article ? `/api/kb/${article.slug}` : '/api/kb', { method: article ? 'PUT' : 'POST', body: JSON.stringify(f) }); toast.success('Article saved'); onDone(r); }
    catch (err: any) { toast.error(err?.message || 'Could not save'); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="space-y-4 rounded-lg border border-border bg-card p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="kb-t">Title</Label><Input id="kb-t" required value={f.titleEn} onChange={(e) => setF({ ...f, titleEn: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="kb-ta">Title in Arabic (optional)</Label><Input id="kb-ta" dir="rtl" value={f.titleAr} onChange={(e) => setF({ ...f, titleAr: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="kb-c">Category</Label><Input id="kb-c" required list="kb-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /><datalist id="kb-cats">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist></div>
        <div className="space-y-1"><Label htmlFor="kb-k">Other words people may search for</Label><Input id="kb-k" value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} /></div>
      </div>
      <fieldset className="text-sm"><legend className="mb-1 font-medium">Who can read it <span className="font-normal text-muted-foreground">(none ticked = everyone)</span></legend>
        <div className="flex flex-wrap gap-4">{ROLES.map((r) => <label key={r} className="flex items-center gap-1.5"><input type="checkbox" checked={f.roles.includes(r)} onChange={(e) => setF({ ...f, roles: e.target.checked ? [...f.roles, r] : f.roles.filter((x) => x !== r) })} />{r.toLowerCase()}</label>)}</div></fieldset>
      {preview ? <div className="rounded-md border border-border p-4"><ArticleBody text={f.bodyEn} /></div> : <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="kb-b">Text</Label><Textarea id="kb-b" required rows={14} value={f.bodyEn} onChange={(e) => setF({ ...f, bodyEn: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="kb-ba">Text in Arabic (optional)</Label><Textarea id="kb-ba" dir="rtl" rows={14} value={f.bodyAr} onChange={(e) => setF({ ...f, bodyAr: e.target.value })} /></div>
      </div>}
      <p className="text-xs text-muted-foreground">Start a line with ## for a heading, - for a list, 1. for steps. Put **two stars** around bold words.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        <Button type="button" variant="outline" onClick={() => setPreview(!preview)}>{preview ? 'Edit' : 'Preview'}</Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>Cancel</Button>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.published} onChange={(e) => setF({ ...f, published: e.target.checked })} />Visible to readers</label>
      </div>
    </form>
  );
}
