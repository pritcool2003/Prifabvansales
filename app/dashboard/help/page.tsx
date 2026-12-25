'use client';

/** Knowledge base (2026-12-25): search and browse help articles; administrators add and edit them. */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Plus, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/components/providers/auth-provider';
import { useLanguage } from '@/contexts/LanguageContext';
import { apiClient } from '@/lib/api';
import { ArticleEditor } from './ArticleEditor';

export default function HelpPage() {
  const { user } = useAuth() as any;
  const isAdmin = String(user?.role || '').toUpperCase() === 'ADMIN';
  const { language } = useLanguage() as any;
  const ar = language === 'ar';
  const [articles, setArticles] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  const [adding, setAdding] = useState(false);
  const load = () => apiClient.request('/api/kb').then((r: any) => { setArticles(r.articles); setError(''); }).catch((e: any) => { setArticles([]); setError(e?.message || 'Could not load the articles'); });
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return; }
    let gone = false;
    const t = setTimeout(() => apiClient.request(`/api/kb/search?q=${encodeURIComponent(q.trim())}`).then((r: any) => { if (!gone) setFound(r.results); }).catch(() => { if (!gone) setFound([]); }), 200);
    return () => { gone = true; clearTimeout(t); };
  }, [q]);
  const groups = useMemo(() => { const m = new Map<string, any[]>(); (articles || []).forEach((a) => m.set(a.category, [...(m.get(a.category) || []), a])); return Array.from(m.entries()); }, [articles]);
  const title = (a: any) => (ar && a.titleAr ? a.titleAr : a.titleEn);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-semibold tracking-tight">Help</h1><p className="mt-0.5 text-sm text-muted-foreground">How to do each job in the app, step by step</p></div>
        {isAdmin && <Button size="sm" onClick={() => setAdding(true)}><Plus className="mr-1.5 h-4 w-4" />Add article</Button>}
      </div>
      <div className="relative max-w-xl">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input autoFocus aria-label="Search help" placeholder="What do you need help with? For example: customer over credit limit" value={q} onChange={(e) => setQ(e.target.value)} className="h-10 bg-card pl-9" />
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {adding && <ArticleEditor onDone={(saved) => { setAdding(false); if (saved) load(); }} />}
      {found ? (
        <ul className="max-w-3xl divide-y divide-border rounded-lg border border-border bg-card" data-testid="kb-results">
          {found.map((a) => <li key={a.slug}><Link href={`/dashboard/help/${a.slug}`} className="block px-4 py-3 hover:bg-muted/40"><div className="font-medium">{title(a)}</div><p className="mt-0.5 text-sm text-muted-foreground">{ar && a.snippetAr ? a.snippetAr : a.snippet}</p></Link></li>)}
          {!found.length && <li className="px-4 py-6 text-sm text-muted-foreground">Nothing found. Try other words, or ask your administrator.</li>}
        </ul>
      ) : articles === null ? <div className="grid gap-6 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-40 animate-pulse rounded-lg bg-muted" />)}</div> : (
        <div className="columns-1 gap-x-8 md:columns-2 xl:columns-3">
          {groups.map(([cat, list]) => (
            <section key={cat} className="mb-6 break-inside-avoid"><h2 className="mb-1 border-b border-border pb-1.5 text-sm font-semibold">{cat}</h2>
              <ul>{list.map((a) => <li key={a.slug}><Link href={`/dashboard/help/${a.slug}`} className="flex items-center justify-between gap-2 py-1.5 text-sm hover:text-primary"><span>{title(a)}</span>{!a.published && <Badge variant="outline">Hidden</Badge>}</Link></li>)}</ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
