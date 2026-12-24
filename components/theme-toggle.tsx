'use client';

/**
 * Light / dark theme switch (2026-12-25). The choice is kept per browser (localStorage "vs-theme") and applied as
 * <html data-theme="light|dark">; app/layout.tsx applies it before the first paint so pages do not flash.
 */
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export type VsTheme = 'light' | 'dark';
const KEY = 'vs-theme';
const EVENT = 'vs-theme-change';

export function readTheme(): VsTheme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export function applyTheme(theme: VsTheme) {
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem(KEY, theme); } catch { /* private mode: still applies for this page */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: theme }));
}

export function useTheme(): [VsTheme, (t: VsTheme) => void] {
  const [theme, setTheme] = useState<VsTheme>('dark');
  useEffect(() => {
    setTheme(readTheme());
    const on = () => setTheme(readTheme());
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return [theme, applyTheme];
}

export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  const next = theme === 'light' ? 'dark' : 'light';
  return (
    <button
      type="button"
      className={className}
      onClick={() => setTheme(next)}
      aria-label={next === 'light' ? 'Switch to light theme' : 'Switch to dark theme'}
      title={next === 'light' ? 'Light theme' : 'Dark theme'}
    >
      {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
    </button>
  );
}

/** Inline script for <head>: applies the saved theme before React loads. */
export const THEME_BOOT_SCRIPT = `(function(){try{var t=localStorage.getItem('${KEY}');if(t!=='light'&&t!=='dark')t='dark';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;
