import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, ActivityIndicator, Alert, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import {
  VanLine, loadVanLines, loadVanLinesWithZero, resolveDepotWarehouse, validateUnload, validateCount, queueUnload, queueStockCount,
} from '../../services/stockOps';
import { themed, tone } from '../../theme';

type Counts = { saleable?: string; damaged?: string; expired?: string; good?: string };

function useVanLines(includeZero = false) {
  const [lines, setLines] = useState<VanLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const result = includeZero ? await loadVanLinesWithZero() : await loadVanLines();
      setLines(result.lines);
      setFromCache(result.fromCache);
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Could not load van stock. Connect once to download it.');
    } finally {
      setLoading(false);
    }
  }, [includeZero]);
  useEffect(() => { reload(); }, [reload]);
  return { lines, loading, fromCache, error, reload };
}

const Field = ({ label, value, onChange, testID }: { label: string; value?: string; onChange: (v: string) => void; testID?: string }) => (
  <View style={styles.field}>
    <Text style={styles.fieldLabel}>{label}</Text>
    <TextInput testID={testID} style={styles.input} keyboardType="number-pad" value={value ?? ''} onChangeText={(t) => onChange(t.replace(/[^0-9]/g, ''))} placeholder="0" />
  </View>
);

const lineTitle = (l: VanLine) => `${l.productName}${l.batchKey !== 'NO_BATCH' ? `  [${l.batchNumber || l.batchKey}]` : ''}`;

function Header({ title }: { title: string }) {
  const navigation = useNavigation();
  return (
    <View style={styles.header}>
      <TouchableOpacity onPress={() => navigation.goBack()}><Ionicons name="chevron-back" size={28} color={tone.onHeader} /></TouchableOpacity>
      <Text style={styles.headerTitle}>{title}</Text>
      <View style={{ width: 28 }} />
    </View>
  );
}

