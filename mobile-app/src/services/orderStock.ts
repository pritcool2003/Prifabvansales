import { useState } from 'react';
import { loadVanLines, reserveCachedVanStock, vanStockMapFromLines } from './stockOps';

/**
 * Stock checks for order entry. A salesman sells from the van, so the van stock decides; every other role sees the product stock.
 * The server checks stock again at sync and has the last word.
 */

export interface OrderCartItem {
  productId: string;
  productServerId?: string;
  categoryId?: string;
  name: string;
  sku: string;
  price: number;
  listPrice: number;
  quantity: number;
  vatRate: number;
  vatClass?: string;
}

type StockProduct = { id: string; serverId?: string; name: string; stockQuantity?: number; vanStockQuantity?: number };
type StockMap = Record<string, number> | null;
type NeededItem = { productId: string; productServerId?: string; name?: string; quantity: number };

const keyOf = (product: StockProduct): string => product.serverId || (product as any).server_id || product.id;

export function availableStock(product: StockProduct, vanStock: StockMap, isSalesman: boolean): number {
  if (!isSalesman) return Math.max(0, Number(product.vanStockQuantity ?? product.stockQuantity ?? 0));
  if (vanStock !== null) return Math.max(0, Number(vanStock[keyOf(product)] ?? 0));
  return Math.max(0, Number(product.vanStockQuantity ?? 0));
}

/** The first product that is short, counting paid units and free goods of the same product together; null when everything is available. */
export function findShortfall(
  needed: NeededItem[],
  products: StockProduct[],
  vanStock: StockMap,
  isSalesman: boolean
): { name: string; quantity: number; available: number } | null {
  const totals = new Map<string, { product: StockProduct; quantity: number }>();
  for (const item of needed) {
    const serverId = item.productServerId || item.productId;
    const product = products.find((p) => p.id === item.productId || keyOf(p) === serverId);
    if (!product) continue; // not in the catalogue on this phone: the server decides
    const key = keyOf(product);
    totals.set(key, { product, quantity: (totals.get(key)?.quantity || 0) + Number(item.quantity || 0) });
  }
  for (const { product, quantity } of totals.values()) {
    const available = availableStock(product, vanStock, isSalesman);
    if (quantity > available) return { name: product.name, quantity, available };
  }
  return null;
}

export function useOrderStock(role?: string | null) {
  const isSalesman = String(role || '').toUpperCase() === 'SALESMAN';
  const [vanStock, setVanStock] = useState<StockMap>(null);
  const place = isSalesman ? 'van stock' : 'stock';

  return {
    refresh: async () => {
      if (!isSalesman) return;
      const result = await loadVanLines().catch(() => null);
      setVanStock((prev) => (result ? vanStockMapFromLines(result.lines) : prev ?? {}));
    },
    available: (product: StockProduct) => availableStock(product, vanStock, isSalesman),
    limitMessage: (available: number) => {
      if (available > 0) return `Only ${available} unit(s) are available in ${place}.`;
      return isSalesman ? 'This product is out of stock on your van.' : 'This product is out of stock.';
    },
    /** Message for the user when the order cannot be filled, or null. */
    check: async (needed: NeededItem[], products: StockProduct[]): Promise<string | null> => {
      let short = findShortfall(needed, products, vanStock, isSalesman);
      if (short && isSalesman) {
        // Read the van stock once more before refusing: the back office may just have loaded the van.
        const fresh = await loadVanLines().catch(() => null);
        if (fresh && !fresh.fromCache) {
          const latest = vanStockMapFromLines(fresh.lines);
          setVanStock(latest);
          short = findShortfall(needed, products, latest, isSalesman);
        }
      }
      return short ? `${short.name}: requested ${short.quantity}, but only ${short.available} unit(s) available in ${place}.` : null;
    },
    /** After the order is saved: take the goods off the van stock kept on this phone, so the next order cannot sell them again. */
    reserve: async (needed: NeededItem[]) => {
      if (!isSalesman) return;
      const sold = needed.map((i) => ({ productId: i.productServerId || i.productId, quantity: Number(i.quantity || 0) }));
      await reserveCachedVanStock(sold);
      setVanStock((prev) => {
        if (!prev) return prev;
        const next = { ...prev };
        for (const s of sold) next[s.productId] = Math.max(0, (next[s.productId] || 0) - s.quantity);
        return next;
      });
    },
  };
}
