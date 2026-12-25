/**
 * Working-day GPS limit (UAE PDPL, 2026-12-24): background location is collected only between day start and day end, and the
 * salesman can see when it is on. The server also refuses location points outside an open working day.
 */
import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { deviceService } from './device';

const KEY = 'vansales.workingDay:v1';
type Listener = (active: boolean) => void;
const listeners = new Set<Listener>();
let current: boolean | null = null;

export async function isWorkingDayActive(): Promise<boolean> {
  if (current !== null) return current;
  try { current = (await AsyncStorage.getItem(KEY)) === 'active'; } catch { current = false; }
  return current;
}

/** Day start / day end: remembers the state and switches background tracking on or off. */
export async function setWorkingDay(active: boolean): Promise<void> {
  current = active;
  try { await AsyncStorage.setItem(KEY, active ? 'active' : 'closed'); } catch { /* best effort */ }
  listeners.forEach((l) => l(active));
  if (active) await deviceService.startLocationTracking().catch((e: any) => console.warn('[location] tracking not started:', e?.message || e));
  else { await deviceService.stopLocationTracking().catch(() => undefined); sendWaiting(); }
}

/** positions recorded without a connection */
const sendWaiting = () => { require('./locationUpload').sendPositions().catch(() => undefined); };

/** After sign-in: track only if the day was started and not ended. */
export async function applyTrackingPolicy(signedIn: boolean): Promise<void> {
  if (signedIn && (await isWorkingDayActive())) await deviceService.startLocationTracking().catch((e: any) => console.warn('[location] tracking not started:', e?.message || e));
  else await deviceService.stopLocationTracking().catch(() => undefined);
  if (signedIn) sendWaiting();
}

export function useWorkingDay(): boolean | null {
  const [active, setActive] = useState<boolean | null>(current);
  useEffect(() => {
    isWorkingDayActive().then(setActive);
    const l: Listener = (a) => setActive(a);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return active;
}
