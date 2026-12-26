import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './api';
import { syncEngine } from './syncEngine';
import { createClientRequestId } from './clientRequestId';

/**
 * Van stock operations that must work without a connection: unload, stock count.
 * They are written to the sync queue with a clientRequestId. The server uses that id as the ledger reference,
 * so a retry after a timeout cannot post stock twice (see POST /api/sync/push: vanUnloads, stockCounts).
 */

export type VanLine = {
  key: string;
  productId: string;
  productName: string;
  batchKey: string;
  batchNumber?: string | null;
  expiryDate?: string | null;
  quantity: number;
};

const SNAPSHOT_KEY = 'vanStockSnapshot:v1';
/** Lines at zero (sold out today). Kept apart so the snapshot above keeps its format; only the stock count needs them. */
const ZERO_LINES_KEY = 'vanStockZeroLines:v1';
const DEPOT_KEY = 'depotWarehouseId:v1';

const toLine = (row: any): VanLine => ({
  key: `${row.productId}:${row.batchKey || 'NO_BATCH'}`,
  productId: row.productId,
  productName: row.product?.name || row.productName || row.productId,
  batchKey: row.batchKey || 'NO_BATCH',
  batchNumber: row.batchNumber,
  expiryDate: row.expiryDate,
  quantity: Number(row.quantity || 0),
});

const isAccountChanged = (error: any) => error?.code === 'ACCOUNT_CHANGED' || error?.details?.code === 'ACCOUNT_CHANGED';

/**
 * Van stock lines; falls back to the last snapshot when the device is offline.
 * M4.4.5B-S1 corrective: a synchronisation run passes `boundAccountId` (the account the run started with) so the request is account-bound
 * and `beforeWrite` (a session re-check) so a response is never stored after the account changed. An account change is NEVER answered
 * from the cached snapshot: it is rethrown. Without options the call behaves exactly as before.
 */
export async function loadVanLines(options: { boundAccountId?: string; beforeWrite?: () => void } = {}): Promise<{ lines: VanLine[]; fromCache: boolean }> {
  try {
    const response = await apiClient.request('/mobile/van-stock', { boundAccountId: options.boundAccountId });
    const rows = Array.isArray(response?.data) ? response.data : Array.isArray(response) ? response : [];
    const lines = rows.map(toLine).filter((l: VanLine) => l.quantity !== 0);
    if (options.beforeWrite) options.beforeWrite();
    await AsyncStorage.setItem(SNAPSHOT_KEY, JSON.stringify(lines));
    await AsyncStorage.setItem(ZERO_LINES_KEY, JSON.stringify(rows.map(toLine).filter((l: VanLine) => l.quantity === 0)));
    return { lines, fromCache: false };
  } catch (error) {
    if (isAccountChanged(error)) throw error;
    const cached = await AsyncStorage.getItem(SNAPSHOT_KEY);
    if (cached) return { lines: JSON.parse(cached) as VanLine[], fromCache: true };
    throw error;
  }
}

