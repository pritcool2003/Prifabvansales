/**
 * Vehicle (2026-12-25): read-only. The earlier screen offered fuel, mileage and status edits that the server never stored but
 * reported as saved, so they were removed. Van details are changed by the office (Fleet Management).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { apiClient } from '../../services/api';
import { ErrorState } from '../../components/feedback/ErrorState';
import { themed, tone } from '../../theme';

export function VehicleManagementScreen() {
  const [vans, setVans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try { const r: any = await apiClient.request('/vehicles'); setVans(Array.isArray(r) ? r : r?.data || []); setError(null); }
    catch (e: any) { setError(e?.message || 'Could not load the vans.'); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (error && !vans.length) return <ErrorState message={error} onRetry={load} />;
  return (
    <FlatList style={styles.container} contentContainerStyle={{ padding: 16 }} data={vans} keyExtractor={(v) => v.id} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      ListEmptyComponent={loading ? null : <Text style={styles.empty}>No van is set up yet. Ask the office.</Text>}
      renderItem={({ item: v }) => (
        <View style={styles.card}>
          <Text style={styles.plate}>{v.vehicle_number}</Text>
          <Text style={styles.line}>{v.make_model || 'Van'}</Text>
          <Text style={styles.line}>Salesman: {v.assigned_salesman_name || 'not assigned'}</Text>
          <Text style={styles.line}>Capacity: {Number(v.capacity_kg || 0)} kg{v.capacity_vol ? `, ${Number(v.capacity_vol)} m³` : ''}</Text>
        </View>
      )} />
  );
}
const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  card: { backgroundColor: tone.surface, borderRadius: 8, borderWidth: 1, borderColor: tone.border, padding: 14, marginBottom: 10 },
  plate: { fontSize: 17, fontWeight: '700', color: tone.text, marginBottom: 4 },
  line: { fontSize: 14, color: tone.textMuted, marginTop: 2 },
  empty: { textAlign: 'center', color: tone.textMuted, marginTop: 48 },
}));
