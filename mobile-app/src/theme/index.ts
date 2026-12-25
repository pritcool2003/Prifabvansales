/**
 * Phone theme (2026-12-25): the colours of the office app, with darker text and clearer borders because the phone is read outdoors.
 * Light is the default. The choice (light, dark, same as the phone) is stored on the device.
 *  - `tone.x` is a colour of the theme in use. Read it while drawing, never in a constant at the top of a file.
 *  - `themed(() => StyleSheet.create({...}))` builds a style sheet once per theme and hands out the current one.
 *  - A solid fill (accent, success, warning, danger, special, neutral) takes `onAccent` for the text on it: white in light, near-black in dark.
 * Printed documents, QR codes and signatures stay black on white (`paper`, `ink`).
 */
import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const light = {
  bg: '#EEF0EB', surface: '#FAFAF7', raised: '#E4E9E2', border: '#C9D0C4', borderStrong: '#A9B3A4',
  text: '#161C1F', textSoft: '#333D41', textMuted: '#4A5459', textFaint: '#626C71',
  accent: '#0E7269', onAccent: '#FFFFFF', accentSoft: '#DCEBE7', accentBorder: '#9CC9C2',
  success: '#0C6B45', successSoft: '#DDEFE4', successBorder: '#9FD0B5',
  warning: '#8F5206', warningSoft: '#F7E9CC', warningBorder: '#E0BF7C',
  danger: '#B42318', dangerSoft: '#F8E0DC', dangerBorder: '#E9B0A8',
  special: '#5B4BA8', specialSoft: '#E9E6F5', specialBorder: '#C4BCE6',
  rose: '#A63A6B', orange: '#A84A12', neutral: '#5B656A',
  panel: '#0E7269', panelEnd: '#A3261B', onPanel: '#FFFFFF', // large coloured blocks: calmer than the bright accent in dark
  header: '#173E3B', onHeader: '#F3F7F5', headerMuted: '#B9CFCB', headerRaised: '#22504C', headerMark: '#F2B544',
  overlay: 'rgba(10,20,19,0.5)', paper: '#FFFFFF', ink: '#111827',
};
export type Palette = typeof light;
const dark: Palette = {
  bg: '#101214', surface: '#171A1E', raised: '#22272E', border: '#30363D', borderStrong: '#454D57',
  text: '#E9EDF1', textSoft: '#CDD4DB', textMuted: '#A9B1BB', textFaint: '#8B949E',
  accent: '#14B8A6', onAccent: '#0B1211', accentSoft: '#12302E', accentBorder: '#1F5C55',
  success: '#34D399', successSoft: '#123024', successBorder: '#1F5A42',
  warning: '#F5B04C', warningSoft: '#33270F', warningBorder: '#6B5019',
  danger: '#F98A82', dangerSoft: '#3A1B1A', dangerBorder: '#7A3430',
  special: '#B3A5F0', specialSoft: '#2A2542', specialBorder: '#4B4180',
  rose: '#F08FB8', orange: '#FB9A5B', neutral: '#9BA3AE',
  panel: '#0F5E56', panelEnd: '#7F2A24', onPanel: '#FFFFFF',
  header: '#14171B', onHeader: '#E9EDF1', headerMuted: '#9BA3AE', headerRaised: '#22272E', headerMark: '#14B8A6',
  overlay: 'rgba(0,0,0,0.65)', paper: '#FFFFFF', ink: '#111827',
};
export const palettes = { light, dark };

export type ThemeChoice = 'light' | 'dark' | 'system';
export type ThemeMode = 'light' | 'dark';
const STORAGE_KEY = 'vansales.ui.theme';
let choice: ThemeChoice = 'light';
let mode: ThemeMode = 'light';
const listeners = new Set<() => void>();

export const tone = {} as Palette;
for (const name of Object.keys(light) as (keyof Palette)[]) Object.defineProperty(tone, name, { enumerable: true, get: () => palettes[mode][name] });

export function themed<T extends object>(build: () => T): T {
  const made: Partial<Record<ThemeMode, T>> = {};
  return new Proxy({} as T, { get: (_, key) => ((made[mode] ??= build()) as any)[key] });
}

function apply(next: ThemeChoice) {
  choice = next;
  // system parts (keyboard, pop-ups, date picker) follow the app; null hands them back to the phone's own setting
  try { Appearance.setColorScheme(next === 'system' ? null : next); } catch { /* browser preview */ }
  mode = next === 'system' ? (Appearance.getColorScheme() === 'dark' ? 'dark' : 'light') : next;
  listeners.forEach((l) => l());
}
Appearance.addChangeListener(() => { if (choice === 'system') apply('system'); });
apply('light');
AsyncStorage.getItem(STORAGE_KEY).then((saved) => { if (saved === 'dark' || saved === 'system') apply(saved); }).catch(() => undefined);

export function setThemeChoice(next: ThemeChoice) {
  apply(next);
  AsyncStorage.setItem(STORAGE_KEY, next).catch(() => undefined);
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** Redraws the component when the theme changes. */
export const useThemeMode = (): ThemeMode => useSyncExternalStore(subscribe, () => mode, () => mode);
export const useThemeChoice = (): ThemeChoice => useSyncExternalStore(subscribe, () => choice, () => choice);
