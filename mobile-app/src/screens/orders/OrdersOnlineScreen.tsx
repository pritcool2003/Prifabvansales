import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { fieldDataSource } from '../../services/fieldDataSource';
import { ErrorState, InlineErrorBanner } from '../../components/feedback/ErrorState';
import { themed, tone } from '../../theme';

export default function OrdersOnlineScreen() {
  const navigation = useNavigation<any>();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [screenError, setScreenError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      setScreenError(null);
      const data = await fieldDataSource.getOrders();
      setOrders(data);
    } catch (error: any) {
      console.warn('Failed to load mobile orders', error);
      setScreenError(error?.message || 'Failed to load orders.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const totals = useMemo(() => {
    const amount = orders.reduce((sum, order) => sum + Number(order.totalAmount || order.total_amount || 0), 0);
    return { count: orders.length, amount };
  }, [orders]);

  if (loading && orders.length === 0) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={tone.accent} />
      </View>
    );
  }

  if (screenError && orders.length === 0) {
    return <ErrorState message={screenError} onRetry={loadOrders} />;
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Orders</Text>
          <Text style={styles.subtitle}>{totals.count} orders | AED {totals.amount.toLocaleString()}</Text>
        </View>
        <TouchableOpacity style={styles.primaryButton} onPress={() => navigation.navigate('CreateOrder')}>
          <Ionicons name="add" size={20} color={tone.onAccent} />
        </TouchableOpacity>
      </View>

      {screenError ? <InlineErrorBanner message={screenError} onRetry={loadOrders} /> : null}

      <FlatList
        data={orders}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadOrders();
            }}
          />
        }
        contentContainerStyle={orders.length === 0 ? styles.emptyList : styles.list}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.orderCard}
            onPress={() => navigation.navigate('OrderDetail', { orderId: item.id })}
          >
            <View style={styles.orderTop}>
              <Text style={styles.orderNumber}>{item.orderNumber || item.order_number || 'Order'}</Text>
              <View style={[styles.statusBadge, { backgroundColor: statusTone(item.status).soft }]}>
                <Text style={[styles.statusText, { color: statusTone(item.status).text }]}>{String(item.status || 'PENDING')}</Text>
              </View>
            </View>
            <Text style={styles.customerName}>{item.customer?.name || item.customer_name || 'Customer'}</Text>
            <View style={styles.orderBottom}>
              <Text style={styles.orderDate}>{new Date(item.orderDate || item.order_date || item.createdAt).toLocaleDateString()}</Text>
              <Text style={styles.orderAmount}>AED {Number(item.totalAmount || item.total_amount || 0).toLocaleString()}</Text>
            </View>
          </TouchableOpacity>
        )}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Ionicons name="receipt-outline" size={42} color={tone.textFaint} />
            <Text style={styles.emptyTitle}>No orders yet</Text>
            <Text style={styles.emptyCopy}>Orders taken on route will appear here.</Text>
          </View>
        }
      />
    </View>
  );
}

const statusTone = (status?: string) => {
  const s = String(status || 'PENDING').toUpperCase();
  if (s === 'DELIVERED' || s === 'COMPLETED') return { soft: tone.successSoft, text: tone.success };
  if (s.startsWith('CANCEL') || s === 'REJECTED') return { soft: tone.dangerSoft, text: tone.danger };
  if (s === 'PENDING' || s === 'DRAFT') return { soft: tone.warningSoft, text: tone.warning };
  return { soft: tone.accentSoft, text: tone.accent };
};

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: tone.bg },
  header: {
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: tone.bg,
  },
  title: { fontSize: 24, fontWeight: '800', color: tone.text },
  subtitle: { marginTop: 3, fontSize: 13, color: tone.textMuted },
  primaryButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: tone.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: { padding: 12, paddingBottom: 24 },
  emptyList: { flexGrow: 1, padding: 20 },
  orderCard: {
    borderRadius: 8,
    backgroundColor: tone.surface,
    borderWidth: 1,
    borderColor: tone.border,
    padding: 14,
    marginBottom: 10,
    gap: 8,
  },
  orderTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  orderNumber: { fontSize: 14, fontWeight: '800', color: tone.text },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: tone.accentSoft },
  statusText: { fontSize: 11, fontWeight: '800', color: tone.accent },
  customerName: { fontSize: 14, color: tone.textSoft, fontWeight: '600' },
  orderBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  orderDate: { fontSize: 12, color: tone.textMuted },
  orderAmount: { fontSize: 15, fontWeight: '800', color: tone.success },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  emptyTitle: { fontSize: 17, fontWeight: '800', color: tone.textSoft },
  emptyCopy: { maxWidth: 260, textAlign: 'center', fontSize: 13, color: tone.textMuted, lineHeight: 19 },
}));
