'use client';

/**
 * Server-side list (2026-12-25): search, filter and page in the database, so a list with 50,000 rows behaves like one with 50.
 * Typing waits 250 ms; an answer that arrives after a newer request is ignored.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '@/lib/api';

export function useServerList<T>(path: string, { params = {}, pageSize = 50, map, initialSearch = '' }: { params?: Record<string, string>; pageSize?: number; map?: (row: any) => T; initialSearch?: string } = {}) {
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearchText] = useState(initialSearch);
  const [page, setPage] = useState(1);
  const seq = useRef(0);
  const mapRef = useRef(map); mapRef.current = map;
  const first = useRef(true);
  const key = JSON.stringify(params);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const q = new URLSearchParams({ ...JSON.parse(key), page: String(page), limit: String(pageSize) });
      if (search.trim()) q.set('search', search.trim());
      const r = await apiClient.requestPage(`${path}?${q}`);
      if (mine !== seq.current) return;
      setRows(mapRef.current ? r.rows.map(mapRef.current) : (r.rows as T[]));
      setTotal(r.total); setCounts(r.counts); setError('');
    } catch (e: any) {
      if (mine === seq.current) { setError(e?.message || 'Could not load the list'); setRows([]); setTotal(0); }
    } finally { if (mine === seq.current) setLoading(false); }
  }, [path, key, page, pageSize, search]);

  useEffect(() => {
    const wait = first.current ? 0 : 250;
    first.current = false;
    const t = setTimeout(load, wait);
    return () => clearTimeout(t);
  }, [load]);

  const setSearch = useCallback((v: string) => { setSearchText(v); setPage(1); }, []);
  return { rows, setRows, total, counts, loading, error, search, setSearch, page, setPage, pageSize, reload: load };
}
