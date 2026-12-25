import { getServerRef } from '../../services/customerIdentity'; import { t } from '../../i18n'; import { paymentTerminals } from '../../services/payments/paymentTerminal';
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { collectionsAPI, creditAPI } from '../../services/api';
import { fieldDataSource } from '../../services/fieldDataSource';
import {
  describeStatementFreshness,
  selectableInvoices,
  validateCollectionAmount,
  SelectableInvoice,
} from '../../services/collectionEntry';
// AI cheque reading (2026-12-24, online): fills the cheque number and amount from a photo; the salesman checks them
import { aiReady, decideAi, readCheque } from '../../services/aiAssist';
import { deviceService } from '../../services/device';
import { themed, tone } from '../../theme';

const METHODS = ['CASH', 'CHEQUE', 'BANK_TRANSFER', 'CARD', 'VOUCHER'];

type StatementInfo = { statement: any; cached: boolean; asOf: string | null };

/**
 * M4.4.5B: single-invoice collection entry. The customer and the invoice can only be CHOSEN: open invoices and their
 * outstanding balances come from the server customer statement (cached copy when offline, clearly labelled). The server
 * stays authoritative: a stale balance can still be refused when the collection syncs.
 */
export default function NewCollectionScreen() {
  const navigation = useNavigation<any>();
  const [customerRef, setCustomerRef] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('CASH');
  const [reference, setReference] = useState('');
  const [terminalProvider, setTerminalProvider] = useState('');
  const [authCode, setAuthCode] = useState('');
  const [cardLast4, setCardLast4] = useState('');
  const [notes, setNotes] = useState('');
  const [aiCheque, setAiCheque] = useState(false);
  const [chequeBusy, setChequeBusy] = useState(false);
  useEffect(() => { aiReady('CHEQUE_READING').then(setAiCheque).catch(() => setAiCheque(false)); }, []);
  const readChequePhoto = async () => {
    let uri: string | undefined;
    try { uri = (await deviceService.capturePhoto({ quality: 0.7 } as any))?.uri; } catch (e: any) { Alert.alert('Camera', e?.message || 'The camera is not available'); return; }
    if (!uri) return;
    setChequeBusy(true);
    try {
      const r = await readCheque(uri);
      if (r.chequeNumber) setReference(r.chequeNumber);
      if (r.amount && !amount) setAmount(String(r.amount));
      const extra = [r.bankName ? `Bank: ${r.bankName}` : '', r.chequeDate ? `Cheque date: ${r.chequeDate}` : ''].filter(Boolean).join(', ');
      if (extra) setNotes((n) => (n ? `${n}\n${extra}` : extra));
      Alert.alert('Cheque read by AI', `Check the cheque number${r.amount ? ' and amount' : ''} against the cheque.${r.warnings?.length ? `\n${r.warnings.join('\n')}` : ''}`);
      decideAi(r.aiCallId, true);
    } catch (e: any) { Alert.alert('Cheque', e?.message || 'The AI assistant is not available'); } finally { setChequeBusy(false); }
  };
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false); // a second tap must not create a second collection while one is being saved
  const [loadingCustomers, setLoadingCustomers] = useState(true);
  const [customers, setCustomers] = useState<any[]>([]);
  const [customerQuery, setCustomerQuery] = useState('');
  const [info, setInfo] = useState<StatementInfo | null>(null);
  const [statementLoading, setStatementLoading] = useState(false);
  const [statementError, setStatementError] = useState('');
  const statementRequest = useRef(0);

  useEffect(() => {
    fieldDataSource.getCustomers().catch(() => []).then(setCustomers).finally(() => setLoadingCustomers(false));
  }, []);

  const filteredCustomers = useMemo(() => {
    const query = customerQuery.trim().toLowerCase();
    if (!query) return customers.slice(0, 8);
    return customers.filter((customer) =>
      String(customer.name || '').toLowerCase().includes(query) ||
      String(customer.customerCode || customer.customer_code || customer.id || '').toLowerCase().includes(query)
    ).slice(0, 8);
  }, [customers, customerQuery]);

  const loadStatement = async (ref: string) => {
    const request = ++statementRequest.current;
    setStatementLoading(true); setStatementError(''); setInfo(null); setInvoiceId('');
    try {
      const result = await creditAPI.getStatement(ref);
      if (request !== statementRequest.current) return; // a newer customer was chosen meanwhile
      setInfo({ statement: result.statement, cached: !!result.cached, asOf: result.asOf || null });
    } catch (error: any) {
      if (request !== statementRequest.current) return;
      setStatementError(error?.message || 'Could not load the open invoices for this customer.');
    } finally {
      if (request === statementRequest.current) setStatementLoading(false);
    }
  };

  const chooseCustomer = (item: any) => {
    const ref = getServerRef(item);
    if (!ref) { Alert.alert('Not synchronised yet', 'This record has not been synchronised with the server yet. Sync first, then select it.'); return; }
    setCustomerRef(ref); setCustomerName(String(item.name || ''));
    loadStatement(ref);
  };

  const invoices: SelectableInvoice[] = useMemo(() => selectableInvoices(info?.statement), [info]);
  const selectedInvoice = invoices.find((invoice) => invoice.id === invoiceId) || null;
  const freshness = info ? describeStatementFreshness({ cached: info.cached, asOf: info.asOf }) : null;
  const check = validateCollectionAmount(amount, selectedInvoice?.outstanding);
  const canSubmit = !!customerRef && !!selectedInvoice && check.ok;
  const amountMessage = amount.trim() && !check.ok && check.code !== 'NO_INVOICE' ? check.error : '';

  const submit = async () => {
    if (submitting.current) return;
    if (!customerRef || !selectedInvoice) { Alert.alert('Missing details', 'Choose a customer and one of their open invoices.'); return; }
    if (!check.ok) { Alert.alert('Check the amount', check.error); return; }
    if (method === 'VOUCHER' && !reference.trim()) { Alert.alert('Voucher number', 'Enter the voucher number in the reference field.'); return; }
    submitting.current = true;
    try {
      setSaving(true);
      // spec gap #14: card collections go through the payment terminal boundary, which validates the slip (6-character approval code, last 4 digits)
      const terminalRef = method === 'CARD'
        ? (await paymentTerminals.get().charge({ amount: check.amount as number, currency: 'AED', reference: selectedInvoice.id }, { provider: terminalProvider, authCode, cardLast4, slipReference: reference })).referenceNumber
        : reference.trim();

      const result: any = await collectionsAPI.create({
        invoiceId: selectedInvoice.id,
        customerId: customerRef,
        amount: check.amount,
        method,
        referenceNumber: terminalRef || undefined,
        notes: notes.trim() || undefined,
        collectedAt: new Date().toISOString(),
      });
      const queued = result?.offline === true;
      Alert.alert(
        queued ? 'Saved on this device' : 'Collection recorded',
        queued
          ? 'This collection is stored on this device and is not yet confirmed by the server. It is sent when you are online; check Sync status for the result. The server can still refuse it, for example if the invoice was paid in the meantime.'
          : `The server recorded this collection${result?.receiptNo ? ` (receipt ${result.receiptNo})` : ''}.`,
        [{ text: 'OK', onPress: () => navigation.goBack() }]
      );
    } catch (error: any) {
      Alert.alert('Collection failed', error?.message || 'Unable to save this collection.');
    } finally {
      setSaving(false);
      submitting.current = false;
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
        </TouchableOpacity>
        <Text style={styles.title}>{t('col.title')}</Text>
        <View style={{ width: 28 }} />
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.label}>{t('common.customer')}</Text>
          {customerRef ? <Text style={styles.chosen} testID="chosen-customer">{customerName || customerRef}</Text> : null}
          <TextInput style={styles.searchInput} value={customerQuery} onChangeText={setCustomerQuery} placeholder={t('col.searchCustomer')} autoCapitalize="none" />
          {loadingCustomers ? (
            <View style={styles.loadingStrip}><ActivityIndicator color={tone.accent} /><Text style={styles.loadingText}>{t('col.loadingCustomers')}</Text></View>
          ) : null}
          <FlatList
            data={filteredCustomers}
            keyExtractor={(item) => item.id}
            scrollEnabled={false}
            renderItem={({ item }) => (
              <TouchableOpacity style={[styles.pickRow, customerRef && customerRef === getServerRef(item) && styles.pickRowActive]} onPress={() => chooseCustomer(item)}>
                <Text style={styles.pickTitle}>{item.name}</Text>
                <Text style={styles.pickMeta}>{item.customerCode || item.customer_code || item.phone || item.id}</Text>
              </TouchableOpacity>
            )}
          />

          {customerRef ? (
            <View>
              <Text style={styles.label}>{t('col.openInvoice')}</Text>
              {statementLoading ? (
                <View style={styles.loadingStrip}><ActivityIndicator color={tone.accent} /><Text style={styles.loadingText}>{t('col.loadingInvoices')}</Text></View>
              ) : null}
              {freshness ? (
                <View style={[styles.freshness, freshness.advisory && styles.freshnessAdvisory]} testID="statement-freshness">
                  <Text style={[styles.freshnessText, freshness.advisory && styles.freshnessTextAdvisory]}>{freshness.text}</Text>
                </View>
              ) : null}
              {statementError ? (
                <View style={styles.errorBox} testID="statement-error">
                  <Text style={styles.errorText}>{statementError}</Text>
                  <Text style={styles.errorText}>{t('col.connectOnce')}</Text>
                  <TouchableOpacity style={styles.retry} onPress={() => customerRef && loadStatement(customerRef)}><Text style={styles.retryText}>{t('common.tryAgain')}</Text></TouchableOpacity>
                </View>
              ) : null}
              {info && invoices.length === 0 ? (
                <Text style={styles.empty} testID="no-invoices">{t('col.noOpenInvoice')}</Text>
              ) : null}
              <FlatList
                data={invoices}
                keyExtractor={(item) => item.id}
                scrollEnabled={false}
                renderItem={({ item }) => (
                  <TouchableOpacity style={[styles.pickRow, invoiceId === item.id && styles.pickRowActive]} onPress={() => setInvoiceId(item.id)}>
                    <Text style={styles.pickTitle}>{item.invoiceNo}</Text>
                    <Text style={styles.pickMeta}>Outstanding AED {item.outstanding.toFixed(2)}{item.grandTotal !== null ? ` of ${item.grandTotal.toFixed(2)}` : ''} | {item.status.replace('_', ' ')}{item.ageDays !== null ? ` | ${item.ageDays} days` : ''}</Text>
                  </TouchableOpacity>
                )}
              />
            </View>
          ) : null}

          <Text style={styles.label}>{t('col.amount')}</Text>
          <TextInput style={[styles.input, amountMessage ? styles.inputError : null]} value={amount} onChangeText={setAmount} placeholder="0.00" keyboardType="decimal-pad" />
          {selectedInvoice ? <Text style={styles.hint}>Outstanding on {selectedInvoice.invoiceNo}: AED {selectedInvoice.outstanding.toFixed(2)}</Text> : <Text style={styles.hint}>{t('col.chooseInvoice')}</Text>}
          {amountMessage ? <Text style={styles.fieldError} testID="amount-error">{amountMessage}</Text> : null}

          <Text style={styles.label}>{t('col.method')}</Text>
          <View style={styles.methodGrid}>
            {METHODS.map((option) => (
              <TouchableOpacity
                key={option}
                style={[styles.methodButton, method === option && styles.methodButtonActive]}
                onPress={() => setMethod(option)}
              >
                <MaterialIcons name={option === 'CASH' ? 'payments' : option === 'CHEQUE' ? 'receipt' : option === 'VOUCHER' ? 'card-giftcard' : 'account-balance'} size={18} color={method === option ? tone.onAccent : tone.textSoft} />
                <Text style={[styles.methodText, method === option && styles.methodTextActive]}>{option.replace('_', ' ')}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {method === 'CHEQUE' && aiCheque ? (
            <TouchableOpacity style={[styles.input, { justifyContent: 'center', borderColor: tone.special }]} onPress={readChequePhoto} disabled={chequeBusy} testID="ai-read-cheque">
              <Text style={{ color: tone.special, fontWeight: '700' }}>{chequeBusy ? 'Reading…' : 'Read cheque from photo (AI)'}</Text>
            </TouchableOpacity>
          ) : null}
          <Text style={styles.label}>{t('col.reference')}</Text>
          <TextInput style={styles.input} value={reference} onChangeText={setReference} placeholder={t('col.referencePh')} autoCapitalize="none" />

          {method === 'CARD' ? (
            <View style={styles.cardBox}>
              <Text style={styles.label}>{t('col.terminal')}</Text>
              <TextInput style={styles.input} value={terminalProvider} onChangeText={setTerminalProvider} placeholder={t('col.terminalPh')} autoCapitalize="none" />
              <Text style={styles.label}>{t('col.authCode')}</Text>
              <TextInput style={styles.input} value={authCode} onChangeText={setAuthCode} placeholder={t('col.authCodePh')} autoCapitalize="characters" />
              <Text style={styles.label}>{t('col.last4')}</Text>
              <TextInput style={styles.input} value={cardLast4} onChangeText={setCardLast4} placeholder="1234" keyboardType="number-pad" maxLength={4} />
            </View>
          ) : null}

          <Text style={styles.label}>{t('common.notes')}</Text>
          <TextInput style={[styles.input, styles.textArea]} value={notes} onChangeText={setNotes} placeholder={t('col.notesPh')} multiline />

          <TouchableOpacity style={[styles.submit, (saving || !canSubmit) && styles.disabled]} onPress={submit} disabled={saving || !canSubmit} testID="save-collection">
            {saving ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.submitText}>{t('col.save')}</Text>}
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
  label: { fontSize: 13, fontWeight: '800', color: tone.textSoft, marginBottom: 8 },
  chosen: { fontSize: 15, fontWeight: '800', color: tone.accent, marginBottom: 8 },
  input: { minHeight: 46, borderRadius: 8, borderWidth: 1, borderColor: tone.borderStrong, backgroundColor: tone.surface, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, marginBottom: 8, color: tone.text },
  inputError: { borderColor: tone.danger },
  hint: { color: tone.textMuted, fontSize: 12, marginBottom: 8 },
  fieldError: { color: tone.danger, fontSize: 12, fontWeight: '700', marginBottom: 12 },
  searchInput: { minHeight: 40, borderRadius: 8, borderWidth: 1, borderColor: tone.border, backgroundColor: tone.surface, paddingHorizontal: 12, fontSize: 14, marginBottom: 8, color: tone.text },
  pickRow: { borderRadius: 8, borderWidth: 1, borderColor: tone.border, backgroundColor: tone.surface, padding: 10, marginBottom: 8 },
  pickRowActive: { borderColor: tone.accent, backgroundColor: tone.accentSoft },
  pickTitle: { color: tone.text, fontWeight: '800', fontSize: 13 },
  pickMeta: { color: tone.textMuted, marginTop: 2, fontSize: 12 },
  loadingStrip: { minHeight: 42, borderRadius: 8, backgroundColor: tone.accentSoft, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, marginBottom: 12 },
  loadingText: { color: tone.accent, fontWeight: '700', fontSize: 13 },
  freshness: { borderRadius: 8, backgroundColor: tone.successSoft, padding: 10, marginBottom: 8 },
  freshnessAdvisory: { backgroundColor: tone.warningSoft },
  freshnessText: { color: tone.success, fontSize: 12, fontWeight: '600' },
  freshnessTextAdvisory: { color: tone.warning },
  errorBox: { borderRadius: 8, backgroundColor: tone.dangerSoft, padding: 10, marginBottom: 8 },
  errorText: { color: tone.danger, fontSize: 12, marginBottom: 4 },
  retry: { alignSelf: 'flex-start', paddingVertical: 6 },
  retryText: { color: tone.accent, fontWeight: '800', fontSize: 13 },
  empty: { color: tone.textMuted, fontSize: 13, marginBottom: 12 },
  textArea: { height: 92, textAlignVertical: 'top' },
  methodGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16 },
  methodButton: { minHeight: 42, borderRadius: 8, borderWidth: 1, borderColor: tone.borderStrong, backgroundColor: tone.surface, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  methodButtonActive: { backgroundColor: tone.accent, borderColor: tone.accent },
  methodText: { fontSize: 12, fontWeight: '800', color: tone.textSoft },
  methodTextActive: { color: tone.onAccent },
  cardBox: { borderRadius: 8, borderWidth: 1, borderColor: tone.accentBorder, backgroundColor: tone.accentSoft, padding: 12, marginBottom: 16 },
  submit: { height: 48, borderRadius: 8, backgroundColor: tone.accent, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  submitText: { color: tone.onAccent, fontSize: 15, fontWeight: '800' },
  disabled: { opacity: 0.5 },
}));
