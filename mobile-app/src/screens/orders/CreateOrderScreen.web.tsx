import React, { useState, useEffect } from 'react';
import { quickSearch } from '../../services/quickSearch';
import {
  View, Text, StyleSheet, TouchableOpacity, SafeAreaView,
  ScrollView, TextInput, FlatList, Alert, ActivityIndicator,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import { customersAPI, productsAPI, ordersAPI } from '../../services/api';
import { calculateInvoice, getVatRate } from '../../utils/vatCalculator';
import { useAuth } from '../../contexts/AuthContext';
import { themed, tone } from '../../theme';

export default function CreateOrderScreen() {
  const navigation = useNavigation();
  const route = useRoute<any>();
  const { user } = useAuth();
  const isSalesmanUser = String(user?.role || '').toUpperCase() === 'SALESMAN';
  const preselectedCustomer = route.params?.customer;

  const [step, setStep] = useState<'customer' | 'products' | 'review'>(
    preselectedCustomer ? 'products' : 'customer'
  );
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<any | null>(
    preselectedCustomer || null
  );
  const [searchCustomer, setSearchCustomer] = useState('');
  const [searchProduct, setSearchProduct] = useState('');
  const [cart, setCart] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (step === 'customer') {
      loadCustomers();
    } else if (step === 'products') {
      loadProducts();
    }
  }, [step]);

  const loadCustomers = async () => {
    try {
      setLoading(true);
      const response = await customersAPI.getAll();
      setCustomers(response.data || response || []);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  const loadProducts = async () => {
    try {
      setLoading(true);
      const response = await productsAPI.getAll();
      setProducts(response.data || response || []);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  const getAvailableStock = (product: any) => {
    if (isSalesmanUser) {
      return Math.max(0, Number(product.vanStockQuantity ?? 0));
    }
    return Math.max(0, Number(product.vanStockQuantity ?? product.stockQuantity ?? 0));
  };

  const addToCart = (product: any) => {
    const available = getAvailableStock(product);
    const currentQty = cart.find((item) => item.productId === product.id)?.quantity || 0;
    if (currentQty + 1 > available) {
      Alert.alert(
        'Stock unavailable',
        available <= 0
          ? (isSalesmanUser ? 'This product is out of stock on your van.' : 'This product is out of stock.')
          : `Only ${available} unit(s) are available in ${isSalesmanUser ? 'van stock' : 'stock'}.`
      );
      return;
    }
    const vatClass = product.vatClass || product.vat_class || 'STANDARD5';
    const vatRate = getVatRate(vatClass, product.vatRate);
    setCart((prev) => {
      const existing = prev.find((item) => item.productId === product.id);
      if (existing) {
        return prev.map((item) =>
          item.productId === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          name: product.name,
          sku: product.sku,
          price: Number(product.salePrice ?? product.price ?? 0),
          quantity: 1,
          vatClass,
          vatRate: vatRate * 100,
        },
      ];
    });
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.productId !== productId));
  };

  const filteredCustomers = quickSearch(customers, searchCustomer);

  const filteredProducts = quickSearch(products, searchProduct);

  const calculatedInvoice = calculateInvoice(
    cart.map(i => ({
      quantity: i.quantity,
      unitPrice: i.price,
      discount: 0,
      vatClass: i.vatClass || 'STANDARD5',
      vatPercentage: i.vatRate,
    }))
  );

  const cartTotal = calculatedInvoice.grandTotal;

  const handleSubmitOrder = async () => {
    if (!selectedCustomer) {
      Alert.alert('Error', 'No customer selected');
      return;
    }
    if (cart.length === 0) {
      Alert.alert('Error', 'Cart is empty');
      return;
    }
    for (const item of cart) {
      const product = products.find((p) => p.id === item.productId);
      if (product) {
        const available = getAvailableStock(product);
        if (item.quantity > available) {
          Alert.alert(
            'Stock unavailable',
            `${item.name}: requested ${item.quantity}, but only ${available} unit(s) available in ${isSalesmanUser ? 'van stock' : 'stock'}.`
          );
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      await ordersAPI.create({
        customer_id: selectedCustomer.id,
        order_items: cart.map((item) => ({
          product_id: item.productId,
          quantity: item.quantity,
          unit_price: item.price,
          vat_rate: item.vatRate ?? 5,
        })),
        total_amount: cartTotal,
        status: 'CONFIRMED',
      });

      Alert.alert('Order Created', 'Order has been created successfully.', [
        { text: 'OK', onPress: () => navigation.goBack() }
      ]);
    } catch (error: any) {
      Alert.alert('Error', error?.message || 'Failed to create order');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Create Order (Web)</Text>
        <View style={{ width: 40 }} />
      </View>

      <View style={styles.steps}>
         <Text style={{ textAlign: 'center', color: tone.textMuted }}>
           Step: {step === 'customer' ? 'Select Customer' : step === 'products' ? 'Add Products' : 'Review'}
         </Text>
      </View>

      {step === 'customer' ? (
        <View style={{ flex: 1, padding: 16 }}>
           <TextInput
             placeholder="Search customer..."
             value={searchCustomer}
             onChangeText={setSearchCustomer}
             style={styles.searchInput}
           />
           <FlatList
             data={filteredCustomers}
             keyExtractor={(item) => item.id}
             renderItem={({ item }) => (
               <TouchableOpacity style={styles.itemCard} onPress={() => { setSelectedCustomer(item); setStep('products'); }}>
                 <Text style={styles.itemName}>{item.name}</Text>
                 <Text style={styles.itemSub}>{item.email}</Text>
               </TouchableOpacity>
             )}
           />
        </View>
      ) : step === 'products' ? (
        <View style={{ flex: 1, padding: 16 }}>
           <TextInput
             placeholder="Search products..."
             value={searchProduct}
             onChangeText={setSearchProduct}
             style={styles.searchInput}
           />
           <FlatList
             data={filteredProducts}
             keyExtractor={(item) => item.id}
             renderItem={({ item }) => (
               <View style={styles.itemCard}>
                 <View style={{ flex: 1 }}>
                    <Text style={styles.itemName}>{item.name}</Text>
                    <Text style={styles.itemSub}>SKU: {item.sku} | Price: AED {Number(item.salePrice ?? item.price ?? 0).toFixed(2)} | Stock: {getAvailableStock(item)}</Text>
                 </View>
                 <TouchableOpacity onPress={() => addToCart(item)} style={styles.addBtn}>
                    <Text style={{ color: tone.onAccent }}>Add</Text>
                 </TouchableOpacity>
               </View>
             )}
           />
           {cart.length > 0 && (
             <TouchableOpacity style={styles.ctaBtn} onPress={() => setStep('review')}>
                <Text style={styles.ctaBtnText}>Review {cart.length} Items</Text>
             </TouchableOpacity>
           )}
        </View>
      ) : (
        <View style={{ flex: 1, padding: 16 }}>
           <Text style={styles.sectionTitle}>Summary for {selectedCustomer?.name}</Text>
           <ScrollView>
             {cart.map((item) => (
               <View key={item.productId} style={styles.itemCard}>
                  <Text style={{ flex: 1, color: tone.text }}>{item.name} x {item.quantity}</Text>
                  <Text style={{ color: tone.text }}>AED {item.price * item.quantity}</Text>
               </View>
             ))}
           </ScrollView>
           <TouchableOpacity
             style={[styles.ctaBtn, { backgroundColor: tone.success }, submitting && { opacity: 0.6 }]}
             onPress={handleSubmitOrder}
             disabled={submitting}
           >
              {submitting ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.ctaBtnText}>Complete Order</Text>}
           </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: tone.header, borderBottomColor: tone.header  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: tone.onHeader  },
  steps: { padding: 12, borderBottomWidth: 1, borderBottomColor: tone.border },
  searchInput: { backgroundColor: tone.surface, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: tone.borderStrong, marginBottom: 16 },
  itemCard: { flexDirection: 'row', alignItems: 'center', padding: 16, backgroundColor: tone.surface, borderRadius: 12, marginBottom: 8, shadowColor: '#000', shadowOpacity: 0.05, elevation: 1 },
  itemName: { color: tone.text, fontSize: 16, fontWeight: '600' },
  itemSub: { fontSize: 14, color: tone.textMuted, marginTop: 2 },
  addBtn: { backgroundColor: tone.accent, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 6 },
  ctaBtn: { backgroundColor: tone.accent, padding: 16, borderRadius: 12, alignItems: 'center', marginTop: 12 },
  ctaBtnText: { color: tone.onAccent, fontSize: 16, fontWeight: '700' },
  sectionTitle: { color: tone.text, fontSize: 18, fontWeight: '700', marginBottom: 16 }
}));
