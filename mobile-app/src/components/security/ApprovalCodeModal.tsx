/**
 * Supervisor approval code entry (competitor coverage, 2026-12-24), used for check-in outside the geofence and for orders over
 * the credit limit. Works on Android and iOS (no Alert.prompt) and offline: the code is checked on the device, then redeemed
 * by the server when the work syncs.
 */
import React, { useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ApprovalType, checkApprovalCode } from '../../services/approvalCodes';
import { themed, tone } from '../../theme';

export function ApprovalCodeModal({ visible, type, customerId, amountNeeded, onCancel, onAccepted }: {
  visible: boolean; type: ApprovalType; customerId: string; amountNeeded?: number;
  onCancel: () => void; onAccepted: (approval: { code: string; maxAmount?: number }) => void;
}) {
  const [code, setCode] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const submit = async () => {
    setChecking(true);
    const maxAmount = type === 'CREDIT_LIMIT' ? Number(amount) : undefined;
    const problem = await checkApprovalCode({ type, customerId, code, maxAmount: maxAmount ?? null, amountNeeded });
    setChecking(false);
    if (problem) { setError(problem); return; }
    setError(null); setCode(''); setAmount('');
    onAccepted({ code: code.replace(/\D/g, ''), maxAmount });
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.card} testID="approval-code-modal">
          <Text style={styles.title}>Supervisor approval code</Text>
          <Text style={styles.copy}>
            {type === 'CREDIT_LIMIT'
              ? `This order is ${Number(amountNeeded || 0).toFixed(2)} AED over the credit limit. Enter the code and the amount your supervisor approved.`
              : 'You are outside the store area. Enter the code your supervisor gave you for this customer.'}
          </Text>
          <TextInput style={styles.input} value={code} onChangeText={setCode} placeholder="6-digit code" keyboardType="number-pad" maxLength={6} autoFocus />
          {type === 'CREDIT_LIMIT' && <TextInput style={styles.input} value={amount} onChangeText={setAmount} placeholder="Approved amount (AED)" keyboardType="decimal-pad" />}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={styles.row}>
            <TouchableOpacity style={styles.button} onPress={() => { setError(null); onCancel(); }}><Text style={styles.cancel}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.button, styles.ok]} onPress={submit} disabled={checking}>{checking ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.okText}>Use code</Text>}</TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = themed(() => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: tone.overlay, justifyContent: 'center', padding: 24 },
  card: { backgroundColor: tone.surface, borderRadius: 10, padding: 18 },
  title: { fontSize: 17, fontWeight: '800', color: tone.text },
  copy: { marginTop: 6, fontSize: 13, color: tone.textMuted },
  input: { marginTop: 12, borderWidth: 1, borderColor: tone.borderStrong, borderRadius: 8, padding: 10, fontSize: 16 },
  error: { marginTop: 8, color: tone.danger, fontSize: 13 },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 14 },
  button: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, minWidth: 90, alignItems: 'center' },
  ok: { backgroundColor: tone.accent },
  cancel: { color: tone.textSoft, fontWeight: '700' },
  okText: { color: tone.onAccent, fontWeight: '800' },
}));
