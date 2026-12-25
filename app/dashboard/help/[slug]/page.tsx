'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { ArticleBody } from '@/components/article-body';
import { useConfirm } from '@/components/confirm-dialog';
import { useAuth } from '@/components/providers/auth-provider';
import { useLanguage } from '@/contexts/LanguageContext';
import { RecordHeader, RecordState, day, useRecord } from '@/components/record-view';
import { apiClient } from '@/lib/api';
import { ArticleEditor } from '../ArticleEditor';

export default function HelpArticlePage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const { user } = useAuth() as any;
  const isAdmin = String(user?.role || '').toUpperCase() === 'ADMIN';
  const { language } = useLanguage() as any;
  const { data: a, state, message, reload } = useRecord(`/api/kb/${encodeURIComponent(slug)}`);
  const [lang, setLang] = useState<'en' | 'ar' | null>(null);
  const [editing, setEditing] = useState(false);
  const [voted, setVoted] = useState(false);
  const { ask, dialog } = useConfirm();
  if (!a) return <RecordState state={state} message={message} noun="Article" back="/dashboard/help" />;
  const ar = (lang || language) === 'ar' && Boolean(a.bodyAr);
  const vote = (helpful: boolean) => { setVoted(true); apiClient.request(`/api/kb/${slug}/feedback`, { method: 'POST', body: JSON.stringify({ helpful }) }).catch(() => undefined); };
  const remove = async () => {
    if (!(await ask({ title: a.builtIn ? 'Hide this article?' : 'Delete this article?', description: a.builtIn ? 'It came with the app. You can show it again by editing it.' : 'This cannot be undone.', confirmLabel: a.builtIn ? 'Hide' : 'Delete', destructive: true }))) return;
    try { await apiClient.request(`/api/kb/${slug}`, { method: 'DELETE' }); toast.success(a.builtIn ? 'Article hidden' : 'Article deleted'); router.push('/dashboard/help'); } catch (e: any) { toast.error(e?.message || 'That did not work'); }
  };
  const restore = async () => { try { await apiClient.request(`/api/kb/${slug}/restore`, { method: 'POST' }); toast.success('Original text restored'); reload(); } catch (e: any) { toast.error(e?.message || 'That did not work'); } };
  if (editing) return <div className="space-y-4"><h1 className="text-2xl font-semibold tracking-tight">Edit article</h1><ArticleEditor article={a} onDone={(s) => { setEditing(false); if (s) reload(); }} /></div>;
  return (
    <div className="max-w-3xl space-y-6">
      {dialog}
      <RecordHeader back="/dashboard/help" title={ar ? a.titleAr || a.titleEn : a.titleEn} subtitle={`${a.category} · updated ${day(a.updatedAt)}`} status={a.published ? undefined : 'Hidden'} actions={<>
        {a.bodyAr && <Button size="sm" variant="outline" onClick={() => setLang(ar ? 'en' : 'ar')}>{ar ? 'English' : 'العربية'}</Button>}
        {isAdmin && <><Button size="sm" variant="outline" onClick={() => setEditing(true)}>Edit</Button>{a.builtIn && a.customised && <Button size="sm" variant="outline" onClick={restore}>Restore original</Button>}<Button size="sm" variant="ghost" onClick={remove}>{a.builtIn ? 'Hide' : 'Delete'}</Button></>}
      </>} />
      <ArticleBody text={ar ? a.bodyAr : a.bodyEn} dir={ar ? 'rtl' : 'ltr'} />
      <div className="flex items-center gap-3 border-t border-border pt-4 text-sm">
        {voted ? <span className="text-muted-foreground">Thank you.</span> : <><span>Did this help?</span><Button size="sm" variant="outline" onClick={() => vote(true)}>Yes</Button><Button size="sm" variant="outline" onClick={() => vote(false)}>No</Button></>}
        {isAdmin && <span className="ms-auto text-xs text-muted-foreground">{a.helpful} yes · {a.notHelpful} no</span>}
      </div>
    </div>
  );
}
