'use client';

/**
 * Licensed modules (2026-12-24): which optional modules this installation's licence includes (GET /api/modules). The server
 * enforces them; the web hides menus and pages for modules that are off.
 */
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api';

export type ModuleKey = 'VAN_SALES' | 'PRESALES' | 'DELIVERY' | 'MERCHANDISING' | 'SURVEYS_ASSETS' | 'B2B_PORTAL' | 'AI_ASSIST';
export type ModuleInfo = { status: string; message: string | null; modules: Record<ModuleKey, boolean>; catalogue: Array<{ key: ModuleKey; label: string; description: string; core?: boolean }> };

/** Menu entries that belong to an optional module (anything else is core). */
export const PAGE_MODULES: Record<string, ModuleKey[]> = {
  '/dashboard/deliveries': ['DELIVERY'],
  '/dashboard/surveys': ['SURVEYS_ASSETS'],
  '/dashboard/assets': ['SURVEYS_ASSETS'],
  '/dashboard/shelf-insights': ['MERCHANDISING'],
  '/dashboard/merchandising': ['MERCHANDISING'],
  '/dashboard/settings/ai-config': ['MERCHANDISING'],
  '/dashboard/portal-accounts': ['B2B_PORTAL'],
  '/dashboard/orders/ai-import': ['AI_ASSIST'],
};

let cached: ModuleInfo | null = null;
let pending: Promise<ModuleInfo | null> | null = null;
export function loadModules(force = false): Promise<ModuleInfo | null> {
  if (cached && !force) return Promise.resolve(cached);
  if (!pending || force) {
    pending = apiClient.request('/api/modules').then((m: ModuleInfo) => { cached = m; return m; }).catch(() => null).finally(() => { pending = null; });
  }
  return pending;
}

export function useModules() {
  const [info, setInfo] = useState<ModuleInfo | null>(cached);
  useEffect(() => { let live = true; loadModules().then((m) => { if (live) setInfo(m); }); return () => { live = false; }; }, []);
  return info;
}

/** true when the page is core, or at least one of its modules is on (unknown while loading = shown). */
export function pageAllowed(href: string, info: ModuleInfo | null) {
  if (!info) return true;
  const key = Object.keys(PAGE_MODULES).sort((a, b) => b.length - a.length).find((p) => href === p || href.startsWith(`${p}/`));
  if (!key) return true;
  return PAGE_MODULES[key].some((m) => info.modules[m]);
}
