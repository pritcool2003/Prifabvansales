import { getServerCustomerId, requireServerCustomerId } from '../../services/customerIdentity'; import { t } from '../../i18n'; import { findByCode, quickSearch } from '../../services/quickSearch';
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
import { loadVanLines, reserveCachedVanStock, vanStockMapFromLines } from '../../services/stockOps';
import { useAuth } from '../../contexts/AuthContext';
import { deviceService } from '../../services/device'; import { RecommendedOrderBar, mergeSuggestedLines } from '../../components/orders/RecommendedOrderBar'; import { hasCreditApproval, creditApprovalPayload, setCreditApproval, clearCreditApproval } from '../../services/creditApproval'; import { ApprovalCodeModal } from '../../components/security/ApprovalCodeModal'; import { AiOrderModal } from '../../components/orders/AiOrderModal'; import { aiReady } from '../../services/aiAssist'; import { themed, tone } from '../../theme';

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
  categoryId?: string;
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
  categoryId?: string;
  category_id?: string;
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
  const [vanStockByProduct, setVanStockByProduct] = useState<Record<string, number> | null>(null);
  const isSalesmanUser = String(user?.role || '').toUpperCase() === 'SALESMAN';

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
      const [data, vanResult] = await Promise.all([
        productsAPI.getAll(),
        isSalesmanUser ? loadVanLines().catch(() => null) : Promise.resolve(null),
      ]);
      setProducts(data);
      if (isSalesmanUser) {
        if (vanResult) {
          setVanStockByProduct(vanStockMapFromLines(vanResult.lines));
        } else {
          setVanStockByProduct((prev) => prev ?? {});
        }
      }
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
  const getAvailableStock = (product: Product) => {
    const key = productKey(product);
    if (isSalesmanUser) {
      if (vanStockByProduct !== null) return Math.max(0, Number(vanStockByProduct[key] ?? 0));
      if (product.vanStockQuantity !== undefined && product.vanStockQuantity !== null) {
        return Math.max(0, Number(product.vanStockQuantity));
      }
      return 0;
    }
    return Math.max(0, Number(product.vanStockQuantity ?? product.stockQuantity ?? 0));
  };

  const addToCart = (product: Product) => {
    const available = getAvailableStock(product);
    const currentQty = getCartQty(product.id);
    if (currentQty + 1 > available) {
      Alert.alert(
        'Stock unavailable',
        available <= 0
          ? (isSalesmanUser ? 'This product is out of stock on your van.' : 'This product is out of stock.')
          : `Only ${available} unit(s) are available in ${isSalesmanUser ? 'van stock' : 'stock'}.`
      );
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
        categoryId: product.categoryId || product.category_id,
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
        productId: i.productServerId || i.productId,
        categoryId: i.categoryId,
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
      const lineDisc = promoOutput.lineDiscounts[i.productServerId || i.productId] || promoOutput.lineDiscounts[i.productId] || 0; // same rules the server applies at sync (server/services/promotionEngine.js)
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
    const stockNeededByServerId = new Map<string, { name: string; quantity: number; product?: Product }>();
    for (const item of cart) {
      const sid = item.productServerId || item.productId;
      const product = products.find((p) => p.id === item.productId || productKey(p) === sid);
      const prev = stockNeededByServerId.get(sid);
      stockNeededByServerId.set(sid, {
        name: item.name,
        quantity: (prev?.quantity || 0) + item.quantity,
        product: prev?.product || product,
      });
    }
    for (const bonus of promoOutput.freeBonusItems || []) {
      const product = products.find((p) => productKey(p) === bonus.productId || p.id === bonus.productId);
      const sid = product ? productKey(product) : bonus.productId;
      const prev = stockNeededByServerId.get(sid);
      stockNeededByServerId.set(sid, {
        name: prev?.name || product?.name || bonus.productId,
        quantity: (prev?.quantity || 0) + Number(bonus.quantity || 0),
        product: prev?.product || product,
      });
    }
    let activeVanStock = vanStockByProduct;
    const findShortfall = (stockMap: Record<string, number> | null) => {
      for (const entry of stockNeededByServerId.values()) {
        if (!entry.product) continue;
        const key = productKey(entry.product);
        const available = isSalesmanUser
          ? (stockMap !== null
              ? Math.max(0, Number(stockMap[key] ?? 0))
              : Math.max(0, Number(entry.product.vanStockQuantity ?? 0)))
          : getAvailableStock(entry.product);
        if (entry.quantity > available) return { entry, available };
      }
      return null;
    };

    let shortfall = findShortfall(activeVanStock);
    if (shortfall && isSalesmanUser) {
      // Refresh live van stock once before blocking in case the back office just loaded the van.
      const fresh = await loadVanLines().catch(() => null);
      if (fresh && !fresh.fromCache) {
        activeVanStock = vanStockMapFromLines(fresh.lines);
        setVanStockByProduct(activeVanStock);
        shortfall = findShortfall(activeVanStock);
      }
    }
    if (shortfall) {
      return Alert.alert(
        'Stock unavailable',
        `${shortfall.entry.name}: requested ${shortfall.entry.quantity}, but only ${shortfall.available} unit(s) available in ${isSalesmanUser ? 'van stock' : 'stock'}.`
      );
    }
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
      if (isSalesmanUser) {
        const vanDeductions = [
          ...cart.map((item) => ({
            productId: item.productServerId || item.productId,
            quantity: item.quantity,
          })),
          ...(promoOutput.freeBonusItems || []).map((bonus) => ({
            productId: bonus.productId,
            quantity: Number(bonus.quantity || 0),
          })),
        ];
        await reserveCachedVanStock(vanDeductions);
        setVanStockByProduct((prev) => {
          if (!prev) return prev;
          const next = { ...prev };
          for (const d of vanDeductions) {
            next[d.productId] = Math.max(0, (next[d.productId] || 0) - d.quantity);
          }
          return next;
        });
      }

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

  const filteredCustomers = quickSearch(customers, searchCustomer);

  const filteredProducts = quickSearch(products, searchProduct);

  const handleBarCodeScanned = ({ type, data }: any) => {
    setShowScanner(false);
    const parsed = deviceService.parseBarcode(type, data);
    const code = parsed.data;
    setSearchProduct(code);
    // Auto-filter products and if exact match, maybe auto-add
    const match = findByCode(products, code);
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
            <Text style={{ marginBottom: 20, color: tone.text }}>{t('order.noScanner')}</Text>
            <TouchableOpacity style={{ marginTop: 20 }} onPress={() => setShowScanner(false)}>
               <Text style={{ color: tone.accent, fontSize: 16 }}>{t('common.cancel')}</Text>
            </TouchableOpacity>
         </View>
      );
    }
    if (!permission?.granted) {
      return (
         <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
            <Text style={{ marginBottom: 20, color: tone.text }}>{t('order.cameraPermission')}</Text>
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
               <Text style={{ color: tone.accent, fontSize: 16 }}>{t('common.cancel')}</Text>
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
             <Ionicons name="close-circle" size={48} color={tone.onAccent} />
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
            <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>
            {step === 'customer' ? 'Select Customer' : step === 'products' ? 'Add Products' : 'Review Order'}
          </Text>
          {cart.length > 0 && step === 'products' && (
            <TouchableOpacity onPress={() => setStep('review')} style={styles.cartBadge}>
              <Ionicons name="cart" size={22} color={tone.onHeader} />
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
                <Text style={[styles.stepDotText, (step === s) && { color: tone.onAccent }]}>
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
          loading ? <ActivityIndicator style={{ marginTop: 40 }} size="large" color={tone.accent} /> : (
            <>
              <View style={styles.searchRow}>
                <Ionicons name="search-outline" size={18} color={tone.textFaint} />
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
                    <Ionicons name="chevron-forward" size={20} color={tone.textFaint} />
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
                <Ionicons name="person-circle-outline" size={18} color={tone.accent} />
                <Text style={styles.selectedCustomerText}>{selectedCustomer.name}</Text>
                {creditExceeded || customerBlocked ? (
                  <Text style={styles.creditWarning}>{customerBlocked ? 'Blocked' : 'Credit limit'}</Text>
                ) : null}
              </View>
            )}
            {aiOrderAvailable && (
              <TouchableOpacity style={{ alignSelf: 'flex-start', marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: tone.special }} onPress={() => setAiOrderOpen(true)} testID="ai-order-button">
                <Text style={{ color: tone.special, fontWeight: '700' }}>Type or speak the order (AI)</Text>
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
              <Ionicons name="search-outline" size={18} color={tone.textFaint} />
              <TextInput
                placeholder={t('order.searchProducts')}
                value={searchProduct}
                onChangeText={setSearchProduct}
                style={styles.searchInput}
              />
              {Platform.OS !== 'web' && (
                <TouchableOpacity onPress={() => setShowScanner(true)}>
                  <Ionicons name="barcode-outline" size={24} color={tone.accent} />
                </TouchableOpacity>
              )}
            </View>
            {loading ? <ActivityIndicator style={{ marginTop: 40 }} size="large" color={tone.accent} /> : (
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
                          AED {getUnitPrice(item).toFixed(2)} | Stock {getAvailableStock(item)}
                        </Text>
                        {customerPricing[productKey(item)] ? (
                          <Text style={styles.specialPrice}>{t('order.customerPrice')}</Text>
                        ) : null}
                      </View>
                      <View style={styles.qtyControl}>
                        <TouchableOpacity style={styles.qtyBtn} onPress={() => removeFromCart(item.id)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} accessibilityRole="button" accessibilityLabel={`Remove one ${item.name}`}>
                          <Ionicons name="remove" size={18} color={tone.accent} />
                        </TouchableOpacity>
                        <Text style={styles.qtyText}>{qty}</Text>
                        <TouchableOpacity style={styles.qtyBtn} onPress={() => addToCart(item)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} accessibilityRole="button" accessibilityLabel={`Add one ${item.name}`}>
                          <Ionicons name="add" size={18} color={tone.accent} />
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
                <View style={{ marginVertical: 6, paddingVertical: 6, borderTopWidth: 1, borderBottomWidth: 1, borderColor: tone.border }}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: tone.success, marginBottom: 4 }}>{t('order.appliedPromotions')}</Text>
                  <Text style={{ fontSize: 11, color: tone.textMuted, marginBottom: 4 }}>{t('order.promoNote')}</Text>
                  {promoOutput.appliedPromotions.map((p, pIdx) => (
                    <View key={pIdx} style={styles.reviewRow}>
                      <Text style={{ fontSize: 13, color: tone.success }}>• {p.name}</Text>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: tone.success }}>{p.discount > 0 ? `-AED ${p.discount.toFixed(2)}` : 'Free goods'}</Text>
                    </View>
                  ))}
                  {promoOutput.freeBonusItems.map((fb, fbIdx) => (
                    <View key={fbIdx} style={styles.reviewRow}>
                      <Text style={{ fontSize: 12, color: tone.accent, fontStyle: 'italic' }}>  FREE bonus item × {fb.quantity} (taken from van stock)</Text>
                      <Text style={{ fontSize: 12, color: tone.accent, fontWeight: '700' }}>AED 0.00</Text>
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
                <Text style={[styles.reviewValue, { fontWeight: '700', fontSize: 16, color: tone.accent }]}>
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
                ? <ActivityIndicator color={tone.onAccent} />
                : <Text style={styles.ctaBtnText}>{t('order.submit')}</Text>
              }
            </TouchableOpacity>
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: { flexDirection: 'row', alignItems: 'center', padding: 16, backgroundColor: tone.header, borderBottomWidth: 1, borderBottomColor: tone.header },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '600', marginLeft: 8, color: tone.onHeader  },
  cartBadge: { position: 'relative', padding: 4 },
  badge: { position: 'absolute', top: -4, right: -4, backgroundColor: tone.danger, borderRadius: 8, width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: tone.onAccent, fontSize: 10, fontWeight: 'bold' },
  steps: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, backgroundColor: tone.surface, borderBottomWidth: 1, borderBottomColor: tone.border },
  stepDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: tone.borderStrong, backgroundColor: tone.surface, alignItems: 'center', justifyContent: 'center' },
  stepDotActive: { borderColor: tone.accent, backgroundColor: tone.accent },
  stepDotDone: { borderColor: tone.success, backgroundColor: tone.success },
  stepDotText: { fontSize: 12, fontWeight: '700', color: tone.textFaint },
  stepLine: { height: 2, width: 40, backgroundColor: tone.raised },
  stepLineDone: { backgroundColor: tone.success },
  searchRow: { flexDirection: 'row', alignItems: 'center', margin: 16, paddingHorizontal: 12, backgroundColor: tone.surface, borderRadius: 8, borderWidth: 1, borderColor: tone.border },
  searchInput: { flex: 1, paddingVertical: 10, marginLeft: 8, fontSize: 15, color: tone.text },
  emptyText: { textAlign: 'center', color: tone.textFaint, marginTop: 32, fontSize: 15 },
  customerCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: tone.surface, borderRadius: 12, padding: 14, marginBottom: 10, elevation: 2 },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: tone.accent, alignItems: 'center', justifyContent: 'center', marginRight: 14 },
  avatarText: { color: tone.onAccent, fontWeight: 'bold', fontSize: 16 },
  custName: { fontSize: 15, fontWeight: '600', color: tone.text },
  custEmail: { fontSize: 13, color: tone.textMuted, marginTop: 2 },
  custCredit: { fontSize: 12, color: tone.textMuted, marginTop: 3 },
  selectedCustomerBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, backgroundColor: tone.accentSoft, gap: 8 },
  selectedCustomerText: { fontSize: 13, fontWeight: '600', color: tone.accent },
  creditWarning: { marginLeft: 'auto', color: tone.danger, fontWeight: '800', fontSize: 12 },
  productCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: tone.surface, borderRadius: 12, padding: 14, marginBottom: 10, elevation: 1 },
  productName: { fontSize: 14, fontWeight: '600', color: tone.text },
  productSku: { fontSize: 12, color: tone.textFaint, marginTop: 2 },
  productPrice: { fontSize: 14, fontWeight: '700', color: tone.accent, marginTop: 4 },
  specialPrice: { fontSize: 11, color: tone.success, marginTop: 2, fontWeight: '700' },
  qtyControl: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: tone.accent, alignItems: 'center', justifyContent: 'center' },
  qtyText: { color: tone.text, fontSize: 16, fontWeight: '600', minWidth: 24, textAlign: 'center' },
  ctaBtn: { backgroundColor: tone.accent, margin: 16, paddingVertical: 14, borderRadius: 12, alignItems: 'center' },
  ctaBtnText: { color: tone.onAccent, fontSize: 16, fontWeight: '700' },
  reviewSection: { backgroundColor: tone.surface, borderRadius: 12, padding: 16, marginBottom: 14, elevation: 1 },
  reviewSectionTitle: { fontSize: 13, fontWeight: '600', color: tone.textMuted, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  reviewRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  reviewLabel: { fontSize: 14, color: tone.textMuted },
  reviewValue: { fontSize: 14, fontWeight: '600', color: tone.text },
  reviewItemName: { fontSize: 14, color: tone.textSoft, flex: 1 },
  reviewItemPrice: { fontSize: 14, fontWeight: '600', color: tone.text },
  creditBox: { marginTop: 12, borderRadius: 8, borderWidth: 1, borderColor: tone.accentBorder, backgroundColor: tone.accentSoft, padding: 12 },
  creditBoxWarn: { borderColor: tone.dangerBorder, backgroundColor: tone.dangerSoft },
  creditBoxLabel: { color: tone.textSoft, fontWeight: '700', fontSize: 12 },
  creditBoxValue: { color: tone.text, fontWeight: '800', fontSize: 16, marginTop: 2 },
  creditBoxMeta: { color: tone.textMuted, fontSize: 12, marginTop: 2 },
  notesInput: { backgroundColor: tone.surface, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: tone.border, marginBottom: 8, fontSize: 14, minHeight: 80, textAlignVertical: 'top', color: tone.text },
}));
