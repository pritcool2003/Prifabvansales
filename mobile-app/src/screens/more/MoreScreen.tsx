import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { isMobilePreviewRuntime } from '../../services/fieldDataSource';

const modules = [
  { title: 'Van Stock', route: 'VanStock', icon: 'cube-outline', color: '#2563EB' },
  { title: 'Collections', route: 'Collections', icon: 'card-outline', color: '#D97706' },
  { title: 'Deliveries', route: 'Deliveries', icon: 'car-outline', color: '#DC2626' },
  { title: 'Returns', route: 'Returns', icon: 'return-down-back-outline', color: '#B91C1C' },
  { title: 'Unload Van', route: 'VanUnload', icon: 'download-outline', color: '#0F766E' },
  { title: 'Stock Count', route: 'StockCount', icon: 'clipboard-outline', color: '#7C3AED' },
  ...(__DEV__ ? [{ title: 'Offline Test (dev)', route: 'DevOfflineTest', icon: 'flask-outline', color: '#EA580C' }] : []),
  { title: 'Expenses', route: 'Expenses', icon: 'receipt-outline', color: '#7C3AED' },
  { title: 'Promotions', route: 'Promotions', icon: 'pricetag-outline', color: '#E11D48' },
  { title: 'Performance', route: 'Performance', icon: 'stats-chart-outline', color: '#4F46E5' },
  { title: 'Day Start', route: 'DayStart', icon: 'sunny-outline', color: '#0284C7' },
  { title: 'Day End', route: 'DayEnd', icon: 'moon-outline', color: '#475569' },
  { title: 'Merchandising', route: 'Merchandising', icon: 'camera-outline', color: '#0F766E' },
  { title: 'Load Planning', route: 'LoadPlanning', icon: 'layers-outline', color: '#0EA5E9' },
  { title: 'Warehouse', route: 'Warehouse', icon: 'business-outline', color: '#059669' },
  { title: 'Vehicle', route: 'VehicleManagement', icon: 'car-sport-outline', color: '#9333EA' },
  { title: 'Profile', route: 'Profile', icon: 'person-outline', color: '#334155' },
];

export default function MoreScreen() {
  const navigation = useNavigation<any>();

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={styles.title}>More</Text>
        <Text style={styles.subtitle}>
          {isMobilePreviewRuntime ? 'Browser preview uses online APIs' : 'Native offline modules and sync tools'}
        </Text>
      </View>

      <TouchableOpacity style={styles.syncCard} onPress={() => navigation.navigate('SyncStatus')}>
        <View style={[styles.iconBox, { backgroundColor: '#DBEAFE' }]}>
          <Ionicons name="sync-outline" size={22} color="#2563EB" />
        </View>
        <View style={styles.syncText}>
          <Text style={styles.moduleTitle}>Sync Center</Text>
          <Text style={styles.moduleCopy}>Review pending work and pull latest field data</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
      </TouchableOpacity>

      <View style={styles.grid}>
        {modules.map((item) => (
          <TouchableOpacity key={item.route} style={styles.moduleCard} onPress={() => navigation.navigate(item.route)}>
            <View style={[styles.iconBox, { backgroundColor: `${item.color}18` }]}>
              <Ionicons name={item.icon as any} size={22} color={item.color} />
            </View>
            <Text style={styles.moduleTitle}>{item.title}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, paddingBottom: 32 },
  header: { marginBottom: 14 },
  title: { fontSize: 24, fontWeight: '800', color: '#0F172A' },
  subtitle: { marginTop: 4, fontSize: 13, color: '#64748B' },
  syncCard: {
    minHeight: 76,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  syncText: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  moduleCard: {
    width: '48%',
    minHeight: 104,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    justifyContent: 'space-between',
  },
  iconBox: { width: 40, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  moduleTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  moduleCopy: { marginTop: 3, fontSize: 12, color: '#64748B', lineHeight: 17 },
});
