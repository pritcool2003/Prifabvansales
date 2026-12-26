import { getServerRef } from '../../services/customerIdentity'; import { t } from '../../i18n';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { returnsAPI } from '../../services/api';
import { fieldDataSource } from '../../services/fieldDataSource';
import { deviceService, DeviceError } from '../../services/device';
import { themed, tone } from '../../theme';

const CONDITIONS = ['GOOD', 'DAMAGED', 'EXPIRED'];

export default function NewReturnScreen() {
  const navigation = useNavigation<any>();
  const [customerId, setCustomerId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [reason, setReason] = useState('Customer return');
  const [condition, setCondition] = useState('GOOD');
  const [notes, setNotes] = useState('');
  const [photoUri, setPhotoUri] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [customers, setCustomers] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [customerQuery, setCustomerQuery] = useState('');
  const [invoiceQuery, setInvoiceQuery] = useState('');
  const [productQuery, setProductQuery] = useState('');

  const totalAmount = useMemo(() => Number(quantity || 0) * Number(unitPrice || 0), [quantity, unitPrice]);

  const captureEvidence = async (source: 'camera' | 'gallery') => {
    try {
      if (source === 'camera') {
        const media = await deviceService.capturePhoto({
          quality: 0.65,
          saveToOfflineQueue: true,
        });
        if (media?.uri) setPhotoUri(media.uri);
        return;
      }

      const media = await deviceService.pickFromGallery({
        selectionLimit: 1,
        quality: 0.65,
        saveToOfflineQueue: true,
      });
      if (media[0]?.uri) setPhotoUri(media[0].uri);
    } catch (error) {
      const message =
        error instanceof DeviceError
          ? error.message
          : 'Unable to capture evidence photo.';
      Alert.alert('Photo unavailable', message);
    }
  };

  const pickPhoto = () => {
    Alert.alert('Evidence photo', 'Choose a source', [
      { text: 'Camera', onPress: () => captureEvidence('camera') },
      { text: 'Gallery', onPress: () => captureEvidence('gallery') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  useEffect(() => {
    Promise.all([
      fieldDataSource.getCustomers().catch(() => []),
      fieldDataSource.getInvoices().catch(() => []),
      fieldDataSource.getProducts().catch(() => []),
    ])
      .then(([customerRows, invoiceRows, productRows]) => {
        setCustomers(customerRows);
        setInvoices(invoiceRows);
        setProducts(productRows);
      })
      .finally(() => setLoadingData(false));
  }, []);

  const filteredCustomers = useMemo(() => {
    const query = customerQuery.trim().toLowerCase();
    return customers.filter((customer) =>
      !query ||
      String(customer.name || '').toLowerCase().includes(query) ||
      String(customer.customerCode || customer.customer_code || customer.id || '').toLowerCase().includes(query)
    ).slice(0, 6);
  }, [customers, customerQuery]);

  const filteredInvoices = useMemo(() => {
    const query = invoiceQuery.trim().toLowerCase();
    return invoices.filter((invoice) => !customerId || invoice.order?.customerId === customerId).filter((invoice) =>
      !query ||
      String(invoice.invoiceNo || invoice.invoice_no || invoice.id || '').toLowerCase().includes(query) ||
      String(invoice.order?.customer?.name || '').toLowerCase().includes(query)
    ).slice(0, 6);
  }, [invoices, invoiceQuery, customerId]);

  // what was sold on the chosen invoice, at the price it was sold for
  const chosenInvoice = invoices.find((i) => i.id === invoiceId);
  const sellable = useMemo(() => {
    const lines = (chosenInvoice?.invoiceItems || []).filter((l: any) => l.product);
    return lines.length ? lines.map((l: any) => ({ ...l.product, salePrice: Number(l.price || 0) - Number(l.discount || 0) / (l.qty || 1) })) : products;
  }, [chosenInvoice, products]) as any[];

  const filteredProducts = useMemo(() => {
    const query = productQuery.trim().toLowerCase();
    return sellable.filter((product) =>
      !query ||
      String(product.name || '').toLowerCase().includes(query) ||
      String(product.sku || product.itemCode || product.item_code || product.id || '').toLowerCase().includes(query)
    ).slice(0, 8);
  }, [sellable, productQuery]);

  const submit = async () => {
    const qty = Number(quantity);
    const price = Number(unitPrice);
    if (!customerId.trim() || !invoiceId.trim() || !productId.trim() || !qty || qty <= 0 || Number.isNaN(price)) {
      Alert.alert('Missing details', 'Customer, invoice, product, quantity, and unit price are required.');
      return;
    }

    const chosenLine = (chosenInvoice?.invoiceItems || []).find(
      (l: any) => l.productId === productId || l.product?.id === productId
    );
    const invoicedQty = Number(chosenLine?.qty ?? chosenLine?.quantity ?? 0);
    if (invoicedQty > 0 && qty > invoicedQty) {
      Alert.alert('Return failed', `Max ${invoicedQty}`);
      return;
    }

    try {
      setSaving(true);
      await returnsAPI.create({
        customerId: customerId.trim(),
        invoiceId: invoiceId.trim(),
        reason: reason.trim() || 'Customer return',
        notes: notes.trim() || undefined,
        photoUrl: photoUri || undefined,
        items: [{
          productId: productId.trim(),
          quantity: qty,
          unitPrice: price,
          reason: reason.trim() || 'Customer return',
          condition,
        }],
        totalAmount,
      });
      Alert.alert('Return saved', 'The return is saved locally and queued for sync.', [
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
    } catch (error: any) {
      Alert.alert('Return failed', error?.message || 'Unable to save this return.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
        </TouchableOpacity>
        <Text style={styles.title}>{t('ret.title')}</Text>
        <View style={{ width: 28 }} />
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content}>
          {loadingData ? (
            <View style={styles.loadingStrip}>
              <ActivityIndicator color={tone.accent} />
              <Text style={styles.loadingText}>{t('ret.loading')}</Text>
            </View>
          ) : null}

          <Text style={styles.label}>{t('ret.customer')}</Text>
          {customerId ? <Text style={styles.chosen}>{customers.find((c) => getServerRef(c) === customerId)?.name || invoices.find((i) => i.order?.customerId === customerId)?.order?.customer?.name || customerId}</Text> : null}
          <TextInput style={styles.searchInput} value={customerQuery} onChangeText={setCustomerQuery} placeholder={t('ret.searchCustomer')} autoCapitalize="none" />
          <FlatList
            data={filteredCustomers}
            keyExtractor={(item) => item.id}
            scrollEnabled={false}
            renderItem={({ item }) => (
              <TouchableOpacity style={[styles.pickRow, customerId === getServerRef(item) && styles.pickRowActive]} onPress={() => { const ref = getServerRef(item); if (!ref) { Alert.alert('Not synchronised yet', 'This record has not been synchronised with the server yet. Sync first, then select it.'); return; } if (ref !== customerId) { setInvoiceId(''); setProductId(''); setUnitPrice(''); } setCustomerId(ref); }}>
                <Text style={styles.pickTitle}>{item.name}</Text>
                <Text style={styles.pickMeta}>{item.customerCode || item.customer_code || item.phone || item.id}</Text>
              </TouchableOpacity>
            )}
          />

          <Text style={styles.label}>{t('ret.invoice')}</Text>
          {chosenInvoice ? <Text style={styles.chosen}>{chosenInvoice.invoiceNo}</Text> : null}
          <TextInput style={styles.searchInput} value={invoiceQuery} onChangeText={setInvoiceQuery} placeholder={t('ret.searchInvoice')} autoCapitalize="none" />
          <FlatList
            data={filteredInvoices}
            keyExtractor={(item) => item.id}
            scrollEnabled={false}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[styles.pickRow, invoiceId === item.id && styles.pickRowActive]}
                onPress={() => {
                  setInvoiceId(item.id);
                  if (item.id !== invoiceId) { setProductId(''); setUnitPrice(''); }
                  const linkedCustomerId = item.customerId || item.customer_id || item.order?.customerId || item.order?.customer_id || item.order?.customer?.id;
                  if (linkedCustomerId) setCustomerId(linkedCustomerId);
                }}
              >
                <Text style={styles.pickTitle}>{item.invoiceNo || item.invoice_no || item.id}</Text>
                <Text style={styles.pickMeta}>{item.order?.customer?.name || `AED ${Number(item.grandTotal || item.grand_total || 0).toFixed(2)}`}</Text>
              </TouchableOpacity>
            )}
          />

          <Text style={styles.label}>{t('ret.product')}</Text>
          {productId ? <Text style={styles.chosen}>{sellable.find((p) => getServerRef(p) === productId)?.name || productId}</Text> : null}
          <TextInput style={styles.searchInput} value={productQuery} onChangeText={setProductQuery} placeholder={t('ret.searchProduct')} autoCapitalize="none" />
          <FlatList
            data={filteredProducts}
            keyExtractor={(item) => item.id}
            scrollEnabled={false}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[styles.pickRow, productId === getServerRef(item) && styles.pickRowActive]}
                onPress={() => {
                  const ref = getServerRef(item);
                  if (!ref) { Alert.alert('Not synchronised yet', 'This record has not been synchronised with the server yet. Sync first, then select it.'); return; }
                  setProductId(ref);
                  setUnitPrice(String(item.salePrice || item.price || '0'));
                }}
              >
                <Text style={styles.pickTitle}>{item.name}</Text>
                <Text style={styles.pickMeta}>{item.sku || item.itemCode || item.item_code || item.id} | AED {Number(item.salePrice || item.price || 0).toFixed(2)}</Text>
              </TouchableOpacity>
            )}
          />

          <View style={styles.row}>
            <View style={styles.rowItem}>
              <Text style={styles.label}>{t('common.quantity')}</Text>
              <TextInput style={styles.input} value={quantity} onChangeText={setQuantity} placeholder="0" keyboardType="decimal-pad" />
            </View>
            <View style={styles.rowItem}>
              <Text style={styles.label}>{t('common.unitPrice')}</Text>
              <TextInput style={styles.input} value={unitPrice} onChangeText={setUnitPrice} placeholder="0.00" keyboardType="decimal-pad" />
            </View>
          </View>

          <Text style={styles.label}>{t('ret.condition')}</Text>
          <View style={styles.conditionRow}>
            {CONDITIONS.map((option) => (
              <TouchableOpacity
                key={option}
                style={[styles.conditionButton, condition === option && styles.conditionButtonActive]}
                onPress={() => setCondition(option)}
              >
                <Text style={[styles.conditionText, condition === option && styles.conditionTextActive]}>{option}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>{t('ret.reason')}</Text>
          <TextInput style={styles.input} value={reason} onChangeText={setReason} placeholder={t('ret.reasonPh')} />

          <Text style={styles.label}>{t('common.notes')}</Text>
          <TextInput style={[styles.input, styles.textArea]} value={notes} onChangeText={setNotes} placeholder={t('common.notesPh')} multiline />

          <TouchableOpacity style={styles.photoButton} onPress={pickPhoto}>
            <Ionicons name={photoUri ? 'checkmark-circle' : 'camera-outline'} size={19} color={photoUri ? tone.success : tone.accent} />
            <Text style={[styles.photoText, photoUri && styles.photoTextReady]}>
              {photoUri ? 'Photo evidence captured' : 'Capture photo evidence'}
            </Text>
          </TouchableOpacity>

          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>{t('ret.amount')}</Text>
            <Text style={styles.totalValue}>AED {totalAmount.toFixed(2)}</Text>
          </View>

          <TouchableOpacity style={[styles.submit, saving && styles.disabled]} onPress={submit} disabled={saving}>
            {saving ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.submitText}>{t('ret.save')}</Text>}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: tone.header, borderBottomWidth: 1, borderBottomColor: tone.header },
  title: { fontSize: 18, fontWeight: '800', color: tone.onHeader },
  content: { padding: 16 },
  chosen: { fontSize: 15, fontWeight: '800', color: tone.accent, marginBottom: 8 },
  label: { fontSize: 13, fontWeight: '800', color: tone.textSoft, marginBottom: 8 },
  input: { minHeight: 46, borderRadius: 8, borderWidth: 1, borderColor: tone.borderStrong, backgroundColor: tone.surface, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, marginBottom: 16, color: tone.text },
  searchInput: { minHeight: 40, borderRadius: 8, borderWidth: 1, borderColor: tone.border, backgroundColor: tone.surface, paddingHorizontal: 12, fontSize: 14, marginBottom: 8, color: tone.text },
  pickRow: { borderRadius: 8, borderWidth: 1, borderColor: tone.border, backgroundColor: tone.surface, padding: 10, marginBottom: 8 },
  pickRowActive: { borderColor: tone.accent, backgroundColor: tone.accentSoft },
  pickTitle: { color: tone.text, fontWeight: '800', fontSize: 13 },
  pickMeta: { color: tone.textMuted, marginTop: 2, fontSize: 12 },
  loadingStrip: { minHeight: 42, borderRadius: 8, backgroundColor: tone.accentSoft, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, marginBottom: 16 },
  loadingText: { color: tone.accent, fontWeight: '700', fontSize: 13 },
  textArea: { height: 92, textAlignVertical: 'top' },
  row: { flexDirection: 'row', gap: 12 },
  rowItem: { flex: 1 },
  conditionRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  conditionButton: { minHeight: 40, borderRadius: 8, borderWidth: 1, borderColor: tone.borderStrong, backgroundColor: tone.surface, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  conditionButtonActive: { backgroundColor: tone.accent, borderColor: tone.accent },
  conditionText: { color: tone.textSoft, fontSize: 12, fontWeight: '800' },
  conditionTextActive: { color: tone.onAccent },
  totalRow: { minHeight: 48, borderRadius: 8, backgroundColor: tone.accentSoft, paddingHorizontal: 14, marginBottom: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  totalLabel: { color: tone.accent, fontWeight: '800' },
  totalValue: { color: tone.accent, fontSize: 16, fontWeight: '800' },
  photoButton: { minHeight: 44, borderRadius: 8, borderWidth: 1, borderColor: tone.accentBorder, backgroundColor: tone.accentSoft, paddingHorizontal: 12, marginBottom: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  photoText: { color: tone.accent, fontWeight: '800', fontSize: 13 },
  photoTextReady: { color: tone.success },
  submit: { height: 48, borderRadius: 8, backgroundColor: tone.accent, alignItems: 'center', justifyContent: 'center' },
  submitText: { color: tone.onAccent, fontSize: 15, fontWeight: '800' },
  disabled: { opacity: 0.65 },
}));
