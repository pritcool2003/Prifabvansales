/**
 * Sends the working-day positions to the office (2026-12-26). The phone recorded them but never sent them, so Live Tracking stayed empty.
 * Points wait on the phone without a connection. The server stores a point only inside the salesman's open working day.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './api';

const KEY = 'vansales.locationPoints:v1';
const KEEP = 500; // about one working day at one point a minute
const PER_RUN = 20; // the server takes 30 a minute
type Point = { latitude: number; longitude: number; accuracy?: number | null; speed?: number | null; heading?: number | null; timestamp: string; account: string | null };

let chain: Promise<unknown> = Promise.resolve();
const inTurn = <T>(work: () => Promise<T>): Promise<T> => { const next = chain.then(work, work); chain = next.catch(() => undefined); return next; };
const read = async (): Promise<Point[]> => { try { return JSON.parse((await AsyncStorage.getItem(KEY)) || '[]'); } catch { return []; } };
const write = (points: Point[]) => AsyncStorage.setItem(KEY, JSON.stringify(points.slice(-KEEP)));

export function recordPositions(locations: any[]): Promise<void> {
  return inTurn(async () => {
    const account = apiClient.getSessionAccountId();
    const points = locations.filter((l) => l?.coords).map((l): Point => ({
      latitude: l.coords.latitude, longitude: l.coords.longitude, accuracy: l.coords.accuracy ?? null, heading: l.coords.heading >= 0 ? l.coords.heading : null,
      speed: l.coords.speed >= 0 ? Math.round(l.coords.speed * 36) / 10 : null, // the phone measures metres per second
      timestamp: new Date(l.timestamp || Date.now()).toISOString(), account,
    }));
    if (points.length) await write([...(await read()), ...points]);
  }).then(() => sendPositions());
}

export function sendPositions(): Promise<void> {
  return inTurn(async () => {
    const account = apiClient.getSessionAccountId();
    if (!account) return; // signed out: keep the points until the same person is back
    let waiting = (await read()).filter((p) => !p.account || p.account === account);
    for (let sent = 0; waiting.length && sent < PER_RUN; sent += 1) {
      const { account: _owner, ...point } = waiting[0];
      try {
        await apiClient.request('/tracking/location', { method: 'POST', body: JSON.stringify({ ...point, isOffline: Date.now() - Date.parse(point.timestamp) > 120000 }), retries: 0, boundAccountId: account });
      } catch (error: any) {
        const status = Number(error?.status || error?.statusCode || 0);
        if (!(status === 400 || status === 422)) break; // no connection, busy or signed out: try again later
      }
      waiting = waiting.slice(1);
      await write(waiting);
    }
  });
}
