/**
 * Licensed modules on the phone (2026-12-24): which optional modules this installation's licence includes. Fetched from
 * GET /modules when online and cached, so menus stay right offline. Unknown (never online) = shown; the server still refuses
 * work for a module that is off.
 */
import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './api';

export type ModuleKey = 'VAN_SALES' | 'PRESALES' | 'DELIVERY' | 'MERCHANDISING' | 'SURVEYS_ASSETS' | 'B2B_PORTAL' | 'AI_ASSIST';
export type ModuleMap = Partial<Record<ModuleKey, boolean>>;
const KEY = 'vansales.modules:v1';
let memory: ModuleMap | null = null;

export async function cachedModules(): Promise<ModuleMap | null> {
  if (memory) return memory;
  try { const raw = await AsyncStorage.getItem(KEY); memory = raw ? JSON.parse(raw) : null; } catch { memory = null; }
  return memory;
}

export async function refreshModules(): Promise<ModuleMap | null> {
  try {
    const r: any = await apiClient.request('/modules');
    if (r && r.modules && typeof r.modules === 'object') {
      memory = r.modules;
      await AsyncStorage.setItem(KEY, JSON.stringify(r.modules));
    }
  } catch { /* offline: keep the cached list */ }
  return cachedModules();
}

/** true unless the module is known to be off */
export const moduleOn = (mods: ModuleMap | null, key: ModuleKey) => !mods || mods[key] !== false;

export function useLicensedModules(): ModuleMap | null {
  const [mods, setMods] = useState<ModuleMap | null>(memory);
  useEffect(() => {
    let live = true;
    cachedModules().then((m) => { if (live) setMods(m); });
    refreshModules().then((m) => { if (live) setMods(m); });
    return () => { live = false; };
  }, []);
  return mods;
}
