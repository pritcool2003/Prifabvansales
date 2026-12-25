/**
 * Merchandising (2026-12-25): the visits already made. A new shelf audit is started from the customer (Field work), which works
 * offline. The earlier "new report" form here sent to a route that no longer accepts it, so it could never be saved.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { apiClient } from '../../services/api';
import { ErrorState } from '../../components/feedback/ErrorState';
import { themed, tone } from '../../theme';

export function MerchandisingScreen() {
  const navigation = useNavigation<any>();
  const [visits, setVisits] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try { const r: any = await apiClient.request('/mobile/merchandising'); setVisits(Array.isArray(r) ? r : r?.data || []); setError(null); }
    catch (e: any) { setError(e?.message || 'Could not load the visits.'); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (error && !visits.length) return <ErrorState message={error} onRetry={load} />;
  return (
    <FlatList style={styles.container} contentContainerStyle={{ padding: 16 }} data={visits} keyExtractor={(v) => v.id} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      ListHeaderComponent={
        <TouchableOpacity style={styles.start} onPress={() => navigation.navigate('Main', { screen: 'Customers' })} accessibilityRole="button">
          <Ionicons name="add-circle-outline" size={22} color={tone.onPanel} /><View style={{ flex: 1 }}><Text style={styles.startTitle}>New shelf audit</Text><Text style={styles.startSub}>Choose the customer, then Field work</Text></View>
        </TouchableOpacity>}
      ListEmptyComponent={loading ? null : <Text style={styles.empty}>No merchandising visits yet.</Text>}
      renderItem={({ item: v }) => (
        <View style={styles.card}>
          <Text style={styles.name}>{v.customer?.name || 'Customer'}</Text>
          <Text style={styles.line}>{new Date(v.visitDate).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</Text>
          {v.notes ? <Text style={styles.line}>{v.notes}</Text> : null}
        </View>
      )} />
  );
}
const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  start: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: tone.panel, borderRadius: 8, padding: 14, marginBottom: 14 },
  startTitle: { color: tone.onPanel, fontSize: 16, fontWeight: '700' },
  startSub: { color: tone.onPanel, fontSize: 13, marginTop: 1 },
  card: { backgroundColor: tone.surface, borderRadius: 8, borderWidth: 1, borderColor: tone.border, padding: 14, marginBottom: 10 },
  name: { fontSize: 16, fontWeight: '600', color: tone.text },
  line: { fontSize: 14, color: tone.textMuted, marginTop: 3 },
  empty: { textAlign: 'center', color: tone.textMuted, marginTop: 48 },
}));
