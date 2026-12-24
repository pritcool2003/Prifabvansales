/** Reason picker for skipping a planned outlet (essential gap, 2026-12-24). */
import React, { useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SKIP_REASONS } from '../../services/visitSkips';

export function SkipVisitModal({ visible, customerName, onCancel, onSave }: {
  visible: boolean; customerName: string; onCancel: () => void;
  onSave: (reasonCode: string, note: string) => Promise<string | null>;
}) {
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const close = () => { setReason(null); setNote(''); setError(null); onCancel(); };
  const save = async () => {
    if (!reason) { setError('Choose a reason'); return; }
    setSaving(true);
    const problem = await onSave(reason, note);
    setSaving(false);
    if (problem) { setError(problem); return; }
    setReason(null); setNote(''); setError(null);
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <View style={styles.card} testID="skip-visit-modal">
          <Text style={styles.title}>Skip visit</Text>
          <Text style={styles.copy}>Why are you not visiting {customerName} today? Your supervisor sees the reason.</Text>
          <ScrollView style={{ maxHeight: 300 }}>
            {SKIP_REASONS.map((r) => (
              <TouchableOpacity key={r.code} style={[styles.reason, reason === r.code && styles.reasonOn]} onPress={() => setReason(r.code)} accessibilityRole="radio" accessibilityState={{ selected: reason === r.code }}>
                <Text style={[styles.reasonText, reason === r.code && styles.reasonTextOn]}>{r.label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          <TextInput style={styles.input} value={note} onChangeText={setNote} placeholder={reason === 'OTHER' ? 'Note (required)' : 'Note (optional)'} maxLength={500} />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={styles.row}>
            <TouchableOpacity style={styles.button} onPress={close}><Text style={styles.cancel}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.button, styles.ok]} onPress={save} disabled={saving}>{saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.okText}>Skip visit</Text>}</TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 10, padding: 18 },
  title: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  copy: { marginTop: 6, marginBottom: 8, fontSize: 13, color: '#475569' },
  reason: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, padding: 10, marginTop: 6 },
  reasonOn: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  reasonText: { color: '#334155', fontSize: 14 },
  reasonTextOn: { color: '#1D4ED8', fontWeight: '700' },
  input: { marginTop: 12, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, padding: 10, fontSize: 15 },
  error: { marginTop: 8, color: '#DC2626', fontSize: 13 },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 14 },
  button: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, minWidth: 90, alignItems: 'center' },
  ok: { backgroundColor: '#B45309' },
  cancel: { color: '#334155', fontWeight: '700' },
  okText: { color: '#FFFFFF', fontWeight: '800' },
});
