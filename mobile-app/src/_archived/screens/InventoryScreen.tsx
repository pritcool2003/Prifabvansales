/**
 * @deprecated ARCHIVED 2026-08-03 (RC1 Phase 1)
 * Proven unused: zero imports, not in AppNavigator.
 * Duplicate of VanStockScreen; used AED  currency (incorrect for UAE AED).
 * Active van stock UX: screens/van-stock/VanStockScreen.tsx.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, SafeAreaView, ActivityIndicator } from 'react-native';
import { vanStockAPI } from '../../services/api';

export default function InventoryScreen() {
  const [inventory, setInventory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadInventory();
  }, []);

  const loadInventory = async () => {
    try {
      const data = await vanStockAPI.getAll();
      setInventory(data);
    } catch (error) {
      console.error('Failed to load inventory:', error);
    } finally {
      setLoading(false);
    }
  };

  const ProductCard = ({ item }: any) => (
    <View style={styles.card}>
      <View>
        <Text style={styles.name}>{item.product?.name || 'Unknown Product'}</Text>
        <Text style={styles.sku}>SKU: {item.product?.sku || 'N/A'}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={styles.stock}>{item.quantity} in stock</Text>
        <Text style={styles.price}>AED {item.product?.price || 0}</Text>
      </View>
    </View>
  );

  if (loading) {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color="#3B82F6" />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Van Stock</Text>
      </View>
      <FlatList
        data={inventory}
        renderItem={ProductCard}
        keyExtractor={i => i.id}
        contentContainerStyle={styles.list}
        refreshing={loading}
        onRefresh={loadInventory}
        ListEmptyComponent={
          <View style={{ padding: 20, alignItems: 'center' }}>
            <Text style={{ color: '#6B7280' }}>No items in van stock</Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  header: { paddingHorizontal: 16, paddingVertical: 16, backgroundColor: 'white', borderBottomWidth: 1, borderBottomColor: '#E5E7EB' },
  title: { fontSize: 28, fontWeight: 'bold' },
  list: { paddingHorizontal: 16, paddingVertical: 8 },
  card: { backgroundColor: 'white', borderRadius: 12, padding: 16, marginVertical: 8, flexDirection: 'row', justifyContent: 'space-between', elevation: 2 },
  name: { fontSize: 16, fontWeight: '600', marginBottom: 4 },
  sku: { fontSize: 12, color: '#6B7280' },
  stock: { fontSize: 12, color: '#6B7280', marginBottom: 4 },
  price: { fontSize: 16, fontWeight: '600', color: '#3B82F6' },
});
