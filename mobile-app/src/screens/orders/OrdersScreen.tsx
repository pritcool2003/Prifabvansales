import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, SafeAreaView, TextInput, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { database } from '../../database';
import { Order } from '../../database/models/Order';
import withObservables from '@nozbe/with-observables';
import { syncEngine } from '../../services/syncEngine';
import { Alert } from 'react-native';
import { InlineErrorBanner } from '../../components/feedback/ErrorState';
import { themed, tone } from '../../theme';

interface Props {
  orders: Order[];
}

const PAGE_SIZE = 50;

const OrdersScreenComponent = ({ orders = [] }: Props) => {
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncPending, setSyncPending] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const navigation = useNavigation<any>();

  // orders carry the customer's id; show the name from the local customer list
  const [names, setNames] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    database.get<any>('customers').query().fetch().then((rows) => setNames(new Map(rows.flatMap((c: any) => [[c.id, c.name], [c.serverId || c.id, c.name]] as [string, string][])))).catch(() => undefined);
  }, [orders.length]);

  const filtered = useMemo(() => {
    if (!search) return orders;
    const needle = search.toLowerCase();
    return orders.filter(o =>
      (o.orderNumber && o.orderNumber.toLowerCase().includes(needle)) ||
      (o.status && o.status.toLowerCase().includes(needle)) ||
      (names.get(o.customerId) || '').toLowerCase().includes(needle)
    );
  }, [orders, search, names]);

  const visibleData = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount]
  );

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [search, orders.length]);

  const refreshSyncStatus = async () => {
    try {
      const status = await syncEngine.getStatus();
      setSyncPending(status.pending + status.retrying);
    } catch (error) {
      console.error('Failed to read sync status', error);
    }
  };

  useEffect(() => {
    refreshSyncStatus().catch(console.error);
  }, [orders.length]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      setSyncError(null);
      await syncEngine.sync();
      await refreshSyncStatus();
    } catch (error) {
      console.error(error);
      setSyncError('Sync failed. Pull to retry or tap retry below.');
      Alert.alert('Sync Failed', 'Could not sync with the server.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      setSyncError(null);
      await syncEngine.sync();
      await refreshSyncStatus();
    } catch (error) {
      console.error(error);
      setSyncError('Sync failed. Check connection and retry.');
      Alert.alert('Sync Failed', 'Could not sync with the server.');
    } finally {
      setSyncing(false);
    }
  };

  const getStatusStyle = (status?: string) => {
    const normalized = (status || '').toUpperCase();
    if (normalized === 'DELIVERED' || normalized === 'COMPLETED') {
      return { backgroundColor: tone.successSoft, color: tone.success };
    }
    if (normalized === 'CANCELLED' || normalized === 'CANCELED') {
      return { backgroundColor: tone.dangerSoft, color: tone.danger };
    }
    if (normalized === 'CONFIRMED' || normalized === 'PROCESSING') return { backgroundColor: tone.accentSoft, color: tone.accent };
    return { backgroundColor: tone.warningSoft, color: tone.warning };
  };

  const totalValue = filtered.reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
  const pendingCount = filtered.filter((order) => (order.status || '').toUpperCase() !== 'DELIVERED').length;

  const onLoadMore = useCallback(() => {
    if (visibleCount >= filtered.length) return;
    setVisibleCount((count) => Math.min(count + PAGE_SIZE, filtered.length));
  }, [filtered.length, visibleCount]);

  const OrderCard = useCallback(({ item }: { item: Order }) => (
    <TouchableOpacity style={styles.card} onPress={() => navigation.navigate('OrderDetail', { orderId: item.serverId || '', localId: item.id })}>
      <View>
        <Text style={styles.cardTitle}>Order #{item.orderNumber}</Text>
        <Text style={styles.cardText}>
          {item.orderDate ? new Date(item.orderDate).toLocaleDateString() : 'Date unavailable'}
        </Text>
        <Text style={[styles.cardText, { marginTop: 4, opacity: 0.7 }]}>{names.get(item.customerId) || 'Customer'}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={styles.amount}>AED {Number(item.totalAmount || 0).toLocaleString()}</Text>
        <View style={[styles.badge, { backgroundColor: getStatusStyle(item.status).backgroundColor }]}>
          <Text style={[styles.badgeText, { color: getStatusStyle(item.status).color }]}>
            {item.status || 'PENDING'}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  ), [navigation, names]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <Text style={styles.title}>Orders</Text>
          <TouchableOpacity onPress={handleManualSync} disabled={refreshing || syncing}>
            <Ionicons
              name={(refreshing || syncing) ? "refresh-circle" : "sync-outline"}
              size={28}
              color={tone.accent}
            />
          </TouchableOpacity>
        </View>
        <View style={styles.headerMeta}>
          <Text style={styles.metaText}>{filtered.length} total</Text>
          <Text style={styles.metaText}>{pendingCount} pending</Text>
          <Text style={styles.metaText}>AED {totalValue.toLocaleString()}</Text>
        </View>
        {syncPending > 0 && (
          <Text style={styles.syncText}>{syncPending} records waiting to sync</Text>
        )}
        {syncError ? <InlineErrorBanner message={syncError} onRetry={handleManualSync} /> : null}
      </View>
      <View style={styles.search}>
        <Ionicons name="search-outline" size={20} color={tone.textMuted} />
        <TextInput
          placeholder="Search orders..."
          value={search}
          onChangeText={setSearch}
          style={styles.searchInput}
        />
        {search ? (
          <TouchableOpacity onPress={() => setSearch('')}>
            <Ionicons name="close-circle" size={20} color={tone.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>
      <FlatList
        data={visibleData}
        renderItem={OrderCard}
        keyExtractor={i => i.id}
        getItemLayout={(_, index) => ({ length: 120, offset: 120 * index, index })}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        removeClippedSubviews
        onEndReachedThreshold={0.5}
        onEndReached={onLoadMore}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Ionicons name="receipt-outline" size={26} color={tone.textFaint} />
            <Text style={styles.emptyText}>
              {search ? 'No matching orders for this search' : 'No orders available yet'}
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: { padding: 16, backgroundColor: tone.surface, borderBottomWidth: 1, borderBottomColor: tone.border },
  headerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerMeta: { marginTop: 8, flexDirection: 'row', justifyContent: 'space-between' },
  metaText: { color: tone.textMuted, fontSize: 13, fontWeight: '500' },
  syncText: { marginTop: 6, color: tone.warning, fontSize: 12, fontWeight: '500' },
  title: { fontSize: 24, fontWeight: '700', color: tone.text },
  search: { flexDirection: 'row', alignItems: 'center', backgroundColor: tone.surface, margin: 16, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: tone.borderStrong },
  searchInput: { flex: 1, padding: 12, fontSize: 16 },
  list: { paddingHorizontal: 16 },
  card: { backgroundColor: tone.surface, padding: 16, borderRadius: 8, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between', elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 2 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: tone.text, marginBottom: 4 },
  cardText: { fontSize: 14, color: tone.textMuted },
  amount: { fontSize: 16, fontWeight: '700', color: tone.text, marginBottom: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  badgeText: { fontSize: 12, fontWeight: '600', textTransform: 'capitalize' },
  emptyWrap: { padding: 24, alignItems: 'center', gap: 8 },
  emptyText: { color: tone.textMuted, textAlign: 'center', fontSize: 14 },
}));

const enhance = withObservables([], () => ({
  orders: database.collections.get<Order>('orders').query().observe(),
}));

export default enhance(OrdersScreenComponent);
