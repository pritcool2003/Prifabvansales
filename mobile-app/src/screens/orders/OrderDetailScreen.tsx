import React, { useEffect, useState } from 'react';
import {
  View,
  ScrollView,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  StyleSheet,
  FlatList,
} from 'react-native';
import { useTheme, useRoute, useNavigation } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import { useAuth } from '../../contexts/AuthContext';
import { apiClient } from '../../services/api';
import { fieldDataSource } from '../../services/fieldDataSource';
import { loadDocumentSnapshot } from '../../services/document/documentOutputService';
import { themed, tone } from '../../theme';

interface OrderItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  price: number;
  subtotal: number;
  sku?: string;
}

interface OrderDetail {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  status: 'PENDING' | 'CONFIRMED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED';
  items: OrderItem[];
  subtotal: number;
  discount: number;
  tax: number;
  totalAmount: number;
  orderDate: string;
  deliveryDate?: string;
  notes?: string;
  paymentStatus?: 'PENDING' | 'PARTIAL' | 'PAID';
}

export const OrderDetailScreen = () => {
  const theme = useTheme();
  const { user } = useAuth();
  const route = useRoute();
  const navigation = useNavigation<any>();
  const { orderId, localId } = route.params as { orderId: string; localId?: string };

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [invoice, setInvoice] = useState<any>(null);

  useEffect(() => {
    loadOrderDetails();
  }, [orderId]);

  const loadOrderDetails = async () => {
    try {
      setLoading(true);
      // an order on this phone has a local id; the server knows it by its server id, or not at all until it has synced
      let orderData: any = null;
      if (orderId) {
        try { const response = await apiClient.request(`/orders/${orderId}`); orderData = response.data || response; } catch (error) { if (!localId) throw error; }
      }
      if (!orderData && localId) orderData = await fieldDataSource.getLocalOrder(localId);
      if (!orderData) {
        setOrder(null);
        setInvoice(null);
        return;
      }
      setInvoice(orderData?.invoices?.find((i: any) => i.status !== 'CANCELLED') || null);

      const processedOrder: OrderDetail = {
        id: orderData.id,
        orderNumber: orderData.orderNumber || `ORD-${orderData.id?.slice(0, 8)}`,
        customerId: orderData.customerId,
        customerName: orderData.customer?.name || orderData.customerName || 'Unknown',
        customerPhone: orderData.customer?.phone || orderData.customerPhone,
        customerEmail: orderData.customer?.email || orderData.customerEmail,
        status: orderData.status || 'PENDING',
        items: (orderData.items || []).map((item: any) => ({
          id: item.id,
          productId: item.productId,
          productName: item.product?.name || item.productName || 'Unknown',
          quantity: item.quantity || 0,
          price: Number(item.price ?? item.unitPrice ?? item.unit_price ?? 0),
          subtotal: Number(item.totalPrice ?? item.total_price ?? ((item.quantity || 0) * Number(item.price ?? item.unitPrice ?? 0))),
          sku: item.product?.sku || item.sku,
        })),
        // money arrives as text from the server; toFixed on text stopped this screen from opening
        subtotal: Number(orderData.subtotal ?? orderData.totalAmount ?? 0),
        discount: Number(orderData.discount ?? orderData.totalDiscountAmount ?? 0),
        tax: Number(orderData.tax || 0),
        totalAmount: Number(orderData.totalAmount || 0),
        orderDate: orderData.orderDate,
        deliveryDate: orderData.deliveryDate,
        notes: orderData.notes,
        paymentStatus: orderData.paymentStatus || 'PENDING',
      };

      setOrder(processedOrder);
    } catch (error) {
      console.error('Error loading order details:', error);
      Alert.alert('Error', 'Failed to load order details');
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'PENDING':
        return tone.warning;
      case 'CONFIRMED':
        return tone.accent;
      case 'SHIPPED':
        return tone.special;
      case 'DELIVERED':
        return tone.success;
      case 'CANCELLED':
        return tone.danger;
      default:
        return tone.neutral;
    }
  };

  const handleUpdateStatus = async (newStatus: string) => {
    if (!order) return;

    try {
      setUpdating(true);
      await apiClient.request(`/orders/${order.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus }),
      });

      Alert.alert('Success', `Order status updated to ${newStatus}`);
      loadOrderDetails();
    } catch (error) {
      Alert.alert('Error', (error as any)?.message || 'Failed to update order status');
    } finally {
      setUpdating(false);
    }
  };

  const handleGenerateInvoice = async () => {
    if (!order) return;

    try {
      setUpdating(true);
      const response = await apiClient.request('/invoices/from-order', {
        method: 'POST',
        body: JSON.stringify({ order_id: order.id }),
      });
      const invoice = response.data || response;

      if (!invoice) {
        throw new Error('Invoice generation returned empty response');
      }

      navigation.navigate('InvoiceDetails', { invoice });
    } catch (error: any) {
      Alert.alert('Error', error?.message || 'Failed to generate invoice');
    } finally {
      setUpdating(false);
    }
  };

  const handleDocumentPreview = async () => {
    if (!order) return;
    try {
      setUpdating(true);
      const snapshot = (await loadDocumentSnapshot(order.id)) || (localId ? await loadDocumentSnapshot(localId) : null);
      if (snapshot) {
        navigation.navigate('PrintPreview', {
          kind: 'orders',
          id: order.id,
          format: 'a4',
          documentSnapshot: snapshot,
        });
        return;
      }
      Alert.alert(
        'Preview unavailable offline',
        'No saved document snapshot for this order. Open an invoice after sync, or create the order again to capture a snapshot.'
      );
    } finally {
      setUpdating(false);
    }
  };

  if (loading) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  if (!order) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <Text style={[styles.errorText, { color: theme.colors.text }]}>
          Order not found
        </Text>
      </View>
    );
  }

  // what the server allows from here; invoices are raised by the office
  const isOffice = ['ADMIN', 'ACCOUNTANT'].includes(String(user?.role || '').toUpperCase());
  const statusOptions = (order.status === 'PENDING' ? ['CONFIRMED', 'CANCELLED'] : order.status === 'CONFIRMED' ? ['CANCELLED'] : [])
    .map((status) => ({
      text: status,
      onPress: () => handleUpdateStatus(status),
    }));

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <ScrollView>
        {/* Header */}
        <View style={[styles.header, { backgroundColor: tone.header }]}>
          <Text style={[styles.orderNumber, { color: tone.onHeader }]}>
            {order.orderNumber}
          </Text>
          <View
            style={[
              styles.statusBadge,
              { backgroundColor: getStatusColor(order.status) },
            ]}
          >
            <Text style={styles.statusText}>{order.status}</Text>
          </View>
        </View>

        {/* Customer Info */}
        <View style={[styles.card, { backgroundColor: theme.colors.card }]}>
          <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
            Customer Information
          </Text>

          <View style={styles.infoRow}>
            <MaterialIcons
              name="person"
              size={20}
              color={theme.colors.primary}
            />
            <View style={styles.infoContent}>
              <Text style={[styles.infoLabel, { color: theme.colors.text }]}>
                Name
              </Text>
              <Text style={[styles.infoValue, { color: theme.colors.text }]}>
                {order.customerName}
              </Text>
            </View>
          </View>

          {order.customerPhone && (
            <View style={styles.infoRow}>
              <MaterialIcons
                name="phone"
                size={20}
                color={theme.colors.primary}
              />
              <View style={styles.infoContent}>
                <Text style={[styles.infoLabel, { color: theme.colors.text }]}>
                  Phone
                </Text>
                <Text style={[styles.infoValue, { color: theme.colors.text }]}>
                  {order.customerPhone}
                </Text>
              </View>
            </View>
          )}

          {order.customerEmail && (
            <View style={styles.infoRow}>
              <MaterialIcons
                name="email"
                size={20}
                color={theme.colors.primary}
              />
              <View style={styles.infoContent}>
                <Text style={[styles.infoLabel, { color: theme.colors.text }]}>
                  Email
                </Text>
                <Text style={[styles.infoValue, { color: theme.colors.text }]}>
                  {order.customerEmail}
                </Text>
              </View>
            </View>
          )}
        </View>

        {/* Order Items */}
        <View style={[styles.card, { backgroundColor: theme.colors.card }]}>
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
              Order Items ({order.items.length})
            </Text>
          </View>

          {order.items.length === 0 ? (
            <Text style={[styles.emptyText, { color: theme.colors.text }]}>
              No items in this order
            </Text>
          ) : (
            order.items.map((item) => (
              <View
                key={item.id}
                style={[
                  styles.itemCard,
                  { backgroundColor: tone.raised },
                ]}
              >
                <View style={styles.itemHeader}>
                  <View style={styles.itemInfo}>
                    <Text style={[styles.itemName, { color: theme.colors.text }]}>
                      {item.productName}
                    </Text>
                    {item.sku && (
                      <Text style={[styles.itemSKU, { color: theme.colors.text }]}>
                        SKU: {item.sku}
                      </Text>
                    )}
                  </View>
                </View>

                <View style={styles.itemDetails}>
                  <View style={styles.itemDetail}>
                    <Text style={[styles.itemLabel, { color: theme.colors.text }]}>
                      Qty
                    </Text>
                    <Text style={[styles.itemValue, { color: theme.colors.primary }]}>
                      {item.quantity}
                    </Text>
                  </View>
                  <View style={styles.itemDetail}>
                    <Text style={[styles.itemLabel, { color: theme.colors.text }]}>
                      Price
                    </Text>
                    <Text style={[styles.itemValue, { color: theme.colors.text }]}>
                      AED {item.price.toFixed(2)}
                    </Text>
                  </View>
                  <View style={[styles.itemDetail, { flex: 1.2 }]}>
                    <Text style={[styles.itemLabel, { color: theme.colors.text }]}>
                      Subtotal
                    </Text>
                    <Text style={[styles.itemValue, { color: theme.colors.primary }]}>
                      AED {item.subtotal.toFixed(2)}
                    </Text>
                  </View>
                </View>
              </View>
            ))
          )}
        </View>

        {/* Order Summary */}
        <View style={[styles.card, { backgroundColor: theme.colors.card }]}>
          <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
            Order Summary
          </Text>

          <View style={styles.summaryRow}>
            <Text style={[styles.summaryLabel, { color: theme.colors.text }]}>
              Subtotal
            </Text>
            <Text style={[styles.summaryValue, { color: theme.colors.text }]}>
              AED {order.subtotal.toFixed(2)}
            </Text>
          </View>

          {order.discount > 0 && (
            <View style={styles.summaryRow}>
              <Text style={[styles.summaryLabel, { color: theme.colors.text }]}>
                Discount
              </Text>
              <Text style={[styles.summaryValue, { color: tone.danger }]}>
                -AED {order.discount.toFixed(2)}
              </Text>
            </View>
          )}

          {order.tax > 0 && (
            <View style={styles.summaryRow}>
              <Text style={[styles.summaryLabel, { color: theme.colors.text }]}>
                Tax (5%)
              </Text>
              <Text style={[styles.summaryValue, { color: theme.colors.text }]}>
                AED {order.tax.toFixed(2)}
              </Text>
            </View>
          )}

          <View
            style={[
              styles.summaryRow,
              styles.totalRow,
              { borderTopColor: theme.colors.text },
            ]}
          >
            <Text style={[styles.totalLabel, { color: theme.colors.text }]}>
              Total Amount
            </Text>
            <Text style={[styles.totalValue, { color: theme.colors.primary }]}>
              AED {order.totalAmount.toFixed(2)}
            </Text>
          </View>

          {order.paymentStatus && (
            <View
              style={[
                styles.paymentStatus,
                {
                  backgroundColor:
                    order.paymentStatus === 'PAID' ? tone.accentSoft : tone.warningSoft,
                },
              ]}
            >
              <MaterialIcons
                name={
                  order.paymentStatus === 'PAID'
                    ? 'check-circle'
                    : 'schedule'
                }
                size={16}
                color={
                  order.paymentStatus === 'PAID'
                    ? theme.colors.primary
                    : tone.warning
                }
              />
              <Text
                style={[
                  styles.paymentStatusText,
                  {
                    color:
                      order.paymentStatus === 'PAID'
                        ? theme.colors.primary
                        : tone.warning,
                  },
                ]}
              >
                Payment: {order.paymentStatus}
              </Text>
            </View>
          )}
        </View>

        {/* Order Details */}
        <View style={[styles.card, { backgroundColor: theme.colors.card }]}>
          <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
            Order Details
          </Text>

          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: theme.colors.text }]}>
              Order Date
            </Text>
            <Text style={[styles.detailValue, { color: theme.colors.text }]}>
              {new Date(order.orderDate).toLocaleDateString()}
            </Text>
          </View>

          {order.deliveryDate && (
            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: theme.colors.text }]}>
                Delivery Date
              </Text>
              <Text style={[styles.detailValue, { color: theme.colors.text }]}>
                {new Date(order.deliveryDate).toLocaleDateString()}
              </Text>
            </View>
          )}

          {order.notes && (
            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: theme.colors.text }]}>
                Notes
              </Text>
              <Text style={[styles.detailValue, { color: theme.colors.text }]}>
                {order.notes}
              </Text>
            </View>
          )}
        </View>

        {/* Actions */}
        <View style={styles.actions}>
          {statusOptions.length > 0 && !!orderId && (
            <TouchableOpacity
              style={[styles.actionButton, { backgroundColor: theme.colors.primary, marginBottom: 12 }]}
              onPress={() => {
                Alert.alert('Update Status', 'Select new status:', [
                  ...statusOptions,
                  {
                    text: 'Cancel',
                    style: 'cancel',
                  },
                ]);
              }}
              disabled={updating}
            >
              {updating ? (
                <ActivityIndicator color={tone.onAccent} />
              ) : (
                <>
                  <MaterialIcons name="edit" size={20} color={tone.onAccent} />
                  <Text style={styles.buttonText}>Update Status</Text>
                </>
              )}
            </TouchableOpacity>
          )}

          {invoice && <TouchableOpacity style={[styles.actionButton, { backgroundColor: tone.success, marginBottom: 12 }]} onPress={() => navigation.navigate('InvoiceDetails', { invoice })}>
            <MaterialIcons name="receipt" size={20} color={tone.onAccent} />
            <Text style={styles.buttonText}>View invoice {invoice.invoiceNo}</Text>
          </TouchableOpacity>}

          {isOffice && !invoice && <TouchableOpacity
              style={[styles.actionButton, { backgroundColor: tone.success }]}
              onPress={handleGenerateInvoice}
              disabled={updating}
          >
              {updating ? (
                <ActivityIndicator color={tone.onAccent} />
              ) : (
                <>
                  <MaterialIcons name="receipt" size={20} color={tone.onAccent} />
                  <Text style={styles.buttonText}>Generate Invoice</Text>
                </>
              )}
          </TouchableOpacity>}

          <TouchableOpacity
              style={[styles.actionButton, { backgroundColor: tone.accent }]}
              onPress={handleDocumentPreview}
              disabled={updating}
          >
              {updating ? (
                <ActivityIndicator color={tone.onAccent} />
              ) : (
                <>
                  <MaterialIcons name="picture-as-pdf" size={20} color={tone.onAccent} />
                  <Text style={styles.buttonText}>Preview / Share PDF</Text>
                </>
              )}
          </TouchableOpacity>
        </View>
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
  orderNumber: {
    fontSize: 20,
    fontWeight: '700',
  },
  statusBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  statusText: {
    color: tone.onAccent,
    fontSize: 12,
    fontWeight: '600',
  },
  card: {
    marginHorizontal: 12,
    marginVertical: 8,
    padding: 16,
    borderRadius: 12,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  addButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    gap: 12,
  },
  infoContent: {
    flex: 1,
  },
  infoLabel: {
    fontSize: 12,
    opacity: 0.7,
    marginBottom: 2,
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '500',
  },
  itemCard: {
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  itemInfo: {
    flex: 1,
  },
  itemName: {
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 2,
  },
  itemSKU: {
    fontSize: 11,
    opacity: 0.6,
  },
  itemDetails: {
    flexDirection: 'row',
    gap: 8,
  },
  itemDetail: {
    flex: 1,
  },
  itemLabel: {
    fontSize: 11,
    marginBottom: 2,
  },
  itemValue: {
    fontSize: 13,
    fontWeight: '600',
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  summaryLabel: {
    fontSize: 14,
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: '500',
  },
  totalRow: {
    borderTopWidth: 1,
    marginTop: 8,
    paddingTop: 8,
  },
  totalLabel: {
    fontSize: 15,
    fontWeight: '700',
  },
  totalValue: {
    fontSize: 16,
    fontWeight: '700',
  },
  paymentStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    marginTop: 12,
    gap: 8,
  },
  paymentStatusText: {
    fontSize: 13,
    fontWeight: '500',
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: tone.border,
  },
  detailLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  detailValue: {
    fontSize: 13,
    textAlign: 'right',
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 16,
  },
  errorText: {
    fontSize: 16,
    textAlign: 'center',
    marginTop: 20,
  },
  actions: {
    paddingHorizontal: 12,
    paddingVertical: 20,
    gap: 12,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 8,
    gap: 8,
  },
  buttonText: {
    color: tone.onAccent,
    fontSize: 16,
    fontWeight: '600',
  },
}));
