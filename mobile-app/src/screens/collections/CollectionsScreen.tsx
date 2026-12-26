import React, { useEffect, useState } from 'react';
import {
  View,
  ScrollView,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  StyleSheet,
  RefreshControl,
} from 'react-native';
import { useNavigation, useTheme } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import { apiClient } from '../../services/api';
import { fieldDataSource } from '../../services/fieldDataSource';
import { themed, tone } from '../../theme';

interface Collection {
  id: string;
  collectionNumber: string;
  orderId: string;
  customerId: string;
  customerName: string;
  amount: number;
  method: 'CASH' | 'CHEQUE' | 'CARD' | 'BANK_TRANSFER' | 'VOUCHER' | 'UPI';
  status: 'RECORDED' | 'PENDING_SYNC';
  collectionDate: string;
  referenceNumber?: string;
  notes?: string;
  collectedBy?: string;
}

export const CollectionsScreen = () => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedMethod, setSelectedMethod] = useState<string>('ALL');

  const statuses = ['ALL', 'RECORDED', 'PENDING_SYNC'];
  const methods = ['ALL', 'CASH', 'CHEQUE', 'CARD', 'BANK_TRANSFER', 'VOUCHER'];

  useEffect(() => {
    loadCollections();
  }, [selectedStatus, selectedMethod]);

  const loadCollections = async () => {
    try {
      setLoading(true);

      let endpoint = '/collections';
      const params: string[] = [];

      if (selectedMethod !== 'ALL') {
        params.push(`method=${selectedMethod}`);
      }

      if (params.length > 0) {
        endpoint += '?' + params.join('&');
      }

      const response = await fieldDataSource.getCollections().catch(() => apiClient.request(endpoint));
      const collectionList = Array.isArray(response) ? response : response.data || response || [];

      const processed = collectionList.map((item: any) => ({
        id: item.id,
        collectionNumber: item.collectionNumber || item.receiptNo || item.receipt_no || `COL-${item.id?.slice(0, 8)}`,
        orderId: item.orderId || item.order_id || item.invoiceId || item.invoice_id,
        customerId: item.customerId || item.customer_id,
        customerName: item.customer?.name || item.customerName || 'Unknown',
        amount: Number(item.amount || 0), // the server sends money as text
        method: item.method || 'CASH',
        status: item.unsynced ? 'PENDING_SYNC' : 'RECORDED',
        collectionDate: item.collectionDate || item.collectedAt || item.collected_at || item.createdAt || item.created_at || new Date().toISOString(),
        referenceNumber: item.referenceNumber || item.refNo || item.ref_no,
        notes: item.notes,
        collectedBy: item.collectedBy,
      }));

      setCollections(processed);
    } catch (error) {
      console.error('Error loading collections:', error);
      Alert.alert('Error', 'Failed to load collections');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadCollections();
    setRefreshing(false);
  };

  const getMethodIcon = (method: string) => {
    switch (method) {
      case 'CASH':
        return 'money';
      case 'CHEQUE':
        return 'receipt';
      case 'CARD':
        return 'credit-card';
      case 'BANK_TRANSFER':
        return 'account-balance';
      case 'VOUCHER':
        return 'confirmation-number';
      case 'UPI':
        return 'account-balance-wallet';
      default:
        return 'payment';
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'PENDING_SYNC':
        return tone.warning;
      case 'RECORDED':
        return tone.success;
      default:
        return tone.neutral;
    }
  };

  const handleRecordCollection = () => {
    navigation.navigate('NewCollection');
  };

  const filteredCollections = collections.filter((c) => {
    const statusMatch = selectedStatus === 'ALL' || c.status === selectedStatus;
    const methodMatch = selectedMethod === 'ALL' || c.method === selectedMethod;
    return statusMatch && methodMatch;
  });

  const totalAmount = filteredCollections.reduce((sum, c) => sum + c.amount, 0);
  const recordedAmount = filteredCollections
    .filter((c) => c.status === 'RECORDED')
    .reduce((sum, c) => sum + c.amount, 0);

  if (loading && collections.length === 0) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { backgroundColor: tone.header }]}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={{ marginRight: 10 }}
        >
          <MaterialIcons name="chevron-left" size={28} color={tone.onHeader} />
        </TouchableOpacity>
        <View style={styles.headerContent}>
          <Text style={[styles.headerTitle, { color: tone.onHeader }]}>
            Collections
          </Text>
          <Text style={[styles.headerSubtitle, { color: tone.onHeader }]}>
            {filteredCollections.length} collections
          </Text>
        </View>
        <TouchableOpacity
          style={[styles.addButton, { backgroundColor: tone.surface }]}
          onPress={handleRecordCollection}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Record collection"
        >
          <MaterialIcons name="add" size={24} color={tone.accent} />
        </TouchableOpacity>
      </View>

      {/* Filters */}
      <View style={styles.filterSection}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterContent}
          style={styles.filterScroll}
        >
          <Text style={[styles.filterLabel, { color: theme.colors.text }]}>
            Status:
          </Text>
          {statuses.map((status) => (
            <TouchableOpacity
              key={status}
              style={[
                styles.filterTag,
                {
                  backgroundColor:
                    selectedStatus === status
                      ? theme.colors.primary
                      : theme.colors.card,
                },
              ]}
              onPress={() => setSelectedStatus(status)}
            >
              <Text
                style={[
                  styles.filterTagText,
                  {
                    color:
                      selectedStatus === status
                        ? theme.colors.background
                        : theme.colors.text,
                  },
                ]}
              >
                {status}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <View style={styles.filterSection}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterContent}
          style={styles.filterScroll}
        >
          <Text style={[styles.filterLabel, { color: theme.colors.text }]}>
            Method:
          </Text>
          {methods.map((method) => (
            <TouchableOpacity
              key={method}
              style={[
                styles.filterTag,
                {
                  backgroundColor:
                    selectedMethod === method
                      ? theme.colors.primary
                      : theme.colors.card,
                },
              ]}
              onPress={() => setSelectedMethod(method)}
            >
              <Text
                style={[
                  styles.filterTagText,
                  {
                    color:
                      selectedMethod === method
                        ? theme.colors.background
                        : theme.colors.text,
                  },
                ]}
              >
                {method}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Summary Cards */}
      <View
        style={[styles.summaryContainer, { backgroundColor: theme.colors.card }]}
      >
        <View style={styles.summaryCard}>
          <Text style={[styles.summaryLabel, { color: theme.colors.text }]}>
            Total Collections
          </Text>
          <Text style={[styles.summaryValue, { color: theme.colors.primary }]}>
            AED {totalAmount.toFixed(2)}
          </Text>
        </View>

        <View style={[styles.summaryDivider, { backgroundColor: theme.colors.text }]} />

        <View style={styles.summaryCard}>
          <Text style={[styles.summaryLabel, { color: theme.colors.text }]}>
            Recorded
          </Text>
          <Text style={[styles.summaryValue, { color: tone.success }]}>
            AED {recordedAmount.toFixed(2)}
          </Text>
        </View>

        <View style={[styles.summaryDivider, { backgroundColor: theme.colors.text }]} />

        <View style={styles.summaryCard}>
          <Text style={[styles.summaryLabel, { color: theme.colors.text }]}>
            Waiting to sync
          </Text>
          <Text style={[styles.summaryValue, { color: tone.warning }]}>
            AED {(totalAmount - recordedAmount).toFixed(2)}
          </Text>
        </View>
      </View>

      {/* Collections List */}
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        style={styles.listContainer}
      >
        {filteredCollections.length === 0 ? (
          <View style={styles.emptyState}>
            <MaterialIcons
              name="payment"
              size={48}
              color={theme.colors.text}
              style={{ opacity: 0.5 }}
            />
            <Text style={[styles.emptyText, { color: theme.colors.text }]}>
              No collections found
            </Text>
          </View>
        ) : (
          filteredCollections.map((collection) => (
            <View
              key={collection.id}
              style={[
                styles.collectionCard,
                {
                  backgroundColor: theme.colors.card,
                  borderLeftColor: getStatusColor(collection.status),
                },
              ]}
            >
              {/* Top Row */}
              <View style={styles.cardHeader}>
                <View>
                  <Text
                    style={[
                      styles.collectionNumber,
                      { color: theme.colors.text },
                    ]}
                  >
                    {collection.collectionNumber}
                  </Text>
                  <Text style={[styles.customerName, { color: theme.colors.text }]}>
                    {collection.customerName}
                  </Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    {
                      backgroundColor: getStatusColor(collection.status),
                    },
                  ]}
                >
                  <Text style={styles.statusText}>{collection.status}</Text>
                </View>
              </View>

              {/* Details */}
              <View style={styles.details}>
                <View style={styles.detailRow}>
                  <MaterialIcons
                    name={getMethodIcon(collection.method)}
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {collection.method}
                  </Text>
                </View>

                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="attach-money"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text
                    style={[
                      styles.detailText,
                      styles.amountText,
                      { color: theme.colors.primary },
                    ]}
                  >
                    AED {collection.amount.toFixed(2)}
                  </Text>
                </View>

                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="event"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {new Date(collection.collectionDate).toLocaleDateString()}
                  </Text>
                </View>

                {collection.referenceNumber && (
                  <View style={styles.detailRow}>
                    <MaterialIcons
                      name="numbers"
                      size={16}
                      color={theme.colors.primary}
                    />
                    <Text style={[styles.detailText, { color: theme.colors.text }]}>
                      Ref: {collection.referenceNumber}
                    </Text>
                  </View>
                )}

                {collection.notes && (
                  <View style={styles.detailRow}>
                    <MaterialIcons
                      name="note"
                      size={16}
                      color={theme.colors.primary}
                    />
                    <Text style={[styles.detailText, { color: theme.colors.text }]}>
                      {collection.notes}
                    </Text>
                  </View>
                )}
              </View>

              {/* M4.4.2 (D1): collections have no verify / deposit state on the server. Mobile only shows them; verification and
                  deposit processing are handled by the back-office workflow (cheques: PDC lifecycle). No action is offered here. */}
              <Text
                testID="collection-backoffice-note"
                style={[styles.detailText, { color: theme.colors.text, opacity: 0.6, marginTop: 8, fontSize: 12 }]}
              >
                Verification and deposit are handled by the back office.
              </Text>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
};

const styles = themed(() => StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  headerContent: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '700',
    marginBottom: 2,
  },
  headerSubtitle: {
    fontSize: 14,
    opacity: 0.8,
  },
  addButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterSection: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  filterScroll: {
    paddingHorizontal: 8,
  },
  filterContent: {
    alignItems: 'center',
    gap: 8,
  },
  filterLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginRight: 4,
  },
  filterTag: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  filterTagText: {
    fontSize: 12,
    fontWeight: '500',
  },
  summaryContainer: {
    flexDirection: 'row',
    marginHorizontal: 12,
    marginVertical: 8,
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
  },
  summaryCard: {
    flex: 1,
    alignItems: 'center',
  },
  summaryDivider: {
    width: 1,
    height: 40,
    opacity: 0.3,
  },
  summaryLabel: {
    fontSize: 11,
    marginBottom: 4,
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: '700',
  },
  listContainer: {
    paddingHorizontal: 12,
    paddingBottom: 20,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyText: {
    fontSize: 16,
    marginTop: 12,
  },
  collectionCard: {
    borderRadius: 12,
    padding: 16,
    marginVertical: 8,
    borderLeftWidth: 4,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  collectionNumber: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  customerName: {
    fontSize: 13,
    opacity: 0.7,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  statusText: {
    color: tone.onAccent,
    fontSize: 11,
    fontWeight: '600',
  },
  details: {
    gap: 8,
    marginBottom: 12,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  detailText: {
    fontSize: 13,
  },
  amountText: {
    fontWeight: '600',
  },
}));
