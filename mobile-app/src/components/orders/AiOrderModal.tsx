/**
 * "Type or speak the order" (2026-12-24): the salesman types, or dictates with the keyboard's microphone (English, Arabic, Hindi,
 * Urdu); the server's AI turns it into lines from the catalogue. He sees every line before adding it; unmatched lines are shown
 * so he can add them by hand.
 */
import React, { useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { AiOrderLine, decideAi, orderFromText } from '../../services/aiAssist';
import { themed, tone } from '../../theme';

export function AiOrderModal({ visible, onClose, onApply }: {
  visible: boolean; onClose: () => void;
  onApply: (lines: Array<{ productId: string; name: string; quantity: number; frequency: number }>) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ aiCallId: string; lines: AiOrderLine[] } | null>(null);
  const close = () => { setText(''); setDraft(null); setError(null); onClose(); };
  const analyse = async () => {
    setBusy(true); setError(null);
    try { const r = await orderFromText(text); setDraft({ aiCallId: r.aiCallId, lines: r.lines }); }
    catch (e: any) { setError(e?.message || 'The AI assistant is not available'); }
    finally { setBusy(false); }
  };
  const apply = () => {
    if (!draft) return;
    const matched = draft.lines.filter((l) => l.productId);
    onApply(matched.map((l) => ({ productId: l.productId as string, name: l.productName || l.asWritten || '', quantity: l.quantity, frequency: 0 })));
    decideAi(draft.aiCallId, matched.length === draft.lines.length);
    close();
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <View style={styles.card} testID="ai-order-modal">
          <Text style={styles.title}>Type or speak the order</Text>
          <Text style={styles.copy}>Tap the microphone on your keyboard to dictate. Example: "5 cartons Al Ain 1.5 litre, 2 boxes orange juice". AI suggests the lines; check them before adding.</Text>
          {!draft ? (
            <TextInput style={styles.input} value={text} onChangeText={setText} multiline placeholder="Order..." maxLength={4000} />
          ) : (
            <ScrollView style={{ maxHeight: 280 }}>
              {draft.lines.map((l, i) => (
                <View key={i} style={styles.line}>
                  <Text style={[styles.lineText, !l.productId && styles.unmatched]}>{l.quantity} x {l.productName || `${l.asWritten} (not found - add it by hand)`}</Text>
                  {l.unit ? <Text style={styles.unit}>{l.unit}</Text> : null}
                </View>
              ))}
              {!draft.lines.length && <Text style={styles.copy}>No order lines were found in the text.</Text>}
            </ScrollView>
          )}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={styles.row}>
            <TouchableOpacity style={styles.button} onPress={close}><Text style={styles.cancel}>Cancel</Text></TouchableOpacity>
            {!draft
              ? <TouchableOpacity style={[styles.button, styles.ok]} onPress={analyse} disabled={busy || text.trim().length < 3}>{busy ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.okText}>Suggest lines</Text>}</TouchableOpacity>
              : <TouchableOpacity style={[styles.button, styles.ok]} onPress={apply}><Text style={styles.okText}>Add to order</Text></TouchableOpacity>}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = themed(() => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: tone.overlay, justifyContent: 'center', padding: 20 },
  card: { backgroundColor: tone.surface, borderRadius: 10, padding: 18 },
  title: { fontSize: 17, fontWeight: '800', color: tone.text },
  copy: { marginTop: 6, marginBottom: 8, fontSize: 13, color: tone.textMuted },
  input: { minHeight: 110, textAlignVertical: 'top', borderWidth: 1, borderColor: tone.borderStrong, borderRadius: 8, padding: 10, fontSize: 15 },
  line: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: tone.border },
  lineText: { fontSize: 14, color: tone.text, flex: 1 },
  unmatched: { color: tone.warning },
  unit: { fontSize: 12, color: tone.textMuted, marginLeft: 8 },
  error: { marginTop: 8, color: tone.danger, fontSize: 13 },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 14 },
  button: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, minWidth: 90, alignItems: 'center' },
  ok: { backgroundColor: tone.special },
  cancel: { color: tone.textSoft, fontWeight: '700' },
  okText: { color: tone.onAccent, fontWeight: '800' },
}));
