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
import { themed, tone } from '../../theme';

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
          <Ionicons name={icon} size={20} color={tone.accent} />
        </View>
      </View>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );

  const quickActions = [
    { title: 'New Order', route: 'CreateOrder', icon: 'add-circle', color: tone.accent },
    { title: 'Today Route', route: 'Beat Plan', icon: 'map', color: tone.accent },
    { title: 'Collections', route: 'Collections', icon: 'card', color: tone.warning },
    { title: 'Van Stock', route: 'VanStock', icon: 'cube', color: tone.accent },
    { title: 'Returns', route: 'Returns', icon: 'return-down-back', color: tone.danger },
    { title: 'More', route: 'More', icon: 'grid', color: tone.textMuted },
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
                <Ionicons name="person-circle-outline" size={32} color={tone.accent} />
              </TouchableOpacity>
            </View>
          </View>

          {!shift ? (
            <TouchableOpacity style={styles.shiftCardStart} onPress={() => navigation.navigate('DayStart')}>
              <View style={styles.shiftLeft}>
                <Ionicons name="sunny-outline" size={32} color={tone.onPanel} />
                <View style={styles.shiftTextContainer}>
                  <Text style={styles.shiftTitle}>{t('dash.startDay')}</Text>
                  <Text style={styles.shiftSub}>{t('dash.startDayCopy')}</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={24} color={tone.onPanel} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.shiftCardEnd} onPress={() => navigation.navigate('DayEnd')}>
              <View style={styles.shiftLeft}>
                <Ionicons name="moon-outline" size={32} color={tone.onPanel} />
                <View style={styles.shiftTextContainer}>
                  <Text style={styles.shiftTitle}>{t('dash.endDay')}</Text>
                  <Text style={styles.shiftSub}>{t('dash.endDayCopy')}</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={24} color={tone.onPanel} />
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
              <Ionicons name="stats-chart" size={36} color={tone.accent} />
              <View style={styles.performanceTextContainer}>
                <Text style={styles.performanceTitle}>{t('dash.performance')}</Text>
                <Text style={styles.performanceSub}>{t('dash.performanceCopy')}</Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={24} color={tone.textFaint} />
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
                    <View style={[styles.statusBadge, { backgroundColor: ['COMPLETED', 'DELIVERED', 'CONFIRMED'].includes(String(order.status || '').toUpperCase()) ? tone.successSoft : tone.warningSoft }]}>
                      <Text style={[styles.statusText, { color: ['COMPLETED', 'DELIVERED', 'CONFIRMED'].includes(String(order.status || '').toUpperCase()) ? tone.success : tone.warning }]}>{order.status}</Text>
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

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  content: { padding: 16 },
  header: { marginBottom: 24 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  headerText: { flex: 1 },
  profileButton: { paddingTop: 2 },
  greeting: { fontSize: 28, fontWeight: 'bold', color: tone.text, marginBottom: 4 },
  subgreeting: { fontSize: 16, color: tone.textMuted },
  statsGrid: { marginBottom: 32 },
  statsRow: { flexDirection: 'row', gap: 16, marginBottom: 16 },
  statCard: { flex: 1, backgroundColor: tone.surface, borderRadius: 12, padding: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 3, elevation: 3 },
  statCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  statTitle: { fontSize: 12, color: tone.textMuted, fontWeight: '500' },
  iconBox: { width: 32, height: 32, backgroundColor: tone.accentSoft, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  statValue: { fontSize: 24, fontWeight: 'bold', color: tone.text },
  performanceCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: tone.surface, borderRadius: 12, padding: 16, marginBottom: 32, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 3, elevation: 3 },
  performanceLeft: { flexDirection: 'row', alignItems: 'center', marginLeft: 8 },
  performanceTextContainer: { marginLeft: 16 },
  performanceTitle: { fontSize: 18, fontWeight: '700', color: tone.text },
  performanceSub: { fontSize: 13, color: tone.textMuted, marginTop: 4 },
  shiftCardStart: {
    backgroundColor: tone.panel,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderRadius: 12,
    marginBottom: 20,
  },
  shiftCardEnd: {
    backgroundColor: tone.panelEnd,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderRadius: 12,
    marginBottom: 20,
  },
  shiftLeft: { flexDirection: 'row', alignItems: 'center' },
  shiftTextContainer: { marginLeft: 16 },
  shiftTitle: { fontSize: 18, fontWeight: '700', color: tone.onPanel },
  shiftSub: { fontSize: 13, color: tone.onPanel, marginTop: 4 },
  section: { marginBottom: 32 },
  sectionTitle: { fontSize: 18, fontWeight: '600', color: tone.text, marginBottom: 16 },
  actionsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 },
  actionCard: { width: '48%', backgroundColor: tone.surface, borderRadius: 8, padding: 16, alignItems: 'center', borderWidth: 1, borderColor: tone.border },
  actionIcon: { marginBottom: 12 },
  actionTitle: { fontSize: 12, fontWeight: '600', color: tone.textSoft, textAlign: 'center' },
  orderCard: { backgroundColor: tone.surface, borderRadius: 12, padding: 16, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 3, elevation: 2 },
  orderName: { fontSize: 14, fontWeight: '500', color: tone.text, marginBottom: 4 },
  orderDate: { fontSize: 12, color: tone.textMuted },
  orderRight: { alignItems: 'flex-end' },
  orderAmount: { fontSize: 14, fontWeight: '600', color: tone.success, marginBottom: 4 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  statusText: { fontSize: 12, fontWeight: '500', textTransform: 'capitalize' },
}));
