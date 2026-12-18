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
import { apiClient } from '../../services/api';
import { loadDocumentSnapshot } from '../../services/document/documentOutputService';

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
  const route = useRoute();
  const navigation = useNavigation<any>();
  const { orderId } = route.params as { orderId: string };

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    loadOrderDetails();
  }, [orderId]);

  const loadOrderDetails = async () => {
    try {
      setLoading(true);
      const response = await apiClient.request(`/orders/${orderId}`);
      const orderData = response.data || response;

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
        subtotal: orderData.subtotal || 0,
        discount: orderData.discount || 0,
        tax: orderData.tax || 0,
        totalAmount: orderData.totalAmount || 0,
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
        return '#ffa500';
      case 'CONFIRMED':
        return '#3b82f6';
      case 'SHIPPED':
        return '#9333ea';
      case 'DELIVERED':
        return '#51cf66';
      case 'CANCELLED':
        return '#ff6b6b';
      default:
        return '#999';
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
      Alert.alert('Error', 'Failed to update order status');
    } finally {
      setUpdating(false);
    }
  };

  const handleAddItem = async () => {
    Alert.prompt(
      'Add Product',
      'Enter product ID and quantity (format: productId,quantity):',
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Add',
          onPress: async (input) => {
            if (!input) return;

            const [productId, quantityStr] = input.split(',');
            const quantity = parseInt(quantityStr, 10);

            if (!productId || !quantity) {
              Alert.alert('Error', 'Invalid format');
              return;
            }

            try {
              setUpdating(true);
              await apiClient.request(`/orders/${order?.id}/items`, {
                method: 'POST',
                body: JSON.stringify({
                  productId: productId.trim(),
                  quantity,
                }),
              });

              Alert.alert('Success', 'Item added to order');
              loadOrderDetails();
            } catch (error) {
              Alert.alert('Error', 'Failed to add item');
            } finally {
              setUpdating(false);
            }
          },
        },
      ],
      'plain-text'
    );
  };

  const handleRemoveItem = async (itemId: string) => {
    if (!order) return;

    Alert.alert('Remove Item', 'Are you sure you want to remove this item?', [
      {
        text: 'Cancel',
        style: 'cancel',
      },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            setUpdating(true);
            await apiClient.request(`/orders/${order.id}/items/${itemId}`, {
              method: 'DELETE',
            });

            Alert.alert('Success', 'Item removed from order');
            loadOrderDetails();
          } catch (error) {
            Alert.alert('Error', 'Failed to remove item');
          } finally {
            setUpdating(false);
          }
        },
      },
    ]);
  };

  const handleGenerateInvoice = async () => {
    if (!order) return;

    try {
      setUpdating(true);
      const response = await apiClient.request(`/orders/${order.id}/invoice`, {
        method: 'POST',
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
      const snapshot = await loadDocumentSnapshot(order.id);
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

  const statusOptions = ['PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED']
    .filter((s) => s !== order.status)
    .map((status) => ({
      text: status,
      onPress: () => handleUpdateStatus(status),
    }));

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <ScrollView>
        {/* Header */}
        <View style={[styles.header, { backgroundColor: theme.colors.primary }]}>
          <Text style={[styles.orderNumber, { color: theme.colors.background }]}>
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
            <TouchableOpacity
              onPress={handleAddItem}
              disabled={updating}
              style={[styles.addButton, { backgroundColor: theme.colors.primary }]}
            >
              <MaterialIcons name="add" size={18} color="#fff" />
            </TouchableOpacity>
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
                  { backgroundColor: 'rgba(0,0,0,0.02)' },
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
                  <TouchableOpacity
                    onPress={() => handleRemoveItem(item.id)}
                    disabled={updating}
                  >
                    <MaterialIcons
                      name="delete"
                      size={20}
                      color="#ff6b6b"
                    />
                  </TouchableOpacity>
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
              <Text style={[styles.summaryValue, { color: '#ff6b6b' }]}>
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
                    order.paymentStatus === 'PAID' ? '#e7f5ff' : '#fff3e0',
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
                    : '#ffa500'
                }
              />
              <Text
                style={[
                  styles.paymentStatusText,
                  {
                    color:
                      order.paymentStatus === 'PAID'
                        ? theme.colors.primary
                        : '#ffa500',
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
          {order.status !== 'DELIVERED' && order.status !== 'CANCELLED' && (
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
                <ActivityIndicator color="#fff" />
              ) : (
                <>
                  <MaterialIcons name="edit" size={20} color="#fff" />
                  <Text style={styles.buttonText}>Update Status</Text>
                </>
              )}
            </TouchableOpacity>
          )}

          <TouchableOpacity
              style={[styles.actionButton, { backgroundColor: '#10B981' }]}
              onPress={handleGenerateInvoice}
              disabled={updating}
          >
              {updating ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <>
                  <MaterialIcons name="receipt" size={20} color="#fff" />
                  <Text style={styles.buttonText}>Generate Invoice</Text>
                </>
              )}
          </TouchableOpacity>

          <TouchableOpacity
              style={[styles.actionButton, { backgroundColor: '#0F766E' }]}
              onPress={handleDocumentPreview}
              disabled={updating}
          >
              {updating ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <>
                  <MaterialIcons name="picture-as-pdf" size={20} color="#fff" />
                  <Text style={styles.buttonText}>Preview / Share PDF</Text>
                </>
              )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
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
    color: '#fff',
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
    borderBottomColor: 'rgba(0,0,0,0.1)',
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
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
});
