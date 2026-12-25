'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DirectionProvider } from '@radix-ui/react-direction';
import { arabicDates, setDictionary } from '@/lib/i18n/translate';

export type Language = 'en' | 'ar';
interface LanguageContextType { language: Language; setLanguage: (lang: Language) => void; dir: 'ltr' | 'rtl' }

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
    const [language, setLanguageState] = useState<Language>('en');

    const apply = useCallback(async (lang: Language) => {
        const root = document.documentElement;
        try {
            if (lang === 'ar') { setDictionary((await import('@/lib/i18n/ar.json')).default); arabicDates(); } else setDictionary(null);
            root.lang = lang;
            root.dir = lang === 'ar' ? 'rtl' : 'ltr';
            setLanguageState(lang);
        } catch {
            // the Arabic texts could not be loaded (connection): stay in English rather than half and half
            root.lang = 'en'; root.dir = 'ltr';
        } finally { requestAnimationFrame(() => root.removeAttribute('data-lang-wait')); }
    }, []);

    useEffect(() => {
        let saved: string | null = null;
        try { saved = localStorage.getItem('language'); } catch { /* storage blocked */ }
        if (saved === 'ar') apply('ar');
    }, [apply]);

    const setLanguage = useCallback((lang: Language) => {
        try { localStorage.setItem('language', lang); } catch { /* storage blocked */ }
        apply(lang);
    }, [apply]);

    const value = useMemo(() => ({ language, setLanguage, dir: language === 'ar' ? 'rtl' as const : 'ltr' as const }), [language, setLanguage]);

    // A new key draws every page again in the chosen language.
    return <LanguageContext.Provider value={value}><DirectionProvider dir={value.dir} key={language}>{children}</DirectionProvider></LanguageContext.Provider>;
}

export function useLanguage() {
    const context = useContext(LanguageContext);
    if (!context) throw new Error('useLanguage must be used within LanguageProvider');
    return context;
}
