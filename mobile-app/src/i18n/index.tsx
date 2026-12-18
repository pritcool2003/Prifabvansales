/**
 * Mobile UI language (takeover 2026-12-18): English and Arabic with right-to-left layout.
 *  - `t(key, params)` looks up the active language, falls back to English, then to the key itself (never crashes on a missing key).
 *  - The choice is stored on the device (AsyncStorage) and restored at start.
 *  - React Native applies the layout direction (I18nManager) at the next app start, so switching between LTR and RTL asks for a restart.
 * Printed documents keep their own bilingual templates (services/printing), independent of the UI language.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { I18nManager } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { en } from './en';
import { ar } from './ar';

export type Language = 'en' | 'ar';
const STORAGE_KEY = 'vansales.ui.language';
const dictionaries: Record<Language, Record<string, string>> = { en, ar };
let current: Language = 'en';

export function t(key: string, params?: Record<string, string | number>): string {
  const raw = dictionaries[current][key] ?? en[key] ?? key;
  return params ? raw.replace(/\{(\w+)\}/g, (_, k) => (params[k] === undefined ? `{${k}}` : String(params[k]))) : raw;
}
export const currentLanguage = () => current;
export const isRTLLanguage = (lang: Language) => lang === 'ar';

/** Returns true when the layout direction changes and an app restart is needed to apply it. */
function applyDirection(lang: Language): boolean {
  const wantRTL = isRTLLanguage(lang);
  try {
    I18nManager.allowRTL(wantRTL);
    if (I18nManager.isRTL !== wantRTL) { I18nManager.forceRTL(wantRTL); return true; }
  } catch { /* web preview: direction handled by the browser */ }
  return false;
}

interface LanguageState { language: Language; isRTL: boolean; t: typeof t; setLanguage: (lang: Language) => Promise<{ restartRequired: boolean }>; }
const LanguageContext = createContext<LanguageState>({ language: 'en', isRTL: false, t, setLanguage: async () => ({ restartRequired: false }) });

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLang] = useState<Language>(current);
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((stored) => {
      if (stored === 'ar' || stored === 'en') { current = stored; setLang(stored); applyDirection(stored); }
    }).catch(() => undefined);
  }, []);
  const setLanguage = useCallback(async (lang: Language) => {
    current = lang; setLang(lang);
    await AsyncStorage.setItem(STORAGE_KEY, lang).catch(() => undefined);
    return { restartRequired: applyDirection(lang) };
  }, []);
  // `language` in the dependency list makes every consumer re-render (and re-read t) when it changes.
  const value = useMemo(() => ({ language, isRTL: isRTLLanguage(language), t: (k: string, p?: Record<string, string | number>) => t(k, p), setLanguage }), [language, setLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export const useLanguage = () => useContext(LanguageContext);
export const dictionaryKeys = () => ({ en: Object.keys(en), ar: Object.keys(ar) });
