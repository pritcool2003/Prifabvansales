/**
 * DEV-ONLY (registered only when __DEV__): drives the REAL app code paths for the offline scenario on a device:
 * ordersAPI / collectionsAPI / returnsAPI / stockOps -> WatermelonDB -> sync queue -> syncEngine -> /api/sync/push.
 * It exists so offline behaviour can be verified on an emulator without hand-tapping every form.
 * Results are printed on screen and logged with the [HARNESS] tag.
 */
import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient, ordersAPI, collectionsAPI, returnsAPI } from '../../services/api';
import { syncEngine } from '../../services/syncEngine';
import { queueUnload, queueStockCount, resolveDepotWarehouse, loadVanLines } from '../../services/stockOps';
import { themed, tone } from '../../theme';

const CTX_KEY = 'harnessCtx:v1';

export default function DevOfflineTestScreen() {
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const log = (m: string) => {
    console.log(`[HARNESS] ${m}`);
    setLines((prev) => [...prev.slice(-40), m]);
  };
  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(true);
    try { log(`== ${name} start`); await fn(); log(`== ${name} done`); } catch (e: any) { log(`!! ${name} failed: ${e?.message || e}`); } finally { setBusy(false); }
  };

  // Online: remember the ids the offline phase needs.
  const prepare = () => run('PREPARE (online)', async () => {
    const customers = await apiClient.request('/mobile/customers');
    const customerList = Array.isArray(customers?.data) ? customers.data : customers;
    const invoices = await apiClient.request('/mobile/invoices');
    const invoiceList = Array.isArray(invoices?.data) ? invoices.data : invoices;
    const { lines: van } = await loadVanLines();
    const warehouseId = await resolveDepotWarehouse();
    const customer = customerList[0];
    const openAll = invoiceList.filter((i: any) => i.status !== 'PAID');
    const hasProduct = (inv: any, name: string) => (inv.invoiceItems || []).some((it: any) => (it.product?.name || '').startsWith(name));
    const open = [openAll.find((i: any) => hasProduct(i, 'Cola')), openAll.find((i: any) => hasProduct(i, 'Water'))].filter(Boolean);
    const prodRes = await apiClient.request('/mobile/products');
    const prodList: any[] = Array.isArray(prodRes?.data) ? prodRes.data : Array.isArray(prodRes) ? prodRes : [];
    const priceOf = (id: string) => Number(prodList.find((x: any) => x.id === id)?.price ?? 0);
    const ctx = { customerId: customer.id, invoiceA: open[0]?.id, invoiceB: open[1]?.id, products: van.map((v) => ({ id: v.productId, name: v.productName, batchKey: v.batchKey, qty: v.quantity, price: priceOf(v.productId) })), warehouseId };
    await AsyncStorage.setItem(CTX_KEY, JSON.stringify(ctx));
    log(`customer=${customer.name} invoices=${open.length} van lines=${van.length} depot=${warehouseId ? 'yes' : 'NO'}`);
    log(JSON.stringify(ctx.products));
  });

  // Offline: everything below is written to the local database and the sync queue only.
  const queueOffline = () => run('QUEUE OFFLINE OPERATIONS', async () => {
    const ctx = JSON.parse((await AsyncStorage.getItem(CTX_KEY)) || 'null');
    if (!ctx) throw new Error('Run PREPARE first (online)');
    const cola = ctx.products.find((p: any) => p.name.startsWith('Cola')) || ctx.products[0];
    const water = ctx.products.find((p: any) => p.name.startsWith('Water')) || ctx.products[1] || ctx.products[0];
    const stamp = Date.now();
    const mk = (suffix: string) => `h-${stamp}-${suffix}`;
    const o1 = await ordersAPI.create({ customer_id: ctx.customerId, status: 'CONFIRMED', clientRequestId: mk('o1'), total_amount: 96, order_items: [{ product_id: cola.id, quantity: 2, unit_price: 48 }] });
    const o2 = await ordersAPI.create({ customer_id: ctx.customerId, status: 'CONFIRMED', clientRequestId: mk('o2'), total_amount: 36, order_items: [{ product_id: water.id, quantity: 3, unit_price: 12 }] });
    const o3 = await ordersAPI.create({ customer_id: ctx.customerId, status: 'PENDING', clientRequestId: mk('o3'), total_amount: 48, order_items: [{ product_id: cola.id, quantity: 1, unit_price: 48 }] });
    const o4 = await ordersAPI.create({ customer_id: ctx.customerId, status: 'CONFIRMED', clientRequestId: mk('o4'), total_amount: 96, order_items: [{ product_id: cola.id, quantity: 2, unit_price: 48 }] });
    await collectionsAPI.create({ customer_id: ctx.customerId, invoice_id: ctx.invoiceA, method: 'CASH', amount: 100, clientRequestId: mk('c1') });
    await collectionsAPI.create({ customer_id: ctx.customerId, method: 'BANK_TRANSFER', amount: 50, ref_no: `HTRX-${stamp}`, clientRequestId: mk('c2') });
    if (ctx.invoiceB) await collectionsAPI.create({ customer_id: ctx.customerId, invoice_id: ctx.invoiceB, method: 'CASH', amount: 20, clientRequestId: mk('c3') });
    await returnsAPI.create({ customer_id: ctx.customerId, invoice_id: ctx.invoiceA, reason: 'Damaged on delivery', clientRequestId: mk('r1'), items: [{ product_id: cola.id, quantity: 1, condition: 'DAMAGED' }] });
    await queueUnload(ctx.warehouseId, [{ productId: water.id, batchKey: water.batchKey, saleableQty: 2, damagedQty: 1, expiredQty: 0 }]);
    // expected on the van after the queued sales / unload (the server recomputes this itself; we only report what we "count")
    const colaCount = Math.max(0, cola.qty - 2 - 2);
    const waterCount = Math.max(0, water.qty - 3 - 3);
    await queueStockCount(ctx.warehouseId, [
      { productId: cola.id, batchKey: cola.batchKey, closingCount: colaCount, damagedCount: 0, expiredCount: 0 },
      { productId: water.id, batchKey: water.batchKey, closingCount: waterCount, damagedCount: 0, expiredCount: 0 },
    ]);
    await AsyncStorage.setItem('harnessRun:v1', JSON.stringify({ stamp }));
    log(`queued: 4 orders, 3 collections, 1 return, 1 unload, 1 stock count (stamp ${stamp})`);
    await status();
  });

  // M4 policy test 1 (device side): selling more than the van holds is refused before anything is queued.
  const guardTest = () => run('LOCAL STOCK GUARD', async () => {
    const ctx = JSON.parse((await AsyncStorage.getItem(CTX_KEY)) || 'null');
    if (!ctx) throw new Error('Run PREPARE first (online)');
    const p = ctx.products[0];
    const before = (await syncEngine.getQueueItems()).length;
    try {
      await ordersAPI.create({ customer_id: ctx.customerId, status: 'CONFIRMED', total_amount: 10 * (p.qty + 50), order_items: [{ product_id: p.id, quantity: p.qty + 50, unit_price: 10 }] });
      log(`!! GUARD FAILED: order for ${p.qty + 50} units was queued although the van holds ${p.qty}`);
    } catch (e: any) {
      log(`GUARD OK: ${e?.code || 'error'}: ${e?.message}`);
    }
    const after = (await syncEngine.getQueueItems()).length;
    log(`queue size before=${before} after=${after} (must be equal)`);
  });

  // M4 policy test 2 (server side): a legal-looking offline sale of N units; another device sells the same stock first.
  const conflictSale = () => run('QUEUE SALE (units from ctx)', async () => {
    const ctx = JSON.parse((await AsyncStorage.getItem(CTX_KEY)) || 'null');
    if (!ctx) throw new Error('Run PREPARE first (online)');
    const p = ctx.products[0];
    const qty = Math.max(1, p.qty - 2);
    const stamp = Date.now();
    await ordersAPI.create({ customer_id: ctx.customerId, status: 'CONFIRMED', clientRequestId: `h-${stamp}-conflict`, total_amount: qty * 10, order_items: [{ product_id: p.id, quantity: qty, unit_price: p.price || 10 }] });
    log(`queued sale of ${qty} x ${p.name} (clientRequestId h-${stamp}-conflict)`);
    await status();
  });

  const status = async () => {
    const items = await syncEngine.getQueueItems();
    const by: Record<string, number> = {};
    items.forEach((i: any) => { by[`${i.tableName}:${i.status}`] = (by[`${i.tableName}:${i.status}`] || 0) + 1; });
    log(`QUEUE size=${items.length} ${JSON.stringify(by)}`);
  };

  const syncNow = () => run('SYNC NOW', async () => {
    await syncEngine.sync();
    await status();
  });

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.title}>Dev: offline scenario</Text>
      {[
        ['0 Prepare (online)', prepare, 'harness-prepare'],
        ['A Queue offline ops', queueOffline, 'harness-queue'],
        ['S Queue status', () => run('STATUS', status), 'harness-status'],
        ['G Local stock guard', guardTest, 'harness-guard'],
        ['C Queue conflict sale', conflictSale, 'harness-conflict'],
        ['B Sync now', syncNow, 'harness-sync'],
      ].map(([label, fn, id]: any) => (
        <TouchableOpacity key={id} testID={id} style={[styles.button, busy && { opacity: 0.5 }]} disabled={busy} onPress={fn}>
          <Text style={styles.buttonText}>{label}</Text>
        </TouchableOpacity>
      ))}
      <ScrollView style={styles.log}>{lines.map((l, i) => <Text key={i} style={styles.line}>{l}</Text>)}</ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.surface, padding: 12 },
  title: { fontSize: 18, fontWeight: '700', marginBottom: 8 },
  button: { backgroundColor: tone.accent, borderRadius: 8, padding: 14, marginBottom: 8, alignItems: 'center' },
  buttonText: { color: tone.onAccent, fontWeight: '700' },
  log: { flex: 1, backgroundColor: tone.ink, borderRadius: 8, padding: 8 },
  line: { color: tone.textFaint, fontSize: 11, marginBottom: 2 },
}));
