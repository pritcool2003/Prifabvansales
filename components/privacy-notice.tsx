'use client';

/**
 * Privacy notice gate for the web (UAE PDPL, 2026-12-24): shows the current notice (English / Arabic) until the signed-in person
 * accepts it. `fetcher` lets the staff dashboard and the customer portal use their own sign-in.
 */
import { useEffect, useState } from 'react';

type Notice = { version: number; en: string; ar: string };
export function PrivacyNoticeGate({ load, accept }: { load: () => Promise<{ accepted: boolean; notice: Notice }>; accept: (version: number, language: 'en' | 'ar') => Promise<unknown> }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [lang, setLang] = useState<'en' | 'ar'>('en');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { let live = true; load().then((r) => { if (live && r && !r.accepted) setNotice(r.notice); }).catch(() => undefined); return () => { live = false; }; }, [load]);
  if (!notice) return null;
  const agree = async () => {
    setBusy(true); setError(null);
    try { await accept(notice.version, lang); setNotice(null); } catch (e: any) { setError(e?.message || 'Could not record your acceptance'); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="privacy-title" data-testid="privacy-notice">
      <div className="w-full max-w-2xl rounded-lg bg-white p-6 text-slate-900 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="privacy-title" className="text-xl font-bold">{lang === 'ar' ? 'إشعار الخصوصية' : 'Privacy notice'}</h2>
          <button className="text-sm font-semibold text-blue-700" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}>{lang === 'en' ? 'العربية' : 'English'}</button>
        </div>
        <div className="max-h-[55vh] overflow-y-auto whitespace-pre-line text-sm leading-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>{lang === 'ar' ? notice.ar : notice.en}</div>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <button className="mt-4 w-full rounded-md bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-50" onClick={agree} disabled={busy}>{lang === 'ar' ? 'قرأت وأوافق' : 'I have read this and agree'}</button>
      </div>
    </div>
  );
}
