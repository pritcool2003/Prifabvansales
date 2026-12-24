import { getServerCustomerId, requireServerCustomerId } from '../../services/customerIdentity'; import { t } from '../../i18n';
import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, SafeAreaView,
  ScrollView, TextInput, FlatList, Alert, ActivityIndicator,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import { creditAPI, customersAPI, productsAPI } from '../../services/api';
import { OrderRepository } from '../../repositories/OrderRepository';
import { ProductRepository } from '../../repositories/ProductRepository';
import { CustomerPricingRepository } from '../../repositories/CustomerPricingRepository';
import { syncEngine } from '../../services/syncEngine';
import { createClientRequestId } from '../../services/clientRequestId';
import { nextTemporaryDocumentNumber } from '../../services/offlineNumbers';
import { calculateInvoice, getVatRate } from '../../utils/vatCalculator';
import { buildInvoiceDocumentSnapshot } from '../../services/document/documentSnapshot';
import { saveDocumentSnapshot } from '../../services/document/documentOutputService';
import { PromotionEngine, PromotionEvaluationOutput } from '../../services/PromotionEngine';
import { useAuth } from '../../contexts/AuthContext';
import { deviceService } from '../../services/device'; import { RecommendedOrderBar, mergeSuggestedLines } from '../../components/orders/RecommendedOrderBar'; import { hasCreditApproval, creditApprovalPayload, setCreditApproval, clearCreditApproval } from '../../services/creditApproval'; import { ApprovalCodeModal } from '../../components/security/ApprovalCodeModal'; import { AiOrderModal } from '../../components/orders/AiOrderModal'; import { aiReady } from '../../services/aiAssist';

// Scanner UI module is loaded via DeviceService (never import expo-camera here).
let CameraView: any;
let useCameraPermissions: any = () => [{ granted: false } as any, async () => ({ granted: false })];

function ensureBarcodeScannerModule() {
  if (CameraView || Platform.OS === 'web') return;
  const mod = deviceService.getBarcodeScannerModule();
  if (mod) {
    CameraView = mod.CameraView;
    useCameraPermissions = mod.useCameraPermissions;
  }
}

interface CartItem {
  productId: string;
  productServerId?: string;
  name: string;
  sku: string;
  price: number;
  listPrice: number;
  quantity: number;
  vatRate: number;
  vatClass?: string;
}

interface Product {
  id: string;
  serverId?: string;
  name: string;
  sku: string;
  salePrice: number;
  price?: number;
  stockQuantity?: number;
  vatRate?: number;
  vatClass?: string;
  vat_class?: string;
  vanStockQuantity?: number;
}

interface Customer {
  id: string;
  name: string;
  email: string;
  credit_limit?: number;
  creditLimit?: number;
  current_balance?: number;
  currentBalance?: number;
  isBlocked?: boolean;
  status?: string;
  trn?: string;
}

