/**
 * Suggested order (competitor coverage, 2026-12-24: SalesWorx "Order Recommendation", WINIT "recommended sales orders").
 * Shows the products this customer usually buys (server-computed from the last orders, cached in the field kit so it works
 * offline) and adds them to the cart in one tap. Prices, promotions, stock checks and credit checks stay exactly as for
 * manually added lines: the suggestion only fills quantities.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { cachedFieldKit } from '../../services/fieldKit';
import { themed, tone } from '../../theme';

export interface SuggestedLine { productId: string; name: string; quantity: number; frequency: number }

export function RecommendedOrderBar({ customerServerId, onApply }: { customerServerId?: string | null; onApply: (lines: SuggestedLine[]) => void }) {
  const [lines, setLines] = useState<SuggestedLine[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    cachedFieldKit().then((kit: any) => { if (alive) setLines((customerServerId && kit?.recommendations?.[customerServerId]) || []); }).catch(() => undefined);
    return () => { alive = false; };
  }, [customerServerId]);
  if (!lines.length) return null;
  return (
    <View style={styles.box} testID="recommended-order">
      <TouchableOpacity style={styles.head} onPress={() => setOpen((o) => !o)}>
        <Ionicons name="sparkles-outline" size={18} color={tone.special} />
        <Text style={styles.title}>Suggested order · {lines.length} usual item{lines.length === 1 ? '' : 's'}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={tone.special} />
      </TouchableOpacity>
      {open && (
        <>
          {lines.slice(0, 15).map((l) => (
            <View key={l.productId} style={styles.line}>
              <Text style={styles.name} numberOfLines={1}>{l.name}</Text>
              <Text style={styles.meta}>{l.quantity} · in {Math.round(l.frequency * 100)}% of orders</Text>
            </View>
          ))}
          <TouchableOpacity style={styles.apply} onPress={() => { onApply(lines); setOpen(false); }}>
            <Text style={styles.applyText}>Add suggested quantities</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

/** Merges suggested lines into the cart: existing lines are raised to the suggested quantity, capped by van stock. */
export function mergeSuggestedLines(cart: any[], lines: SuggestedLine[], h: {
  products: any[]; productKey: (p: any) => string; getUnitPrice: (p: any) => number; getVatRate: (vatClass: string, rate?: any) => number; getAvailableStock: (p: any) => number;
}): { cart: any[]; skipped: string[] } {
  const next = [...cart];
  const skipped: string[] = [];
  for (const line of lines) {
    const product = h.products.find((p) => h.productKey(p) === line.productId);
    if (!product) { skipped.push(line.name); continue; }
    const available = h.getAvailableStock(product);
    const qty = available > 0 ? Math.min(line.quantity, available) : 0;
    if (qty <= 0) { skipped.push(line.name); continue; }
    const idx = next.findIndex((i) => i.productId === product.id);
    if (idx >= 0) { next[idx] = { ...next[idx], quantity: Math.max(next[idx].quantity, qty) }; continue; }
    const vatClass = product.vatClass || product.vat_class || 'STANDARD5';
    next.push({
      productId: product.id, productServerId: h.productKey(product), name: product.name, sku: product.sku,
      price: h.getUnitPrice(product), listPrice: Number(product.salePrice ?? product.price ?? 0), quantity: qty,
      vatClass, vatRate: h.getVatRate(vatClass, product.vatRate) * 100,
    });
  }
  return { cart: next, skipped };
}

const styles = themed(() => StyleSheet.create({
  box: { marginHorizontal: 12, marginTop: 8, borderRadius: 10, borderWidth: 1, borderColor: tone.specialBorder, backgroundColor: tone.specialSoft, padding: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontWeight: '700', color: tone.special },
  line: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tone.specialBorder },
  name: { flex: 1, color: tone.text, marginRight: 8 },
  meta: { color: tone.textMuted, fontSize: 12 },
  apply: { marginTop: 8, backgroundColor: tone.special, borderRadius: 8, paddingVertical: 10, alignItems: 'center' },
  applyText: { color: tone.onAccent, fontWeight: '800' },
}));
