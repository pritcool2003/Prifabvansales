import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { fieldDataSource } from '../../services/fieldDataSource';
import { ErrorState, InlineErrorBanner } from '../../components/feedback/ErrorState';
import { themed, tone } from '../../theme';

export default function CustomersOnlineScreen() {
  const navigation = useNavigation<any>();
  const [customers, setCustomers] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [screenError, setScreenError] = useState<string | null>(null);

  const loadCustomers = useCallback(async () => {
    try {
      setScreenError(null);
      const data = await fieldDataSource.getCustomers();
      setCustomers(data);
    } catch (error: any) {
      console.warn('Failed to load mobile customers', error);
      setScreenError(error?.message || 'Failed to load customers.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  const filteredCustomers = customers.filter((customer) => {
    const text = `${customer.name || ''} ${customer.customerCode || ''} ${customer.phone || ''}`.toLowerCase();
    return text.includes(query.trim().toLowerCase());
  });

  if (loading && customers.length === 0) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={tone.accent} />
      </View>
    );
  }

  if (screenError && customers.length === 0) {
    return <ErrorState message={screenError} onRetry={loadCustomers} />;
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Customers</Text>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={tone.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search customers"
            placeholderTextColor={tone.textFaint}
            style={styles.searchInput}
          />
        </View>
      </View>

      {screenError ? <InlineErrorBanner message={screenError} onRetry={loadCustomers} /> : null}

      <FlatList
        data={filteredCustomers}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadCustomers();
            }}
          />
        }
        contentContainerStyle={filteredCustomers.length === 0 ? styles.emptyList : styles.list}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.customerCard}
            onPress={() => navigation.navigate('CustomerDetail', { customer: item, customerId: item.id })}
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{(item.name || 'C').charAt(0).toUpperCase()}</Text>
            </View>
            <View style={styles.customerInfo}>
              <Text style={styles.customerName}>{item.name}</Text>
              <Text style={styles.customerMeta}>
                {[item.customerCode, item.phone, item.city].filter(Boolean).join(' | ') || 'No contact details'}
              </Text>
              <Text style={styles.balance}>Balance AED {Number(item.currentBalance || 0).toLocaleString()}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={tone.textFaint} />
          </TouchableOpacity>
        )}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Ionicons name="people-outline" size={42} color={tone.textFaint} />
            <Text style={styles.emptyTitle}>No customers found</Text>
            <Text style={styles.emptyCopy}>Assigned customers will appear here after route or territory setup.</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: tone.bg },
  header: { padding: 16, gap: 12, backgroundColor: tone.bg },
  title: { fontSize: 24, fontWeight: '800', color: tone.text },
  searchBox: {
    height: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tone.borderStrong,
    backgroundColor: tone.surface,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 15, color: tone.text },
  list: { padding: 12, paddingBottom: 24 },
  emptyList: { flexGrow: 1, padding: 20 },
  customerCard: {
    minHeight: 78,
    borderRadius: 8,
    backgroundColor: tone.surface,
    borderWidth: 1,
    borderColor: tone.border,
    padding: 12,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: tone.accentSoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800', color: tone.accent },
  customerInfo: { flex: 1, gap: 3 },
  customerName: { fontSize: 15, fontWeight: '700', color: tone.text },
  customerMeta: { fontSize: 12, color: tone.textMuted },
  balance: { fontSize: 12, color: tone.textSoft, fontWeight: '600' },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  emptyTitle: { fontSize: 17, fontWeight: '800', color: tone.textSoft },
  emptyCopy: { maxWidth: 280, textAlign: 'center', fontSize: 13, color: tone.textMuted, lineHeight: 19 },
}));
