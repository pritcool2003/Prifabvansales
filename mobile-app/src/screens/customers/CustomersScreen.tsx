import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  SafeAreaView,
  TextInput,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { database } from '../../database';
import { Customer } from '../../database/models/Customer';
import withObservables from '@nozbe/with-observables';
import { syncEngine } from '../../services/syncEngine';
import { Alert } from 'react-native';
import { InlineErrorBanner } from '../../components/feedback/ErrorState';
import SyncStatusBanner from '../../components/SyncStatusBanner';

interface Props {
  customers: Customer[];
}

const PAGE_SIZE = 50;

const CustomersScreenComponent = ({ customers = [] }: Props) => {
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMeta, setSyncMeta] = useState({ pending: 0, retrying: 0, failed: 0 });
  const [syncError, setSyncError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const navigation = useNavigation();

  const filtered = useMemo(() => {
    if (!search) return customers;
    const needle = search.toLowerCase();
    return customers.filter(c =>
      (c.name && c.name.toLowerCase().includes(needle)) ||
      (c.email && c.email.toLowerCase().includes(needle)) ||
      (c.phone && c.phone.includes(search)) ||
      (c.city && c.city.toLowerCase().includes(needle))
    );
  }, [customers, search]);

  const visibleData = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount]
  );

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [search, customers.length]);

  const refreshSyncStatus = async () => {
    try {
      const status = await syncEngine.getStatus();
      setSyncMeta({
        pending: status.pending,
        retrying: status.retrying,
        failed: status.failed,
      });
    } catch (error) {
      console.error('Failed to read sync status', error);
    }
  };

  useEffect(() => {
    refreshSyncStatus().catch(console.error);
  }, [customers.length]);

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
      setSyncError('Sync failed. Check connection and retry.');
      Alert.alert('Sync Failed', 'Could not sync with the server.');
    } finally {
      setSyncing(false);
    }
  };

  const onLoadMore = useCallback(() => {
    if (visibleCount >= filtered.length) return;
    setVisibleCount((count) => Math.min(count + PAGE_SIZE, filtered.length));
  }, [filtered.length, visibleCount]);

  const CustomerItem = useCallback(({ item }: { item: Customer }) => (
    <TouchableOpacity
      style={styles.customerCard}
      onPress={() => (navigation as any).navigate('CustomerDetail', { customer: item })}
    >
      <View style={styles.customerInfo}>
        <Text style={styles.customerName}>{item.name}</Text>
        <Text style={styles.customerEmail}>{item.email}</Text>
        <Text style={styles.customerCity}>{item.city || 'N/A'}</Text>
      </View>
      <Ionicons name="chevron-forward" size={24} color="#D1D5DB" />
    </TouchableOpacity>
  ), [navigation]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={styles.title}>Customers</Text>
          <TouchableOpacity onPress={handleManualSync} disabled={refreshing || syncing}>
            <Ionicons 
              name={(refreshing || syncing) ? "refresh-circle" : "sync-outline"} 
              size={28} 
              color="#3B82F6" 
            />
          </TouchableOpacity>
        </View>
        <View style={styles.headerMetaRow}>
          <Text style={styles.headerMetaText}>
            {filtered.length} customers
          </Text>
          <Text style={styles.headerMetaText}>
            {syncMeta.pending + syncMeta.retrying} pending sync
          </Text>
        </View>
        {syncMeta.failed > 0 && (
          <Text style={styles.syncWarningText}>
            {syncMeta.failed} records failed to sync and will retry
          </Text>
        )}
        {syncError ? <InlineErrorBanner message={syncError} onRetry={handleManualSync} /> : null}
      </View>

      <SyncStatusBanner onRetry={handleManualSync} />

      <View style={styles.searchContainer}>
        <Ionicons name="search-outline" size={20} color="#6B7280" style={styles.searchIcon} />
        <TextInput
          placeholder="Search customers..."
          value={search}
          onChangeText={setSearch}
          style={styles.searchInput}
        />
        {search ? (
          <TouchableOpacity onPress={() => setSearch('')}>
            <Ionicons name="close-circle" size={20} color="#6B7280" />
          </TouchableOpacity>
        ) : null}
      </View>

      <FlatList
        data={visibleData}
        renderItem={CustomerItem}
        keyExtractor={item => item.id}
        getItemLayout={(_, index) => ({ length: 90, offset: 90 * index, index })}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        removeClippedSubviews
        onEndReachedThreshold={0.5}
        onEndReached={onLoadMore}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Ionicons name="people-outline" size={26} color="#9CA3AF" />
            <Text style={styles.emptyText}>
              {search ? 'No matching customers for this search' : 'No customers available yet'}
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    backgroundColor: 'white',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#111827',
  },
  headerMetaRow: {
    marginTop: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  headerMetaText: {
    color: '#6B7280',
    fontSize: 13,
    fontWeight: '500',
  },
  syncWarningText: {
    marginTop: 6,
    color: '#B45309',
    fontSize: 12,
    fontWeight: '500',
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginVertical: 12,
    paddingHorizontal: 12,
    backgroundColor: 'white',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 16,
    color: '#1F2937',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  customerCard: {
    backgroundColor: 'white',
    borderRadius: 8,
    padding: 16,
    marginVertical: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
  },
  customerInfo: {
    flex: 1,
  },
  customerName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111827',
    marginBottom: 4,
  },
  customerEmail: {
    fontSize: 14,
    color: '#6B7280',
    marginBottom: 4,
  },
  customerCity: {
    fontSize: 12,
    color: '#9CA3AF',
  },
  emptyWrap: {
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: {
    color: '#6B7280',
    textAlign: 'center',
    fontSize: 14,
  },
});

const enhance = withObservables([], () => ({
  customers: database.collections.get<Customer>('customers').query().observe(),
}));

export default enhance(CustomersScreenComponent);
