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
  Modal,
  TextInput,
} from 'react-native';
import { useTheme } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import { apiClient } from '../../services/api';
import { SignatureModal } from '../../components/security/SignaturePad';
import { queueDeliverySignature } from '../../services/fieldKit';
import { themed, tone } from '../../theme';

interface DeliveryItem {
  id: string;
  deliveryNumber: string;
  orderId: string;
  customerId: string;
  customerName: string;
  status: 'PENDING' | 'IN_TRANSIT' | 'DELIVERED' | 'CANCELLED';
  deliveryDate?: string;
  deliveryAddress: string;
  itemCount: number;
  totalAmount: number;
  notes?: string;
}

export const DeliveriesScreen = () => {
  const theme = useTheme();
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');

  const statuses = ['ALL', 'PENDING', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED'];

  useEffect(() => {
    loadDeliveries();
  }, [selectedStatus]);

  const loadDeliveries = async () => {
    try {
      setLoading(true);
      const endpoint =
        selectedStatus === 'ALL'
          ? '/deliveries'
          : `/deliveries?status=${selectedStatus}`;

      const response = await apiClient.request(endpoint);
      const deliv = response.data || response || [];

      const processedDeliveries = deliv.map((item: any) => ({
        id: item.id,
        deliveryNumber: item.deliveryNumber || `DEL-${item.id?.slice(0, 8)}`,
        orderId: item.orderId,
        customerId: item.customerId,
        customerName: item.customer?.name || item.customerName || 'Unknown',
        status: item.status || 'PENDING',
        deliveryDate: item.deliveryDate,
        deliveryAddress: item.deliveryAddress || 'N/A',
        itemCount: item.deliveryItems?.length || 0,
        totalAmount: Number(item.totalAmount || 0), // the server sends money as text
        notes: item.notes,
      }));

      setDeliveries(processedDeliveries);
    } catch (error) {
      console.error('Error loading deliveries:', error);
      Alert.alert('Error', 'Failed to load deliveries');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadDeliveries();
    setRefreshing(false);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'PENDING':
        return tone.warning;
      case 'IN_TRANSIT':
        return tone.accent;
      case 'DELIVERED':
        return tone.success;
      case 'CANCELLED':
        return tone.danger;
      default:
        return tone.neutral;
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'PENDING':
        return 'schedule';
      case 'IN_TRANSIT':
        return 'local-shipping';
      case 'DELIVERED':
        return 'check-circle';
      case 'CANCELLED':
        return 'cancel';
      default:
        return 'help';
    }
  };

  const handleUpdateStatus = async (delivery: DeliveryItem) => {
    const statusOptions = statuses
      .filter((s) => s !== 'ALL' && s !== delivery.status)
      .map((status) => ({
        text: status,
        onPress: async () => {
          try {
            await apiClient.request(`/deliveries/${delivery.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ status }),
            });

            Alert.alert('Success', `Delivery status updated to ${status}`);
            loadDeliveries();
          } catch (error) {
            Alert.alert('Error', 'Failed to update delivery status');
          }
        },
      }));

    Alert.alert('Update Status', 'Select new status:', [
      ...statusOptions,
      {
        text: 'Cancel',
        style: 'cancel',
      },
    ]);
  };

  // Alert.prompt exists only on iOS, so the proof action did nothing on Android; an in-app dialog works on both platforms.
  const [proofFor, setProofFor] = useState<DeliveryItem | null>(null);
  const [signFor, setSignFor] = useState<any>(null);
  const [proofText, setProofText] = useState('');
  const [savingProof, setSavingProof] = useState(false);

  const handleAddProof = (delivery: DeliveryItem) => {
    setProofText('');
    setProofFor(delivery);
  };

  const saveProof = async () => {
    if (!proofFor) return;
    const note = proofText.trim();
    if (!note) {
      Alert.alert('Delivery Proof', 'Enter a note or reference for the delivery proof.');
      return;
    }
    setSavingProof(true);
    try {
      await apiClient.request(`/deliveries/${proofFor.id}/proof`, {
        method: 'POST',
        body: JSON.stringify({ proofNotes: note, proofDate: new Date().toISOString() }),
      });
      setProofFor(null);
      Alert.alert('Success', 'Delivery proof recorded');
      loadDeliveries();
    } catch (error: any) {
      Alert.alert('Error', error?.message || 'Failed to add delivery proof');
    } finally {
      setSavingProof(false);
    }
  };

  const filteredDeliveries =
    selectedStatus === 'ALL'
      ? deliveries
      : deliveries.filter((d) => d.status === selectedStatus);

  if (loading && deliveries.length === 0) {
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
        <Text style={[styles.headerTitle, { color: tone.onHeader }]}>
          Deliveries
        </Text>
        <Text style={[styles.headerSubtitle, { color: tone.onHeader }]}>
          {filteredDeliveries.length} deliveries
        </Text>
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
            {deliveries.length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>Total</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text
            style={[
              styles.statValue,
              { color: getStatusColor('PENDING') },
            ]}
          >
            {deliveries.filter((d) => d.status === 'PENDING').length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Pending
          </Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text
            style={[
              styles.statValue,
              { color: getStatusColor('IN_TRANSIT') },
            ]}
          >
            {deliveries.filter((d) => d.status === 'IN_TRANSIT').length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            In Transit
          </Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text
            style={[
              styles.statValue,
              { color: getStatusColor('DELIVERED') },
            ]}
          >
            {deliveries.filter((d) => d.status === 'DELIVERED').length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Delivered
          </Text>
        </View>
      </View>

      {/* Deliveries List */}
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        style={styles.listContainer}
      >
        {filteredDeliveries.length === 0 ? (
          <View style={styles.emptyState}>
            <MaterialIcons
              name="local-shipping"
              size={48}
              color={theme.colors.text}
              style={{ opacity: 0.5 }}
            />
            <Text style={[styles.emptyText, { color: theme.colors.text }]}>
              No deliveries found
            </Text>
          </View>
        ) : (
          filteredDeliveries.map((delivery) => (
            <View
              key={delivery.id}
              style={[
                styles.deliveryCard,
                {
                  backgroundColor: theme.colors.card,
                  borderLeftColor: getStatusColor(delivery.status),
                },
              ]}
            >
              {/* Header */}
              <View style={styles.cardHeader}>
                <View>
                  <Text
                    style={[styles.deliveryNumber, { color: theme.colors.text }]}
                  >
                    {delivery.deliveryNumber}
                  </Text>
                  <Text style={[styles.customerName, { color: theme.colors.text }]}>
                    {delivery.customerName}
                  </Text>
                </View>
                <View style={[styles.statusBadge, { backgroundColor: getStatusColor(delivery.status) }]}>
                  <MaterialIcons
                    name={getStatusIcon(delivery.status)}
                    size={14}
                    color={tone.onAccent}
                  />
                  <Text style={styles.statusText}>{delivery.status}</Text>
                </View>
              </View>

              {/* Details */}
              <View style={styles.details}>
                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="location-on"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {delivery.deliveryAddress}
                  </Text>
                </View>

                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="inventory"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {delivery.itemCount} items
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
                    AED {delivery.totalAmount.toFixed(2)}
                  </Text>
                </View>

                {delivery.notes && (
                  <View style={styles.detailRow}>
                    <MaterialIcons
                      name="note"
                      size={16}
                      color={theme.colors.primary}
                    />
                    <Text style={[styles.detailText, { color: theme.colors.text }]}>
                      {delivery.notes}
                    </Text>
                  </View>
                )}
              </View>

              {/* Actions */}
              <View style={styles.actions}>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: tone.accentSoft }]}
                  onPress={() => handleUpdateStatus(delivery)}
                >
                  <MaterialIcons
                    name="edit"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.actionText, { color: theme.colors.primary }]}>
                    Update
                  </Text>
                </TouchableOpacity>

                {delivery.status !== 'DELIVERED' && (
                  <TouchableOpacity
                    style={[styles.actionBtn, { backgroundColor: tone.accentSoft }]}
                    onPress={() => handleAddProof(delivery)}
                  >
                    <MaterialIcons
                      name="verified"
                      size={16}
                      color={theme.colors.primary}
                    />
                    <Text style={[styles.actionText, { color: theme.colors.primary }]}>
                      Proof
                    </Text>
                  </TouchableOpacity>
                )}

                {/* competitor coverage: customer e-signature on delivery (queued, works offline) */}
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: tone.specialSoft }]}
                  onPress={() => setSignFor(delivery)}
                  testID={`sign-${delivery.id}`}
                >
                  <MaterialIcons name="draw" size={16} color={tone.special} />
                  <Text style={[styles.actionText, { color: tone.special }]}>Sign</Text>
                </TouchableOpacity>

                {delivery.status === 'DELIVERED' && (
                  <View style={[styles.actionBtn, { backgroundColor: tone.accentSoft, opacity: 0.6 }]}>
                    <MaterialIcons
                      name="check-circle"
                      size={16}
                      color={theme.colors.primary}
                    />
                    <Text style={[styles.actionText, { color: theme.colors.primary }]}>
                      Complete
                    </Text>
                  </View>
                )}
              </View>
            </View>
          ))
        )}
      </ScrollView>

      <SignatureModal
        visible={signFor !== null}
        title={`Signature for ${signFor?.invoice_no || signFor?.invoiceNo || 'delivery'}`}
        onCancel={() => setSignFor(null)}
        onDone={async (sig) => {
          const target = signFor; setSignFor(null);
          if (!target) return;
          try { await queueDeliverySignature({ deliveryId: target.id, ...sig }); Alert.alert('Saved', 'The signature is saved and will sync automatically.'); }
          catch (error: any) { Alert.alert('Not saved', error?.message || 'Could not save the signature'); }
        }}
      />

      <Modal visible={proofFor !== null} transparent animationType="fade" onRequestClose={() => setProofFor(null)}>
        <View style={styles.proofBackdrop}>
          <View style={styles.proofCard} testID="delivery-proof-dialog">
            <Text style={styles.proofTitle}>Delivery Proof</Text>
            <Text style={styles.proofCopy}>Add notes/reference for delivery proof:</Text>
            <TextInput
              style={styles.proofInput}
              value={proofText}
              onChangeText={setProofText}
              placeholder="e.g. Received by store keeper, GRN 4471"
              multiline
              maxLength={1000}
              autoFocus
            />
            <View style={styles.proofActions}>
              <TouchableOpacity onPress={() => setProofFor(null)} disabled={savingProof} style={styles.proofButton}>
                <Text style={styles.proofCancel}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={saveProof} disabled={savingProof} style={[styles.proofButton, styles.proofSave]}>
                {savingProof ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.proofSaveText}>Save</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = themed(() => StyleSheet.create({
  proofBackdrop: { flex: 1, backgroundColor: tone.overlay, justifyContent: 'center', padding: 24 },
  proofCard: { backgroundColor: tone.surface, borderRadius: 10, padding: 18 },
  proofTitle: { fontSize: 17, fontWeight: '800', color: tone.text },
  proofCopy: { marginTop: 4, fontSize: 13, color: tone.textMuted },
  proofInput: { marginTop: 12, minHeight: 80, borderWidth: 1, borderColor: tone.borderStrong, borderRadius: 8, padding: 10, fontSize: 14, textAlignVertical: 'top' },
  proofActions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 14, gap: 10 },
  proofButton: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, minWidth: 80, alignItems: 'center' },
  proofSave: { backgroundColor: tone.accent },
  proofCancel: { color: tone.textSoft, fontWeight: '700' },
  proofSaveText: { color: tone.onAccent, fontWeight: '800' },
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
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 11,
  },
  statDivider: {
    width: 1,
    backgroundColor: tone.raised,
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
  deliveryCard: {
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
  deliveryNumber: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  customerName: {
    fontSize: 13,
    opacity: 0.7,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    gap: 4,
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
    flex: 1,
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