export function VanUnloadScreen() {
  const navigation = useNavigation();
  const { lines, loading, fromCache, error } = useVanLines();
  const [entries, setEntries] = useState<Record<string, Counts>>({});
  const [busy, setBusy] = useState(false);
  const set = (key: string, field: keyof Counts, v: string) => setEntries((p) => ({ ...p, [key]: { ...(p[key] || {}), [field]: v } }));

  const submit = async () => {
    const { items, error: problem } = validateUnload(lines, entries as any);
    if (problem) return Alert.alert('Check the quantities', problem);
    const warehouseId = await resolveDepotWarehouse();
    if (!warehouseId) return Alert.alert('Depot unknown', 'Connect to the network once so the app can learn which warehouse receives returned stock.');
    setBusy(true);
    try {
      await queueUnload(warehouseId, items);
      Alert.alert('Unload saved', 'It will be sent to the depot as soon as there is a connection. You can keep working offline.', [{ text: 'OK', onPress: () => navigation.goBack() }]);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Could not save the unload');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <Header title="Unload Van" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.hint}>Return unsold stock to the depot. Damaged and expired units are recorded separately and never go back on sale.</Text>
        {fromCache && <Text style={styles.warn}>Offline: showing the van stock saved on this device.</Text>}
        {loading && <ActivityIndicator color={tone.accent} />}
        {error && <Text style={styles.error}>{error}</Text>}
        {lines.map((l) => (
          <View key={l.key} style={styles.card}>
            <Text style={styles.cardTitle}>{lineTitle(l)}</Text>
            <Text style={styles.sub}>On van: {l.quantity}{l.expiryDate ? `  |  Expiry ${new Date(l.expiryDate).toLocaleDateString()}` : ''}</Text>
            <View style={styles.row}>
              <Field testID={`unload-saleable-${l.key}`} label="Saleable" value={entries[l.key]?.saleable} onChange={(v) => set(l.key, 'saleable', v)} />
              <Field label="Damaged" value={entries[l.key]?.damaged} onChange={(v) => set(l.key, 'damaged', v)} />
              <Field label="Expired" value={entries[l.key]?.expired} onChange={(v) => set(l.key, 'expired', v)} />
            </View>
          </View>
        ))}
        {!loading && !error && lines.length === 0 && <Text style={styles.hint}>No stock on the van.</Text>}
        <TouchableOpacity testID="unload-submit" style={[styles.button, busy && { opacity: 0.6 }]} disabled={busy || lines.length === 0} onPress={submit}>
          <Text style={styles.buttonText}>Save unload</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

export function StockCountScreen() {
  const navigation = useNavigation();
  const { lines, loading, fromCache, error } = useVanLines(true);
  const [entries, setEntries] = useState<Record<string, Counts>>({});
  const [busy, setBusy] = useState(false);
  const set = (key: string, field: keyof Counts, v: string) => setEntries((p) => ({ ...p, [key]: { ...(p[key] || {}), [field]: v } }));

  const submit = async () => {
    const { items, error: problem } = validateCount(lines, entries as any);
    if (problem) return Alert.alert('Count every line', problem);
    setBusy(true);
    try {
      const warehouseId = await resolveDepotWarehouse();
      if (items.some((i) => i.damagedCount + i.expiredCount > 0) && !warehouseId) {
        return Alert.alert('Depot unknown', 'Connect once so damaged / expired units can be assigned to a warehouse.');
      }
      await queueStockCount(warehouseId, items);
      Alert.alert('Count saved', 'The supervisor will compare it with the system and approve any adjustment.', [{ text: 'OK', onPress: () => navigation.goBack() }]);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Could not save the count');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <Header title="Stock Count" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.hint}>Count what is physically on the van. Enter 0 for lines you cannot find. The expected figure is calculated by the server, not shown or editable here.</Text>
        {fromCache && <Text style={styles.warn}>Offline: counting against the van stock saved on this device.</Text>}
        {loading && <ActivityIndicator color={tone.accent} />}
        {error && <Text style={styles.error}>{error}</Text>}
        {lines.map((l) => (
          <View key={l.key} style={styles.card}>
            <Text style={styles.cardTitle}>{lineTitle(l)}</Text>
            <View style={styles.row}>
              <Field testID={`count-good-${l.key}`} label="Good" value={entries[l.key]?.good} onChange={(v) => set(l.key, 'good', v)} />
              <Field label="Damaged" value={entries[l.key]?.damaged} onChange={(v) => set(l.key, 'damaged', v)} />
              <Field label="Expired" value={entries[l.key]?.expired} onChange={(v) => set(l.key, 'expired', v)} />
            </View>
          </View>
        ))}
        <TouchableOpacity testID="count-submit" style={[styles.button, busy && { opacity: 0.6 }]} disabled={busy || lines.length === 0} onPress={submit}>
          <Text style={styles.buttonText}>Save count</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

/** Structured count used by End Day (replaces the free-text productId box). */
export function useEndDayCounts() {
  // Include 0-quantity rows so products sold out during the day can still be counted (prevents COUNT_INCOMPLETE).
  const { lines, loading, fromCache, error } = useVanLines(true);
  const [entries, setEntries] = useState<Record<string, Counts>>({});
  const set = (key: string, field: keyof Counts, v: string) => setEntries((p) => ({ ...p, [key]: { ...(p[key] || {}), [field]: v } }));
  const build = () => validateCount(lines, entries as any);
  return { lines, loading, fromCache, error, entries, set, build };
}

export function CountList({ lines, entries, set }: { lines: VanLine[]; entries: Record<string, Counts>; set: (k: string, f: keyof Counts, v: string) => void }) {
  return (
    <View>
      {lines.map((l) => (
        <View key={l.key} style={styles.card}>
          <Text style={styles.cardTitle}>{lineTitle(l)}</Text>
          <View style={styles.row}>
            <Field label="Good" value={entries[l.key]?.good} onChange={(v) => set(l.key, 'good', v)} />
            <Field label="Damaged" value={entries[l.key]?.damaged} onChange={(v) => set(l.key, 'damaged', v)} />
            <Field label="Expired" value={entries[l.key]?.expired} onChange={(v) => set(l.key, 'expired', v)} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: tone.header, borderBottomWidth: 1, borderBottomColor: tone.header },
  headerTitle: { fontSize: 18, fontWeight: '700', color: tone.onHeader },
  content: { padding: 16, gap: 12 },
  hint: { color: tone.textMuted, fontSize: 13 },
  warn: { color: tone.warning, fontSize: 13, fontWeight: '600' },
  error: { color: tone.danger, fontSize: 13 },
  card: { backgroundColor: tone.surface, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: tone.border, marginBottom: 8 },
  cardTitle: { fontWeight: '700', color: tone.text },
  sub: { color: tone.textMuted, fontSize: 12, marginTop: 2 },
  row: { flexDirection: 'row', gap: 8, marginTop: 8 },
  field: { flex: 1 },
  fieldLabel: { fontSize: 11, color: tone.textMuted, marginBottom: 2 },
  input: { borderWidth: 1, borderColor: tone.borderStrong, borderRadius: 8, padding: 8, backgroundColor: tone.surface, textAlign: 'center' },
  button: { backgroundColor: tone.accent, borderRadius: 10, padding: 14, alignItems: 'center', marginTop: 8 },
  buttonText: { color: tone.onAccent, fontWeight: '700' },
}));
