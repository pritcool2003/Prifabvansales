import React, { useEffect, useState } from 'react'; import { t } from '../../i18n';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  SafeAreaView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../contexts/AuthContext';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import { ErrorState, InlineErrorBanner } from '../../components/feedback/ErrorState';
import { fieldDataSource } from '../../services/fieldDataSource';
import SyncStatusBanner from '../../components/SyncStatusBanner';

interface Shift {
  id: string;
  status: string;
  startTime: string;
}

interface DashboardStats {
  totalCustomers: number;
  totalProducts: number;
  totalOrders: number;
  totalRevenue: number;
  recentOrders: any[];
  lowStockProducts: any[];
}

export default function DashboardScreen() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [shift, setShift] = useState<Shift | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [screenError, setScreenError] = useState<string | null>(null);
  const { user } = useAuth();
  const navigation = useNavigation<any>();
  const isFocused = useIsFocused();

  useEffect(() => {
    if (isFocused) {
      fetchDashboardData();
    }
  }, [isFocused]);

  const fetchDashboardData = async () => {
    try {
      setScreenError(null);
      const [statsData, sessionData] = await Promise.all([
        fieldDataSource.getDashboard(),
        fieldDataSource.getSession(),
      ]);
      setStats(statsData);
      setShift(statsData?.activeShift || sessionData?.activeShift || null);
    } catch (error: any) {
      console.error('Dashboard data error:', error);
      setScreenError(error?.message || 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const onRefresh = () => {
    setRefreshing(true);
    fetchDashboardData();
  };

  const StatCard = ({ title, value, icon }: any) => (
    <View style={styles.statCard}>
      <View style={styles.statCardHeader}>
        <Text style={styles.statTitle}>{title}</Text>
        <View style={styles.iconBox}>
          <Ionicons name={icon} size={20} color="#3B82F6" />
        </View>
      </View>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );

  const quickActions = [
    { title: 'New Order', route: 'CreateOrder', icon: 'add-circle', color: '#2563EB' },
    { title: 'Today Route', route: 'Beat Plan', icon: 'map', color: '#7C3AED' },
    { title: 'Collections', route: 'Collections', icon: 'card', color: '#D97706' },
    { title: 'Van Stock', route: 'VanStock', icon: 'cube', color: '#4F46E5' },
    { title: 'Returns', route: 'Returns', icon: 'return-down-back', color: '#DC2626' },
    { title: 'More', route: 'More', icon: 'grid', color: '#475569' },
  ];

  const firstName = user?.name?.split(' ')[0] || 'User';

  if (loading && screenError) {
    return (
      <SafeAreaView style={styles.container}>
        <ErrorState message={screenError} onRetry={fetchDashboardData} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />} showsVerticalScrollIndicator={false}>
        <View style={styles.content}>
          <SyncStatusBanner />
          {screenError ? (
            <InlineErrorBanner message={screenError} onRetry={fetchDashboardData} />
          ) : null}
          <View style={styles.header}>
            <View style={styles.headerRow}>
              <View style={styles.headerText}>
                <Text style={styles.greeting}>{t('dash.greeting', { name: firstName })}</Text>
                <Text style={styles.subgreeting}>{t('dash.subtitle')}</Text>
              </View>
              <TouchableOpacity
                style={styles.profileButton}
                onPress={() => navigation.navigate('Profile')}
                accessibilityLabel="Open profile"
              >
                <Ionicons name="person-circle-outline" size={32} color="#3B82F6" />
              </TouchableOpacity>
            </View>
          </View>

          {!shift ? (
            <TouchableOpacity style={styles.shiftCardStart} onPress={() => navigation.navigate('DayStart')}>
              <View style={styles.shiftLeft}>
                <Ionicons name="sunny-outline" size={32} color="white" />
                <View style={styles.shiftTextContainer}>
                  <Text style={styles.shiftTitle}>{t('dash.startDay')}</Text>
                  <Text style={styles.shiftSub}>{t('dash.startDayCopy')}</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={24} color="rgba(255,255,255,0.7)" />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.shiftCardEnd} onPress={() => navigation.navigate('DayEnd')}>
              <View style={styles.shiftLeft}>
                <Ionicons name="moon-outline" size={32} color="white" />
                <View style={styles.shiftTextContainer}>
                  <Text style={styles.shiftTitle}>{t('dash.endDay')}</Text>
                  <Text style={styles.shiftSub}>{t('dash.endDayCopy')}</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={24} color="rgba(255,255,255,0.7)" />
            </TouchableOpacity>
          )}

          <View style={styles.statsGrid}>
            <View style={styles.statsRow}>
              <StatCard title={t('dash.revenue')} value={`AED ${stats?.totalRevenue?.toLocaleString() || 0}`} icon="trending-up" />
              <StatCard title={t('nav.orders')} value={stats?.totalOrders || 0} icon="receipt" />
            </View>
            <View style={styles.statsRow}>
              <StatCard title={t('nav.customers')} value={stats?.totalCustomers || 0} icon="people" />
              <StatCard title={t('dash.products')} value={stats?.totalProducts || 0} icon="cube" />
            </View>
          </View>
          <TouchableOpacity style={styles.performanceCard} onPress={() => navigation.navigate('Performance')}>
            <View style={styles.performanceLeft}>
              <Ionicons name="stats-chart" size={36} color="#4F46E5" />
              <View style={styles.performanceTextContainer}>
                <Text style={styles.performanceTitle}>{t('dash.performance')}</Text>
                <Text style={styles.performanceSub}>{t('dash.performanceCopy')}</Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={24} color="#9CA3AF" />
          </TouchableOpacity>
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('dash.quickActions')}</Text>
            <View style={styles.actionsGrid}>
              {quickActions.map((action) => (
                <TouchableOpacity key={action.route} style={styles.actionCard} onPress={() => navigation.navigate(action.route)}>
                  <View style={styles.actionIcon}>
                    <Ionicons name={action.icon as any} size={28} color={action.color} />
                  </View>
                  <Text style={styles.actionTitle}>{action.title}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          {stats?.recentOrders && stats.recentOrders.length > 0 && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{t('dash.recentOrders')}</Text>
              {stats.recentOrders.slice(0, 3).map((order, index) => (
                <View key={index} style={styles.orderCard}>
                  <View>
                    <Text style={styles.orderName}>{order.customer_name || t('dash.unknownCustomer')}</Text>
                    <Text style={styles.orderDate}>{new Date(order.order_date || order.created_at).toLocaleDateString()}</Text>
                  </View>
                  <View style={styles.orderRight}>
                    <Text style={styles.orderAmount}>AED {Number(order.total_amount).toLocaleString()}</Text>
                    <View style={[styles.statusBadge, { backgroundColor: order.status === 'completed' ? '#DCFCE7' : '#FEF3C7' }]}>
                      <Text style={[styles.statusText, { color: order.status === 'completed' ? '#166534' : '#92400E' }]}>{order.status}</Text>
                    </View>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  content: { padding: 16 },
  header: { marginBottom: 24 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  headerText: { flex: 1 },
  profileButton: { paddingTop: 2 },
  greeting: { fontSize: 28, fontWeight: 'bold', color: '#111827', marginBottom: 4 },
  subgreeting: { fontSize: 16, color: '#6B7280' },
  statsGrid: { marginBottom: 32 },
  statsRow: { flexDirection: 'row', gap: 16, marginBottom: 16 },
  statCard: { flex: 1, backgroundColor: 'white', borderRadius: 12, padding: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 3, elevation: 3 },
  statCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  statTitle: { fontSize: 12, color: '#6B7280', fontWeight: '500' },
  iconBox: { width: 32, height: 32, backgroundColor: '#DBEAFE', borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  statValue: { fontSize: 24, fontWeight: 'bold', color: '#111827' },
  performanceCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'white', borderRadius: 12, padding: 16, marginBottom: 32, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 3, elevation: 3 },
  performanceLeft: { flexDirection: 'row', alignItems: 'center', marginLeft: 8 },
  performanceTextContainer: { marginLeft: 16 },
  performanceTitle: { fontSize: 18, fontWeight: '700', color: '#1F2937' },
  performanceSub: { fontSize: 13, color: '#6B7280', marginTop: 4 },
  shiftCardStart: {
    backgroundColor: '#3B82F6',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 20,
  },
  shiftCardEnd: {
    backgroundColor: '#EF4444',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 20,
  },
  shiftLeft: { flexDirection: 'row', alignItems: 'center' },
  shiftTextContainer: { marginLeft: 16 },
  shiftTitle: { fontSize: 18, fontWeight: '700', color: 'white' },
  shiftSub: { fontSize: 13, color: 'rgba(255,255,255,0.8)', marginTop: 4 },
  section: { marginBottom: 32 },
  sectionTitle: { fontSize: 18, fontWeight: '600', color: '#111827', marginBottom: 16 },
  actionsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 },
  actionCard: { width: '48%', backgroundColor: 'white', borderRadius: 8, padding: 16, alignItems: 'center', borderWidth: 1, borderColor: '#E5E7EB' },
  actionIcon: { marginBottom: 12 },
  actionTitle: { fontSize: 12, fontWeight: '600', color: '#374151', textAlign: 'center' },
  orderCard: { backgroundColor: 'white', borderRadius: 12, padding: 16, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 3, elevation: 2 },
  orderName: { fontSize: 14, fontWeight: '500', color: '#111827', marginBottom: 4 },
  orderDate: { fontSize: 12, color: '#6B7280' },
  orderRight: { alignItems: 'flex-end' },
  orderAmount: { fontSize: 14, fontWeight: '600', color: '#059669', marginBottom: 4 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  statusText: { fontSize: 12, fontWeight: '500', textTransform: 'capitalize' },
});
