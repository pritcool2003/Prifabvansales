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
import { useAuth } from '../../contexts/AuthContext';
import { apiClient } from '../../services/api';
import { fieldDataSource } from '../../services/fieldDataSource';
import { themed, tone } from '../../theme';

interface ReturnItem {
  id: string;
  returnNumber: string;
  orderId: string;
  customerId: string;
  customerName: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PROCESSED' | 'PENDING_SYNC' | 'SYNCED';
  reason: string;
  itemCount: number | null;
  amount: number;
  returnDate: string;
  notes?: string;
}

export const ReturnsScreen = () => {
  const theme = useTheme();
  const { user } = useAuth();
  const canApprove = ['ADMIN', 'ACCOUNTANT'].includes(String(user?.role || '').toUpperCase()); // the server allows only the office
  const navigation = useNavigation<any>();
  const [returns, setReturns] = useState<ReturnItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');

  const statuses = ['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'PROCESSED'];

  useEffect(() => {
    loadReturns();
  }, [selectedStatus]);

  const loadReturns = async () => {
    try {
      setLoading(true);
      const endpoint =
        selectedStatus === 'ALL'
          ? '/returns'
          : `/returns?status=${selectedStatus}`;

      const response = await fieldDataSource.getReturns().catch(() => apiClient.request(endpoint));
      const returnsList = Array.isArray(response) ? response : response.data || response || [];

      const processed = returnsList.map((item: any) => ({
        id: item.id,
        returnNumber: item.returnNumber || `RET-${item.id?.slice(0, 8)}`,
        orderId: item.orderId || item.order_id || item.invoiceId || item.invoice_id,
        customerId: item.customerId || item.customer_id,
        customerName: item.customer?.name || item.customerName || 'Unknown',
        status: item.status || 'PENDING',
        reason: item.reason || '',
        itemCount: Array.isArray(item.items) ? item.items.length : null,
        amount: Number(item.amount || item.totalAmount || item.total_amount || 0), // the server sends money as text
        returnDate: item.returnDate || item.createdAt || item.created_at || new Date().toISOString(),
        notes: item.notes,
      }));

      setReturns(processed);
    } catch (error) {
      console.error('Error loading returns:', error);
      Alert.alert('Error', 'Failed to load returns');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadReturns();
    setRefreshing(false);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'PENDING':
        return tone.warning;
      case 'APPROVED':
        return tone.accent;
      case 'REJECTED':
        return tone.danger;
      case 'PROCESSED':
        return tone.success;
      default:
        return tone.neutral;
    }
  };

  const handleUpdateStatus = async (returnItem: ReturnItem, newStatus: string) => {
    try {
      await apiClient.request(`/returns/${returnItem.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus }),
      });

      Alert.alert('Success', `Return status updated to ${newStatus}`);
      loadReturns();
    } catch (error) {
      Alert.alert('Error', 'Failed to update return status');
    }
  };

  const handleCreateReturn = () => {
    navigation.navigate('NewReturn');
  };

  const filteredReturns =
    selectedStatus === 'ALL'
      ? returns
      : returns.filter((r) => r.status === selectedStatus);

  const totalAmount = filteredReturns.reduce((sum, r) => sum + r.amount, 0);

  if (loading && returns.length === 0) {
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
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={{ marginRight: 8 }}
          >
            <MaterialIcons name="chevron-left" size={28} color={tone.onHeader} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={[styles.headerTitle, { color: tone.onHeader }]}>
              Returns Management
            </Text>
            <Text style={[styles.headerSubtitle, { color: tone.onHeader }]}>
              {filteredReturns.length} returns
            </Text>
          </View>
        </View>
        <TouchableOpacity style={styles.newReturnButton} onPress={handleCreateReturn} accessibilityRole="button" accessibilityLabel="New return">
          <MaterialIcons name="add" size={18} color={tone.accent} />
          <Text style={[styles.newReturnText, { color: tone.accent }]}>New Return</Text>
        </TouchableOpacity>
      </View>

      {/* Status Filter */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterContainer}
        contentContainerStyle={styles.filterContent}
      >
        {statuses.map((status) => (
          <TouchableOpacity
            key={status}
            style={[
              styles.filterButton,
              {
                backgroundColor:
                  selectedStatus === status
                    ? theme.colors.primary
                    : theme.colors.card,
                borderColor: theme.colors.primary,
              },
            ]}
            onPress={() => setSelectedStatus(status)}
          >
            <Text
              style={[
                styles.filterText,
                {
                  color:
                    selectedStatus === status
                      ? theme.colors.background
                      : theme.colors.text,
                  fontWeight: selectedStatus === status ? '700' : '500',
                },
              ]}
            >
              {status}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Stats */}
      <View style={[styles.statsContainer, { backgroundColor: theme.colors.card }]}>
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: theme.colors.primary }]}>
            {filteredReturns.length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Total Returns
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: theme.colors.text }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: theme.colors.primary }]}>
            AED {totalAmount.toFixed(2)}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Total Amount
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: theme.colors.text }]} />
        <View style={styles.statItem}>
          <Text
            style={[
              styles.statValue,
              { color: getStatusColor('PENDING') },
            ]}
          >
            {returns.filter((r) => r.status === 'PENDING').length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Pending
          </Text>
        </View>
      </View>

      {/* Returns List */}
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        style={styles.listContainer}
      >
        {filteredReturns.length === 0 ? (
          <View style={styles.emptyState}>
            <MaterialIcons
              name="undo"
              size={48}
              color={theme.colors.text}
              style={{ opacity: 0.5 }}
            />
            <Text style={[styles.emptyText, { color: theme.colors.text }]}>
              No returns found
            </Text>
          </View>
        ) : (
          filteredReturns.map((returnItem) => (
            <View
              key={returnItem.id}
              style={[
                styles.returnCard,
                {
                  backgroundColor: theme.colors.card,
                  borderLeftColor: getStatusColor(returnItem.status),
                },
              ]}
            >
              {/* Header */}
              <View style={styles.cardHeader}>
                <View>
                  <Text style={[styles.returnNumber, { color: theme.colors.text }]}>
                    {returnItem.returnNumber}
                  </Text>
                  <Text style={[styles.customerName, { color: theme.colors.text }]}>
                    {returnItem.customerName}
                  </Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    { backgroundColor: getStatusColor(returnItem.status) },
                  ]}
                >
                  <Text style={styles.statusText}>{returnItem.status}</Text>
                </View>
              </View>

              {/* Details */}
              <View style={styles.details}>
                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="info"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {returnItem.reason}
                  </Text>
                </View>

                {returnItem.itemCount != null && <View style={styles.detailRow}>
                  <MaterialIcons
                    name="inventory"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {returnItem.itemCount} items
                  </Text>
                </View>}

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
                    AED {returnItem.amount.toFixed(2)}
                  </Text>
                </View>

                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="event"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {new Date(returnItem.returnDate).toLocaleDateString()}
                  </Text>
                </View>

                {returnItem.notes && (
                  <View style={styles.detailRow}>
                    <MaterialIcons
                      name="note"
                      size={16}
                      color={theme.colors.primary}
                    />
                    <Text style={[styles.detailText, { color: theme.colors.text }]}>
                      {returnItem.notes}
                    </Text>
                  </View>
                )}
              </View>

              {/* Actions */}
              {canApprove && returnItem.status === 'PENDING' && (
                <View style={styles.actions}>
                  <TouchableOpacity
                    style={[styles.actionBtn, { backgroundColor: tone.accentSoft }]}
                    onPress={() => handleUpdateStatus(returnItem, 'APPROVED')}
                  >
                    <MaterialIcons
                      name="check-circle"
                      size={16}
                      color={theme.colors.primary}
                    />
                    <Text style={[styles.actionText, { color: theme.colors.primary }]}>
                      Approve
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionBtn, { backgroundColor: tone.dangerSoft }]}
                    onPress={() => handleUpdateStatus(returnItem, 'REJECTED')}
                  >
                    <MaterialIcons
                      name="cancel"
                      size={16}
                      color={tone.danger}
                    />
                    <Text style={[styles.actionText, { color: tone.danger }]}>
                      Reject
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {returnItem.status === 'APPROVED' && (
                <View style={styles.actions}>
                  <Text style={[styles.actionText, { color: theme.colors.primary }]}>
                    Approved - awaiting depot inspection (stock is restored only after inspection)
                  </Text>
                </View>
              )}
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
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '700',
    marginBottom: 4,
  },
  headerSubtitle: {
    fontSize: 14,
    opacity: 0.8,
  },
  newReturnButton: {
    marginTop: 12,
    height: 38,
    borderRadius: 8,
    backgroundColor: tone.surface,
    paddingHorizontal: 12,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  newReturnText: {
    fontSize: 13,
    fontWeight: '800',
  },
  filterContainer: {
    flexGrow: 0, // the row of filters must not take the height of the list
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: tone.raised,
  },
  filterContent: {
    paddingHorizontal: 8,
    gap: 8,
  },
  filterButton: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1.5,
  },
  filterText: {
    fontSize: 13,
  },
  statsContainer: {
    flexDirection: 'row',
    paddingVertical: 12,
    marginHorizontal: 12,
    marginVertical: 8,
    borderRadius: 12,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statValue: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 11,
  },
  statDivider: {
    width: 1,
    height: 40,
    opacity: 0.3,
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
  returnCard: {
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
  returnNumber: {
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
  actions: {
    flexDirection: 'row',
    gap: 8,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 8,
    gap: 6,
  },
  actionText: {
    fontSize: 12,
    fontWeight: '600',
  },
}));