async function readZeroLines(): Promise<VanLine[]> {
  try {
    const parsed = JSON.parse((await AsyncStorage.getItem(ZERO_LINES_KEY)) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Van stock with the sold-out lines, for the stock count: the server refuses a count that leaves out a product that moved today. */
export async function loadVanLinesWithZero(): Promise<{ lines: VanLine[]; fromCache: boolean }> {
  const result = await loadVanLines();
  const known = new Set(result.lines.map((l) => l.key));
  return { ...result, lines: [...result.lines, ...(await readZeroLines()).filter((l) => !known.has(l.key))] };
}

/** Sums saleable van stock quantities by server productId from VanLine rows. */
export function vanStockMapFromLines(lines: VanLine[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const line of lines) {
    if (!line.productId || line.quantity <= 0) continue;
    totals[line.productId] = (totals[line.productId] || 0) + Number(line.quantity || 0);
  }
  return totals;
}

/** Decrements cached van stock snapshot after an offline order is queued so consecutive orders cannot double-sell. */
export async function reserveCachedVanStock(items: Array<{ productId: string; quantity: number }>): Promise<void> {
  if (!items.length) return;
  try {
    const raw = await AsyncStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return;
    const lines = JSON.parse(raw) as VanLine[];
    if (!Array.isArray(lines) || !lines.length) return;
    for (const item of items) {
      let remaining = Number(item.quantity || 0);
      if (remaining <= 0) continue;
      for (const line of lines) {
        if (remaining <= 0) break;
        if (line.productId !== item.productId || line.quantity <= 0) continue;
        const deduct = Math.min(line.quantity, remaining);
        line.quantity -= deduct;
        remaining -= deduct;
      }
    }
    const soldOut = lines.filter((l) => l.quantity === 0);
    if (soldOut.length) { // still has to be counted at the end of the day, also without a connection
      const kept = (await readZeroLines()).filter((z) => !soldOut.some((l) => l.key === z.key));
      await AsyncStorage.setItem(ZERO_LINES_KEY, JSON.stringify([...kept, ...soldOut]));
    }
    await AsyncStorage.setItem(SNAPSHOT_KEY, JSON.stringify(lines.filter((l) => l.quantity !== 0)));
  } catch {
    // Non-fatal: server remains authoritative at sync time
  }
}

/** The depot that receives returned / damaged stock. Cached so unload works offline once it has been resolved. */
export async function resolveDepotWarehouse(): Promise<string | null> {
  try {
    const res = await apiClient.request('/mobile/depot');
    if (res?.warehouseId) {
      await AsyncStorage.setItem(DEPOT_KEY, res.warehouseId);
      return res.warehouseId;
    }
  } catch {
    // offline: use the cached depot
  }
  return AsyncStorage.getItem(DEPOT_KEY);
}

export type UnloadEntry = { productId: string; batchKey: string; saleableQty: number; damagedQty: number; expiredQty: number };
export type CountEntry = { productId: string; batchKey: string; closingCount: number; damagedCount: number; expiredCount: number };

export function validateUnload(lines: VanLine[], entries: Record<string, { saleable: string; damaged: string; expired: string }>): { items: UnloadEntry[]; error?: string } {
  const items: UnloadEntry[] = [];
  for (const line of lines) {
    const e = entries[line.key];
    if (!e) continue;
    const saleableQty = Number(e.saleable) || 0;
    const damagedQty = Number(e.damaged) || 0;
    const expiredQty = Number(e.expired) || 0;
    if ([saleableQty, damagedQty, expiredQty].some((n) => !Number.isInteger(n) || n < 0)) return { items, error: `${line.productName}: quantities must be whole numbers` };
    const total = saleableQty + damagedQty + expiredQty;
    if (total === 0) continue;
    if (total > line.quantity) return { items, error: `${line.productName}: only ${line.quantity} on the van` };
    if (saleableQty > 0 && line.expiryDate && new Date(line.expiryDate) < new Date()) return { items, error: `${line.productName}: expired stock must be unloaded as expired` };
    items.push({ productId: line.productId, batchKey: line.batchKey, saleableQty, damagedQty, expiredQty });
  }
  if (!items.length) return { items, error: 'Enter at least one quantity' };
  return { items };
}

export function validateCount(lines: VanLine[], entries: Record<string, { good: string; damaged: string; expired: string }>): { items: CountEntry[]; error?: string } {
  const items: CountEntry[] = [];
  for (const line of lines) {
    const e = entries[line.key];
    if (!e || e.good === '' || e.good === undefined) return { items, error: `Count missing for ${line.productName}${line.batchKey !== 'NO_BATCH' ? ` (${line.batchNumber || line.batchKey})` : ''}. Enter 0 if none found.` };
    const closingCount = Number(e.good);
    const damagedCount = Number(e.damaged) || 0;
    const expiredCount = Number(e.expired) || 0;
    if ([closingCount, damagedCount, expiredCount].some((n) => !Number.isInteger(n) || n < 0)) return { items, error: `${line.productName}: counts must be whole numbers` };
    items.push({ productId: line.productId, batchKey: line.batchKey, closingCount, damagedCount, expiredCount });
  }
  return { items };
}

async function queue(table: string, payload: any) {
  const clientRequestId = createClientRequestId(table);
  await syncEngine.queueSync(table, clientRequestId, 'create', payload, clientRequestId);
  // best effort now; if offline the queue retries with back-off and the same id
  syncEngine.sync().catch((error) => console.warn('[stockOps] sync deferred:', error?.message || error));
  return clientRequestId;
}

export const queueUnload = async (warehouseId: string, items: UnloadEntry[]) => queue('van_unloads', { warehouseId, items });
export const queueStockCount = async (warehouseId: string | null, items: CountEntry[]) =>
  queue('van_stock_counts', { warehouseId: warehouseId || undefined, businessDate: new Date().toISOString(), items });
