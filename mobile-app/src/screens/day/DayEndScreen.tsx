import { setWorkingDay } from '../../services/workingDay';
import React, { useState } from 'react'; import { t } from '../../i18n';
import {
  View, Text, StyleSheet, TouchableOpacity, SafeAreaView,
  ScrollView, TextInput, Alert, ActivityIndicator, KeyboardAvoidingView, Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { settlementsAPI, shiftsAPI } from '../../services/api';
import { fieldDataSource } from '../../services/fieldDataSource';
import { CountList, useEndDayCounts } from '../stock/StockScreens';
import { resolveDepotWarehouse } from '../../services/stockOps';
import { themed, tone } from '../../theme';

export default function DayEndScreen() {
  const navigation = useNavigation();
  const [odometer, setOdometer] = useState('');
  const [expectedCash, setExpectedCash] = useState('');
  const [cashCollected, setCashCollected] = useState('');
  const [chequeTotal, setChequeTotal] = useState('');
  const [bankTransferTotal, setBankTransferTotal] = useState('');
  const counts = useEndDayCounts();
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [cashVerified, setCashVerified] = useState(false);
  const [varianceNotes, setVarianceNotes] = useState('');

  const handleEndDay = async () => {
    if (!odometer) {
      Alert.alert('Error', 'Please enter closing odometer reading');
      return;
    }
    if (!cashVerified) {
      Alert.alert('Error', 'You must verify and acknowledge total cash collected');
      return;
    }

    try {
      setLoading(true);

      const syncStatus = await fieldDataSource.getSyncStatus();
      const outstandingSync = (syncStatus.pending || 0) + (syncStatus.retrying || 0);
      if ((syncStatus.conflicts || 0) > 0) {
        Alert.alert('Resolve sync conflicts', 'There are unresolved sync conflicts. Open Sync Center before closing the day.');
        return;
      }
      if (outstandingSync > 0) {
        await fieldDataSource.syncNow().catch((error) => {
          console.warn('Pre-settlement sync failed; settlement will remain queued if offline:', error?.message || error);
        });
      }

      const expectedCashAmount = parseFloat(expectedCash || '0');
      const actualCashAmount = parseFloat(cashCollected || '0');
      const cashVariance = actualCashAmount - expectedCashAmount;
      // The server calculates opening / loaded / sold / expected stock from its ledger; the device only reports what it counted.
      const { items: countItems, error: countError } = counts.build();
      if (countError) {
        Alert.alert('Count the van stock', countError);
        return;
      }
      const inventoryItems = countItems;
      const warehouseId = await resolveDepotWarehouse();

      const settlement = await settlementsAPI.submit({
        warehouseId: warehouseId || undefined,
        expectedCash: expectedCashAmount,
        actualCountedCash: actualCashAmount,
        notes: [
          notes,
          `Cash variance: AED ${cashVariance.toFixed(2)}`,
          varianceNotes ? `Variance notes: ${varianceNotes}` : '',
        ].filter(Boolean).join('\n'),
        inventoryItems,
        collectionReferences: [],
        collectionTotals: {
          cash: actualCashAmount,
          cheque: parseFloat(chequeTotal || '0'),
          bankTransfer: parseFloat(bankTransferTotal || '0'),
        },
        expenses: [],
        denominations: [],
      });

      let shiftCloseError: string | null = null;
      await shiftsAPI.end({
        endOdometer: parseInt(odometer, 10),
        cashCollected: actualCashAmount,
        notes
      }).catch((error: any) => {
        shiftCloseError = error?.message || 'Unable to close shift';
        console.warn('Shift close failed after settlement submit:', shiftCloseError);
      });

      if (shiftCloseError) {
        Alert.alert(
          'Settlement submitted',
          `Settlement saved, but the shift could not be closed: ${shiftCloseError}. Location tracking remains on until your shift is closed.`
        );
        return;
      }

      // working day over: background location tracking stops (UAE PDPL working-hours limit)
      await setWorkingDay(false);

      Alert.alert('Success', `Settlement submitted${settlement?.offline ? ' and queued for sync' : ''}.`, [
        { text: 'OK', onPress: () => navigation.goBack() }
      ]);
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to close day');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('day.end')}</Text>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView 
        style={{ flex: 1 }} 
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView style={styles.content}>
          <View style={styles.card}>
            <View style={[styles.iconContainer, { backgroundColor: tone.dangerSoft }]}>
              <Ionicons name="speedometer-outline" size={32} color={tone.danger} />
            </View>
            <Text style={styles.cardTitle}>{t('day.vehicle')}</Text>
            
            <Text style={styles.label}>{t('day.closeOdo')}</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. 45350"
              keyboardType="numeric"
              value={odometer}
              onChangeText={setOdometer}
            />
          </View>

          <View style={styles.card}>
            <View style={[styles.iconContainer, { backgroundColor: tone.successSoft }]}>
              <Ionicons name="cash-outline" size={32} color={tone.success} />
            </View>
            <Text style={styles.cardTitle}>{t('day.cash')}</Text>
            <Text style={styles.description}>
              Enter the total physical cash collected today to reconcile with the back office.
            </Text>

            <Text style={styles.label}>{t('day.expectedCash')}</Text>
            <TextInput
              style={styles.input}
              placeholder="0.00"
              keyboardType="numeric"
              value={expectedCash}
              onChangeText={setExpectedCash}
            />
            
            <Text style={styles.label}>{t('day.cashCollected')}</Text>
            <TextInput
              style={styles.input}
              placeholder="0.00"
              keyboardType="numeric"
              value={cashCollected}
              onChangeText={setCashCollected}
            />

            <View style={styles.twoColumn}>
              <View style={styles.column}>
                <Text style={styles.label}>{t('day.cheques')}</Text>
                <TextInput
                  style={styles.input}
                  placeholder="0.00"
                  keyboardType="numeric"
                  value={chequeTotal}
                  onChangeText={setChequeTotal}
                />
              </View>
              <View style={styles.column}>
                <Text style={styles.label}>{t('day.transfer')}</Text>
                <TextInput
                  style={styles.input}
                  placeholder="0.00"
                  keyboardType="numeric"
                  value={bankTransferTotal}
                  onChangeText={setBankTransferTotal}
                />
              </View>
            </View>

            <View style={styles.varianceBox}>
              <Text style={styles.varianceLabel}>{t('day.cashVariance')}</Text>
              <Text style={styles.varianceValue}>
                AED {(parseFloat(cashCollected || '0') - parseFloat(expectedCash || '0')).toFixed(2)}
              </Text>
            </View>
            
            <TouchableOpacity 
              style={[styles.checkboxContainer, cashVerified && styles.checkboxActive]}
              onPress={() => setCashVerified(!cashVerified)}
            >
              <Ionicons 
                name={cashVerified ? "checkbox" : "square-outline"} 
                size={24} 
                color={cashVerified ? tone.success : tone.textFaint} 
              />
              <Text style={styles.checkboxText}>
                I confirm the physical cash matches this amount.
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.card}>
            <View style={[styles.iconContainer, { backgroundColor: tone.accentSoft }]}>
              <Ionicons name="sync-outline" size={32} color={tone.accent} />
            </View>
            <Text style={styles.cardTitle}>{t('day.syncGate')}</Text>
            <Text style={styles.description}>
              Pending orders, payments, visits, and returns are synced before the settlement is submitted. If the device is offline, the settlement is queued.
            </Text>
          </View>

          <View style={styles.card}>
            <View style={[styles.iconContainer, { backgroundColor: tone.accentSoft }]}>
              <Ionicons name="cube-outline" size={32} color={tone.accent} />
            </View>
            <Text style={styles.cardTitle}>{t('day.stockVariance')}</Text>
            {counts.fromCache && <Text style={styles.label}>{t('day.offlineCount')}</Text>}
            {counts.error ? <Text style={styles.label}>{counts.error}</Text> : <CountList lines={counts.lines} entries={counts.entries} set={counts.set} />}
          </View>

          <View style={styles.card}>
            <Text style={styles.label}>{t('day.endNotes')}</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder={t('day.endNotesPh')}
              multiline
              numberOfLines={3}
              value={notes}
              onChangeText={setNotes}
            />
            <Text style={styles.label}>{t('day.varianceNotes')}</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder={t('day.varianceNotesPh')}
              multiline
              numberOfLines={3}
              value={varianceNotes}
              onChangeText={setVarianceNotes}
            />
          </View>

          <TouchableOpacity 
            style={[styles.submitButton, (!odometer || !cashVerified) && styles.submitButtonDisabled]} 
            onPress={handleEndDay}
            disabled={loading || !odometer || !cashVerified}
          >
            {loading ? (
              <ActivityIndicator color={tone.onAccent} />
            ) : (
              <Text style={styles.submitButtonText}>{t('day.confirmEnd')}</Text>
            )}
          </TouchableOpacity>
          <View style={{ height: 40 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.raised },
  header: { 
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', 
    padding: 16, backgroundColor: tone.header, borderBottomWidth: 1, borderBottomColor: tone.header 
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: tone.onHeader },
  content: { padding: 16 },
  card: {
    backgroundColor: tone.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  iconContainer: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: tone.accentSoft,
    alignItems: 'center', justifyContent: 'center', marginBottom: 12
  },
  cardTitle: { fontSize: 18, fontWeight: '600', color: tone.text, marginBottom: 16 },
  description: { fontSize: 14, color: tone.textMuted, marginBottom: 16, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '500', color: tone.textMuted, marginBottom: 8 },
  input: {
    backgroundColor: tone.bg,
    borderWidth: 1,
    borderColor: tone.borderStrong,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    marginBottom: 16,
    color: tone.text
  },
  textArea: { height: 80, textAlignVertical: 'top' },
  checkboxContainer: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: tone.bg,
    padding: 12, borderRadius: 8, borderWidth: 1, borderColor: tone.border
  },
  checkboxActive: { borderColor: tone.success, backgroundColor: tone.successSoft },
  checkboxText: { marginLeft: 12, fontSize: 14, color: tone.textSoft, flex: 1 },
  twoColumn: { flexDirection: 'row', gap: 12 },
  column: { flex: 1 },
  varianceBox: {
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: tone.bg,
    borderWidth: 1,
    borderColor: tone.border,
    paddingHorizontal: 12,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  varianceLabel: { color: tone.textMuted, fontWeight: '700' },
  varianceValue: { color: tone.text, fontWeight: '800' },
  stockArea: { height: 120, textAlignVertical: 'top' },
  submitButton: {
    backgroundColor: tone.danger,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  submitButtonDisabled: { backgroundColor: tone.dangerBorder },
  submitButtonText: { color: tone.onAccent, fontSize: 16, fontWeight: '700' }
}));