export default function CreateOrderScreen() {
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const route = useRoute<any>();

  ensureBarcodeScannerModule();

  const preselectedCustomer: Customer | undefined = route.params?.customer;

  const [step, setStep] = useState<'customer' | 'products' | 'review'>(
    preselectedCustomer ? 'products' : 'customer'
  );
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(
    preselectedCustomer || null
  );
  const [cart, setCart] = useState<CartItem[]>([]); const [aiOrderOpen, setAiOrderOpen] = useState(false); const [aiOrderAvailable, setAiOrderAvailable] = useState(false); useEffect(() => { aiReady('ORDER_FROM_TEXT').then(setAiOrderAvailable).catch(() => setAiOrderAvailable(false)); }, []);
  const [searchCustomer, setSearchCustomer] = useState('');
  const [searchProduct, setSearchProduct] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notes, setNotes] = useState('');
  const [showScanner, setShowScanner] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [customerPricing, setCustomerPricing] = useState<Record<string, number>>({});
  const [customerLedger, setCustomerLedger] = useState<any>(null);

  useEffect(() => {
    if (step === 'customer') loadCustomers();
    if (step === 'products') loadProducts();
  }, [step]);

  useEffect(() => {
    const customerServerId = getServerCustomerId(selectedCustomer as any);
    if (!selectedCustomer?.id || !customerServerId) { setCustomerPricing({}); setCustomerLedger(null); return; }
    const pricingRepo = new CustomerPricingRepository();

    // 1. Primary Offline Lookup: Load directly from WatermelonDB SQLite database
    const loadOfflinePricing = async () => {
      try {
        // customer_pricing rows are keyed by the SERVER customer id
        setCustomerPricing(await pricingRepo.getPricingMapForCustomer(customerServerId));
      } catch (_err) {
        console.warn('Local customer pricing lookup fallback');
      }
    };

    loadOfflinePricing();

    // 2. Ledger lookup
    creditAPI.getLedger(customerServerId)
      .then(setCustomerLedger)
      .catch(() => setCustomerLedger(null));

    // 3. Secondary Online Enrichment if available
    creditAPI.getCustomerPricing(customerServerId)
      .then((rows: any[]) => {
        const pricing: Record<string, number> = {};
        rows.forEach((row) => {
          const productId = row.productId || row.product_id;
          const specialPrice = Number(row.specialPrice || row.special_price || 0);
          if (productId && specialPrice > 0) pricing[productId] = specialPrice;
        });
        if (Object.keys(pricing).length > 0) {
          setCustomerPricing((prev) => ({ ...prev, ...pricing }));
        }
      })
      .catch(() => undefined);
  }, [selectedCustomer?.id]);

  const loadCustomers = async () => {
    setLoading(true);
    try {
      const data = await customersAPI.getAll();
      setCustomers(data);
    } catch {
      Alert.alert('Error', 'Failed to load customers');
    } finally {
      setLoading(false);
    }
  };

  const loadProducts = async () => {
    setLoading(true);
    try {
      const data = await productsAPI.getAll();
      setProducts(data);
    } catch {
      Alert.alert('Error', 'Failed to load products');
    } finally {
      setLoading(false);
    }
  };

  const productKey = (product: Product) => product.serverId || (product as any).server_id || product.id;
  const getUnitPrice = (product: Product) => {
    const specialPrice = customerPricing[productKey(product)] ?? customerPricing[product.id];
    return Number(specialPrice || (product as any).salePrice || product.price || 0);
  };
  const getAvailableStock = (product: Product) => Number(product.vanStockQuantity ?? product.stockQuantity ?? 0);

  const addToCart = (product: Product) => {
    const available = getAvailableStock(product);
    const currentQty = getCartQty(product.id);
    if (available > 0 && currentQty + 1 > available) {
      Alert.alert('Stock unavailable', `Only ${available} unit(s) are available in van stock.`);
      return;
    }

    const existing = cart.find(i => i.productId === product.id);
    if (existing) {
      setCart(cart.map(i =>
        i.productId === product.id ? { ...i, quantity: i.quantity + 1 } : i
      ));
    } else {
      const listPrice = Number(product.salePrice ?? product.price ?? 0);
      const unitPrice = getUnitPrice(product);
      const vatClass = product.vatClass || product.vat_class || 'STANDARD5';
      const vatRate = getVatRate(vatClass, product.vatRate);
      setCart([...cart, {
        productId: product.id,
        productServerId: productKey(product),
        name: product.name,
        sku: product.sku,
        price: unitPrice,
        listPrice,
        quantity: 1,
        vatClass,
        vatRate: vatRate * 100,
      }]);
    }
  };

  const removeFromCart = (productId: string) => {
    const existing = cart.find(i => i.productId === productId);
    if (existing && existing.quantity > 1) {
      setCart(cart.map(i => i.productId === productId ? { ...i, quantity: i.quantity - 1 } : i));
    } else {
      setCart(cart.filter(i => i.productId !== productId));
    }
  };

  const [promoOutput, setPromoOutput] = useState<PromotionEvaluationOutput>({
    totalDiscount: 0,
    appliedPromotions: [],
    lineDiscounts: {},
    freeBonusItems: [],
  });

  useEffect(() => {
    if (cart.length === 0) {
      setPromoOutput({ totalDiscount: 0, appliedPromotions: [], lineDiscounts: {}, freeBonusItems: [] });
      return;
    }
    PromotionEngine.calculateDiscounts(
      cart.map(i => ({
        productId: i.productId,
        quantity: i.quantity,
        price: i.price,
        listPrice: i.listPrice,
      })),
      getServerCustomerId(selectedCustomer as any) || ''
    ).then(setPromoOutput).catch(() => undefined);
  }, [cart, selectedCustomer?.id, (selectedCustomer as any)?.serverId]);

  const getCartQty = (productId: string) =>
    cart.find(i => i.productId === productId)?.quantity || 0;

  const calculatedInvoice = calculateInvoice(
    cart.map(i => {
      const lineDisc = promoOutput.lineDiscounts[i.productId] || 0; // same rules the server applies at sync (server/services/promotionEngine.js)
      return {
        quantity: i.quantity,
        unitPrice: i.price,
        discount: lineDisc,
        vatClass: i.vatClass || 'STANDARD5',
        vatPercentage: i.vatRate,
      };
    })
  );

  const subtotal = calculatedInvoice.subtotal;
  const promoDiscountTotal = promoOutput.totalDiscount;
  const vatTotal = calculatedInvoice.taxTotal;
  const grandTotal = calculatedInvoice.grandTotal;
  const creditLimit = Number(selectedCustomer?.creditLimit ?? selectedCustomer?.credit_limit ?? customerLedger?.customer?.creditLimit ?? 0);
  const currentBalance = Number(selectedCustomer?.currentBalance ?? selectedCustomer?.current_balance ?? customerLedger?.customer?.currentBalance ?? 0);
  const projectedBalance = currentBalance + grandTotal;
  const creditExceeded = creditLimit > 0 && projectedBalance > creditLimit;
  const customerBlocked = selectedCustomer?.isBlocked || selectedCustomer?.status === 'blocked' || selectedCustomer?.status === 'BLOCKED';

  const handleSubmit = async () => {
    if (!selectedCustomer) return Alert.alert('Error', 'No customer selected');
    if (cart.length === 0) return Alert.alert('Error', 'Cart is empty');
    if (customerBlocked) return Alert.alert('Customer blocked', 'This customer is blocked and cannot receive new orders.');
    if (creditExceeded && !hasCreditApproval(selectedCustomer, projectedBalance - creditLimit)) {
      return Alert.alert(
        'Credit limit exceeded',
        `Projected balance AED ${projectedBalance.toFixed(2)} exceeds limit AED ${creditLimit.toFixed(2)}. Ask your supervisor for an approval code and use "Approval code" below the totals.`
      );
    }

    setSubmitting(true);
    try {
      // 1. Create order randomly stringed order number 
      const clientRequestId = createClientRequestId('orders');
      const temporaryOrderNumber = await nextTemporaryDocumentNumber('SO');

      // 2. Save to local WatermelonDB database immediately (Offline support)
      const orderCustomerServerId = requireServerCustomerId(selectedCustomer as any);
      const orderRepo = new OrderRepository();
      const productRepo = new ProductRepository();
      const apiPayload = {
        // The server knows the customer by its server id; the WatermelonDB id is only meaningful on this device.
        customer_id: orderCustomerServerId,
        order_items: cart.map(i => ({
          product_id: i.productServerId || i.productId,
          quantity: i.quantity,
          unit_price: i.price,
          vat_rate: i.vatRate, // VS-PRICING-1: special prices are already in unit_price, so the line discount is always 0 (never charge the difference twice)
          list_price: i.listPrice,
          discount: 0,
        })),
        total_amount: grandTotal,
        clientRequestId,
        notes,
        status: 'CONFIRMED',
        ...(creditExceeded ? creditApprovalPayload(selectedCustomer) : {}),
      };

      // M4.4.5B-S1: the local order, its items and the queue row are saved together (one database batch); an unknown account saves nothing.
      const queuedOrder = await syncEngine.queueWithRecords({
        tableName: 'orders',
        action: 'create',
        clientRequestId,
        payload: apiPayload,
        prepare: () => orderRepo.prepareOrder({
          customerId: orderCustomerServerId, // same key as orders pulled from the server, so history is consistent
          clientRequestId,
          orderNumber: temporaryOrderNumber,
          totalAmount: grandTotal,
          status: 'CONFIRMED',
          items: cart.map(i => ({
            productId: i.productId,
            quantity: i.quantity,
            unitPrice: i.price
          })),
        }),
      });
      const localOrder = await orderRepo.getById(queuedOrder.recordId);
      await productRepo.reserveStock(cart.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
      })));

      // Snapshot financial-engine outputs for offline PDF/preview/share (no recalculation later).
      const documentSnapshot = buildInvoiceDocumentSnapshot({
        sourceId: localOrder.id,
        documentNo: temporaryOrderNumber,
        documentType: 'PROFORMA',
        customer: {
          name: selectedCustomer.name || 'Customer',
          address: String((selectedCustomer as any).address || (selectedCustomer as any).officeAddress || ''),
          trn: selectedCustomer.trn || '',
        },
        salesmanName: user?.name,
        paymentMethod: 'CREDIT',
        cart: cart.map((item) => ({
          productName: item.name,
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.price,
          listPrice: item.listPrice,
        })),
        calculatedInvoice,
        discountTotal: promoDiscountTotal,
        notes,
      });
      await saveDocumentSnapshot(localOrder.id, documentSnapshot);

      clearCreditApproval(selectedCustomer);
      Alert.alert('Order Created', 'Your order has been recorded locally and will sync when online.', [
        {
          text: 'Preview & Share',
          onPress: () =>
            navigation.navigate('PrintPreview', {
              kind: 'orders',
              id: localOrder.id,
              format: 'a4',
              documentSnapshot,
            }),
        },
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to create order');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredCustomers = customers.filter(c =>
    c.name.toLowerCase().includes(searchCustomer.toLowerCase()) ||
    (c.email || '').toLowerCase().includes(searchCustomer.toLowerCase())
  );

  const filteredProducts = products.filter(p =>
    p.name.toLowerCase().includes(searchProduct.toLowerCase()) ||
    (p.sku || '').toLowerCase().includes(searchProduct.toLowerCase())
  );

  const handleBarCodeScanned = ({ type, data }: any) => {
    setShowScanner(false);
    const parsed = deviceService.parseBarcode(type, data);
    const code = parsed.data;
    setSearchProduct(code);
    // Auto-filter products and if exact match, maybe auto-add
    const match = products.find(p => p.sku === code || p.name === code);
    if (match) {
      addToCart(match);
      Alert.alert('Added', `${match.name} added to cart`);
      setSearchProduct('');
    } else {
      Alert.alert('Not Found', `No product found for barcode: ${code}`);
    }
  };

  // competitor coverage: supervisor approval code for orders over the credit limit (dialog below the totals)
  const [approvalOpen, setApprovalOpen] = useState(false);
  if (showScanner && Platform.OS !== 'web') {
    if (!CameraView) {
      return (
         <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
            <Text style={{ marginBottom: 20 }}>{t('order.noScanner')}</Text>
            <TouchableOpacity style={{ marginTop: 20 }} onPress={() => setShowScanner(false)}>
               <Text style={{ color: '#3B82F6', fontSize: 16 }}>{t('common.cancel')}</Text>
            </TouchableOpacity>
         </View>
      );
    }
    if (!permission?.granted) {
      return (
         <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
            <Text style={{ marginBottom: 20 }}>{t('order.cameraPermission')}</Text>
            <TouchableOpacity
              style={styles.ctaBtn}
              onPress={async () => {
                try {
                  await deviceService.ensurePermission('camera');
                } catch {
                  // fall through — also ask via camera module hook for UI refresh
                }
                await requestPermission();
              }}
            >
               <Text style={styles.ctaBtnText}>{t('common.grant')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={{ marginTop: 20 }} onPress={() => setShowScanner(false)}>
               <Text style={{ color: '#3B82F6', fontSize: 16 }}>{t('common.cancel')}</Text>
            </TouchableOpacity>
         </View>
      );
    }
    return (
       <View style={{flex: 1}}>
          <CameraView 
             style={StyleSheet.absoluteFillObject}
             onBarcodeScanned={handleBarCodeScanned}
             barcodeScannerSettings={{
               barcodeTypes: deviceService.supportedBarcodeFormats(),
             }}
          />
          <TouchableOpacity style={{position: 'absolute', top: 50, right: 20}} onPress={() => setShowScanner(false)}>
             <Ionicons name="close-circle" size={48} color="white" />
          </TouchableOpacity>
       </View>
    );
  } else if (showScanner && Platform.OS === 'web') {
    // Graceful fallback for web if somehow showScanner is triggered
    setShowScanner(false);
    Alert.alert('Not Supported', 'Barcode scanning is not supported on web browsers.');
  }


  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => {
            if (step === 'customer' || (step === 'products' && preselectedCustomer)) {
              navigation.goBack();
            } else if (step === 'products') {
              setStep('customer');
            } else {
              setStep('products');
            }
          }}>
            <Ionicons name="chevron-back" size={28} color="#3B82F6" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>
            {step === 'customer' ? 'Select Customer' : step === 'products' ? 'Add Products' : 'Review Order'}
          </Text>
          {cart.length > 0 && step === 'products' && (
            <TouchableOpacity onPress={() => setStep('review')} style={styles.cartBadge}>
              <Ionicons name="cart" size={22} color="#3B82F6" />
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{cart.reduce((s, i) => s + i.quantity, 0)}</Text>
              </View>
            </TouchableOpacity>
          )}
          {step !== 'customer' && step !== 'products' && <View style={{ width: 40 }} />}
        </View>

        {/* Step Indicator */}
        <View style={styles.steps}>
          {(['customer', 'products', 'review'] as const).map((s, idx) => (
            <React.Fragment key={s}>
              <View style={[styles.stepDot, step === s && styles.stepDotActive,
              (['products', 'review'].includes(step) && s === 'customer') && styles.stepDotDone,
              (step === 'review' && s === 'products') && styles.stepDotDone,
              ]}>
                <Text style={[styles.stepDotText, (step === s) && { color: 'white' }]}>
                  {(['products', 'review'].includes(step) && s === 'customer') ||
                    (step === 'review' && s === 'products') ? '✓' : idx + 1}
                </Text>
              </View>
              {idx < 2 && <View style={[styles.stepLine,
              (step === 'review' || (step === 'products' && idx === 0)) && styles.stepLineDone]} />}
            </React.Fragment>
          ))}
        </View>

        {/* STEP 1: Customer Selection */}
        {step === 'customer' && (
          loading ? <ActivityIndicator style={{ marginTop: 40 }} size="large" color="#3B82F6" /> : (
            <>
              <View style={styles.searchRow}>
                <Ionicons name="search-outline" size={18} color="#9CA3AF" />
                <TextInput
                  placeholder={t('order.searchCustomers')}
                  value={searchCustomer}
                  onChangeText={setSearchCustomer}
                  style={styles.searchInput}
                />
              </View>
              <FlatList
                data={filteredCustomers}
                keyExtractor={i => i.id}
                contentContainerStyle={{ padding: 16 }}
                ListEmptyComponent={
                  <Text style={styles.emptyText}>{t('order.noCustomers')}</Text>
                }
                renderItem={({ item }) => (
                  <TouchableOpacity style={styles.customerCard} onPress={() => {
                    setSelectedCustomer(item);
                    setStep('products');
                  }}>
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{item.name[0].toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.custName}>{item.name}</Text>
                      <Text style={styles.custEmail}>{item.email}</Text>
                      <Text style={styles.custCredit}>
                        Balance AED {Number(item.currentBalance ?? item.current_balance ?? 0).toFixed(2)}
                        {Number(item.creditLimit ?? item.credit_limit ?? 0) > 0 ? ` / Limit AED ${Number(item.creditLimit ?? item.credit_limit).toFixed(2)}` : ''}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={20} color="#D1D5DB" />
                  </TouchableOpacity>
                )}
              />
            </>
          )
        )}

        {/* STEP 2: Product Selection */}
        {step === 'products' && (
          <>
            {selectedCustomer && (
              <View style={styles.selectedCustomerBar}>
                <Ionicons name="person-circle-outline" size={18} color="#3B82F6" />
                <Text style={styles.selectedCustomerText}>{selectedCustomer.name}</Text>
                {creditExceeded || customerBlocked ? (
                  <Text style={styles.creditWarning}>{customerBlocked ? 'Blocked' : 'Credit limit'}</Text>
                ) : null}
              </View>
            )}
            {aiOrderAvailable && (
              <TouchableOpacity style={{ alignSelf: 'flex-start', marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: '#7C3AED' }} onPress={() => setAiOrderOpen(true)} testID="ai-order-button">
                <Text style={{ color: '#7C3AED', fontWeight: '700' }}>Type or speak the order (AI)</Text>
              </TouchableOpacity>
            )}
            <AiOrderModal
              visible={aiOrderOpen}
              onClose={() => setAiOrderOpen(false)}
              onApply={(lines) => {
                const merged = mergeSuggestedLines(cart, lines, { products, productKey, getUnitPrice, getVatRate, getAvailableStock });
                setCart(merged.cart);
                if (merged.skipped.length) Alert.alert('Not added', `No van stock for: ${merged.skipped.join(', ')}`);
              }}
            />
            <RecommendedOrderBar
              customerServerId={(selectedCustomer as any)?.serverId || (selectedCustomer as any)?.server_id || selectedCustomer?.id}
              onApply={(lines) => {
                const merged = mergeSuggestedLines(cart, lines, { products, productKey, getUnitPrice, getVatRate, getAvailableStock });
                setCart(merged.cart);
                if (merged.skipped.length) Alert.alert('Not added', `No van stock for: ${merged.skipped.join(', ')}`);
              }}
            />
            <View style={styles.searchRow}>
              <Ionicons name="search-outline" size={18} color="#9CA3AF" />
              <TextInput
                placeholder={t('order.searchProducts')}
                value={searchProduct}
                onChangeText={setSearchProduct}
                style={styles.searchInput}
              />
              {Platform.OS !== 'web' && (
                <TouchableOpacity onPress={() => setShowScanner(true)}>
                  <Ionicons name="barcode-outline" size={24} color="#3B82F6" />
                </TouchableOpacity>
              )}
            </View>
            {loading ? <ActivityIndicator style={{ marginTop: 40 }} size="large" color="#3B82F6" /> : (
              <FlatList
                data={filteredProducts}
                keyExtractor={i => i.id}
                contentContainerStyle={{ padding: 16 }}
                ListEmptyComponent={
                  <Text style={styles.emptyText}>{t('order.noProducts')}</Text>
                }
                renderItem={({ item }) => {
                  const qty = getCartQty(item.id);
                  return (
                    <View style={styles.productCard}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.productName}>{item.name}</Text>
                        <Text style={styles.productSku}>{item.sku}</Text>
                        <Text style={styles.productPrice}>
                          AED {getUnitPrice(item).toFixed(2)} | Stock {item.vanStockQuantity ?? item.stockQuantity ?? '-'}
                        </Text>
                        {customerPricing[productKey(item)] ? (
                          <Text style={styles.specialPrice}>{t('order.customerPrice')}</Text>
                        ) : null}
                      </View>
                      <View style={styles.qtyControl}>
                        <TouchableOpacity style={styles.qtyBtn} onPress={() => removeFromCart(item.id)}>
                          <Ionicons name="remove" size={18} color="#3B82F6" />
                        </TouchableOpacity>
                        <Text style={styles.qtyText}>{qty}</Text>
                        <TouchableOpacity style={styles.qtyBtn} onPress={() => addToCart(item)}>
                          <Ionicons name="add" size={18} color="#3B82F6" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                }}
              />
            )}
            {cart.length > 0 && (
              <TouchableOpacity style={styles.ctaBtn} onPress={() => setStep('review')}>
                <Text style={styles.ctaBtnText}>Review Order ({cart.length} items) →</Text>
              </TouchableOpacity>
            )}
          </>
        )}

        {/* STEP 3: Review & Submit */}
        {step === 'review' && (
          <ScrollView contentContainerStyle={{ padding: 16 }}>
            {/* Customer Summary */}
            <View style={styles.reviewSection}>
              <Text style={styles.reviewSectionTitle}>{t('common.customer')}</Text>
              <Text style={styles.reviewValue}>{selectedCustomer?.name}</Text>
            </View>

            {/* Cart Items */}
            <View style={styles.reviewSection}>
              <Text style={styles.reviewSectionTitle}>{t('order.items')}</Text>
              {cart.map((item, idx) => (
                <View key={idx} style={styles.reviewRow}>
                  <Text style={styles.reviewItemName}>{item.name} × {item.quantity}</Text>
                  <Text style={styles.reviewItemPrice}>AED {(item.price * item.quantity).toFixed(2)}</Text>
                </View>
              ))}
            </View>

            {/* Totals */}
            <View style={styles.reviewSection}>
              <View style={styles.reviewRow}>
                <Text style={styles.reviewLabel}>{t('order.gross')}</Text>
                <Text style={styles.reviewValue}>AED {(subtotal + promoDiscountTotal).toFixed(2)}</Text>
              </View>

              {promoOutput.appliedPromotions.length > 0 ? (
                <View style={{ marginVertical: 6, paddingVertical: 6, borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#E2E8F0' }}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#16A34A', marginBottom: 4 }}>{t('order.appliedPromotions')}</Text>
                  <Text style={{ fontSize: 11, color: '#64748B', marginBottom: 4 }}>{t('order.promoNote')}</Text>
                  {promoOutput.appliedPromotions.map((p, pIdx) => (
                    <View key={pIdx} style={styles.reviewRow}>
                      <Text style={{ fontSize: 13, color: '#16A34A' }}>• {p.name}</Text>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: '#16A34A' }}>{p.discount > 0 ? `-AED ${p.discount.toFixed(2)}` : 'Free goods'}</Text>
                    </View>
                  ))}
                  {promoOutput.freeBonusItems.map((fb, fbIdx) => (
                    <View key={fbIdx} style={styles.reviewRow}>
                      <Text style={{ fontSize: 12, color: '#2563EB', fontStyle: 'italic' }}>  FREE bonus item × {fb.quantity} (taken from van stock)</Text>
                      <Text style={{ fontSize: 12, color: '#2563EB', fontWeight: '700' }}>AED 0.00</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={styles.reviewRow}>
                <Text style={styles.reviewLabel}>{t('order.taxable')}</Text>
                <Text style={styles.reviewValue}>AED {subtotal.toFixed(2)}</Text>
              </View>
              <View style={styles.reviewRow}>
                <Text style={styles.reviewLabel}>{t('common.vat')}</Text>
                <Text style={styles.reviewValue}>AED {vatTotal.toFixed(2)}</Text>
              </View>
              <View style={[styles.reviewRow, { marginTop: 8 }]}>
                <Text style={[styles.reviewLabel, { fontWeight: '700', fontSize: 16 }]}>{t('order.grandTotal')}</Text>
                <Text style={[styles.reviewValue, { fontWeight: '700', fontSize: 16, color: '#3B82F6' }]}>
                  AED {grandTotal.toFixed(2)}
                </Text>
              </View>
              <View style={[styles.creditBox, (creditExceeded || customerBlocked) && styles.creditBoxWarn]}>
                <Text style={styles.creditBoxLabel}>{t('order.projectedBalance')}</Text>
                <Text style={styles.creditBoxValue}>AED {projectedBalance.toFixed(2)}</Text>
                {creditLimit > 0 ? <Text style={styles.creditBoxMeta}>Limit AED {creditLimit.toFixed(2)}</Text> : null}
                {creditExceeded && !customerBlocked ? (
                  <TouchableOpacity onPress={() => setApprovalOpen(true)} testID="credit-approval-button">
                    <Text style={styles.creditBoxMeta}>
                      {hasCreditApproval(selectedCustomer, projectedBalance - creditLimit) ? 'Supervisor approval code accepted ✓' : 'Approval code: tap to enter the supervisor code'}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <ApprovalCodeModal
                visible={approvalOpen}
                type="CREDIT_LIMIT"
                customerId={String((selectedCustomer as any)?.serverId || (selectedCustomer as any)?.server_id || selectedCustomer?.id || '')}
                amountNeeded={Math.max(0, projectedBalance - creditLimit)}
                onCancel={() => setApprovalOpen(false)}
                onAccepted={(a) => { setCreditApproval(selectedCustomer, { code: a.code, maxAmount: Number(a.maxAmount) }); setApprovalOpen(false); }}
              />
            </View>

            {/* Notes */}
            <TextInput
              style={styles.notesInput}
              placeholder={t('order.notesPh')}
              value={notes}
              onChangeText={setNotes}
              multiline
              numberOfLines={3}
            />

            <TouchableOpacity
              style={[styles.ctaBtn, submitting && { opacity: 0.6 }]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              {submitting
                ? <ActivityIndicator color="white" />
                : <Text style={styles.ctaBtnText}>{t('order.submit')}</Text>
              }
            </TouchableOpacity>
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  header: { flexDirection: 'row', alignItems: 'center', padding: 16, backgroundColor: 'white', borderBottomWidth: 1, borderBottomColor: '#E5E7EB' },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '600', marginLeft: 8 },
  cartBadge: { position: 'relative', padding: 4 },
  badge: { position: 'absolute', top: -4, right: -4, backgroundColor: '#EF4444', borderRadius: 8, width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: 'white', fontSize: 10, fontWeight: 'bold' },
  steps: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, backgroundColor: 'white', borderBottomWidth: 1, borderBottomColor: '#E5E7EB' },
  stepDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: '#D1D5DB', backgroundColor: 'white', alignItems: 'center', justifyContent: 'center' },
  stepDotActive: { borderColor: '#3B82F6', backgroundColor: '#3B82F6' },
  stepDotDone: { borderColor: '#10B981', backgroundColor: '#10B981' },
  stepDotText: { fontSize: 12, fontWeight: '700', color: '#9CA3AF' },
  stepLine: { height: 2, width: 40, backgroundColor: '#E5E7EB' },
  stepLineDone: { backgroundColor: '#10B981' },
  searchRow: { flexDirection: 'row', alignItems: 'center', margin: 16, paddingHorizontal: 12, backgroundColor: 'white', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB' },
  searchInput: { flex: 1, paddingVertical: 10, marginLeft: 8, fontSize: 15 },
  emptyText: { textAlign: 'center', color: '#9CA3AF', marginTop: 32, fontSize: 15 },
  customerCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'white', borderRadius: 12, padding: 14, marginBottom: 10, elevation: 2 },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#3B82F6', alignItems: 'center', justifyContent: 'center', marginRight: 14 },
  avatarText: { color: 'white', fontWeight: 'bold', fontSize: 16 },
  custName: { fontSize: 15, fontWeight: '600', color: '#111827' },
  custEmail: { fontSize: 13, color: '#6B7280', marginTop: 2 },
  custCredit: { fontSize: 12, color: '#64748B', marginTop: 3 },
  selectedCustomerBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#EFF6FF', gap: 8 },
  selectedCustomerText: { fontSize: 13, fontWeight: '600', color: '#1D4ED8' },
  creditWarning: { marginLeft: 'auto', color: '#B91C1C', fontWeight: '800', fontSize: 12 },
  productCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'white', borderRadius: 12, padding: 14, marginBottom: 10, elevation: 1 },
  productName: { fontSize: 14, fontWeight: '600', color: '#111827' },
  productSku: { fontSize: 12, color: '#9CA3AF', marginTop: 2 },
  productPrice: { fontSize: 14, fontWeight: '700', color: '#3B82F6', marginTop: 4 },
  specialPrice: { fontSize: 11, color: '#16A34A', marginTop: 2, fontWeight: '700' },
  qtyControl: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: '#3B82F6', alignItems: 'center', justifyContent: 'center' },
  qtyText: { fontSize: 16, fontWeight: '600', minWidth: 24, textAlign: 'center' },
  ctaBtn: { backgroundColor: '#3B82F6', margin: 16, paddingVertical: 14, borderRadius: 12, alignItems: 'center' },
  ctaBtnText: { color: 'white', fontSize: 16, fontWeight: '700' },
  reviewSection: { backgroundColor: 'white', borderRadius: 12, padding: 16, marginBottom: 14, elevation: 1 },
  reviewSectionTitle: { fontSize: 13, fontWeight: '600', color: '#6B7280', marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  reviewRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  reviewLabel: { fontSize: 14, color: '#6B7280' },
  reviewValue: { fontSize: 14, fontWeight: '600', color: '#111827' },
  reviewItemName: { fontSize: 14, color: '#374151', flex: 1 },
  reviewItemPrice: { fontSize: 14, fontWeight: '600', color: '#111827' },
  creditBox: { marginTop: 12, borderRadius: 8, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EFF6FF', padding: 12 },
  creditBoxWarn: { borderColor: '#FECACA', backgroundColor: '#FEF2F2' },
  creditBoxLabel: { color: '#334155', fontWeight: '700', fontSize: 12 },
  creditBoxValue: { color: '#111827', fontWeight: '800', fontSize: 16, marginTop: 2 },
  creditBoxMeta: { color: '#64748B', fontSize: 12, marginTop: 2 },
  notesInput: { backgroundColor: 'white', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#E5E7EB', marginBottom: 8, fontSize: 14, minHeight: 80, textAlignVertical: 'top' },
});
