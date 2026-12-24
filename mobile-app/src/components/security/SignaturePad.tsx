/**
 * Customer e-signature capture (competitor coverage, 2026-12-24). Draws with react-native-svg and returns the raw stroke
 * points; the server validates them and renders the SVG itself.
 */
import React, { useMemo, useRef, useState } from 'react';
import { Modal, PanResponder, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

const W = 320; const H = 180;

export function SignatureModal({ visible, title, onCancel, onDone }: { visible: boolean; title?: string; onCancel: () => void; onDone: (s: { signerName: string; strokes: number[][][]; width: number; height: number }) => void }) {
  const [strokes, setStrokes] = useState<number[][][]>([]);
  const [name, setName] = useState('');
  const current = useRef<number[][]>([]);
  const [, force] = useState(0);
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v * 10) / 10));
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => { current.current = [[clamp(e.nativeEvent.locationX, W), clamp(e.nativeEvent.locationY, H)]]; force((n) => n + 1); },
    onPanResponderMove: (e) => { current.current.push([clamp(e.nativeEvent.locationX, W), clamp(e.nativeEvent.locationY, H)]); force((n) => n + 1); },
    onPanResponderRelease: () => { const s = current.current; current.current = []; if (s.length) setStrokes((list) => [...list, s]); },
  }), []);
  const d = (s: number[][]) => s.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ');
  const reset = () => { setStrokes([]); current.current = []; };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.card} testID="signature-modal">
          <Text style={styles.title}>{title || 'Customer signature'}</Text>
          <View style={styles.pad} {...responder.panHandlers}>
            <Svg width={W} height={H}>
              {strokes.map((s, i) => <Path key={i} d={d(s)} stroke="#111827" strokeWidth={2.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />)}
              {current.current.length > 0 && <Path d={d(current.current)} stroke="#111827" strokeWidth={2.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
            </Svg>
          </View>
          <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Name of the person signing" maxLength={120} />
          <View style={styles.row}>
            <TouchableOpacity style={styles.button} onPress={reset}><Text style={styles.cancel}>Clear</Text></TouchableOpacity>
            <TouchableOpacity style={styles.button} onPress={() => { reset(); onCancel(); }}><Text style={styles.cancel}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.button, styles.ok]} disabled={!strokes.length || !name.trim()} onPress={() => { onDone({ signerName: name.trim(), strokes, width: W, height: H }); reset(); setName(''); }}>
              <Text style={styles.okText}>Save</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 10, padding: 16 },
  title: { fontSize: 17, fontWeight: '800', color: '#0F172A', marginBottom: 10 },
  pad: { width: W, height: H, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, backgroundColor: '#F8FAFC' },
  input: { marginTop: 10, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, padding: 10, width: W },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 12 },
  button: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, minWidth: 70, alignItems: 'center' },
  ok: { backgroundColor: '#2563EB' },
  cancel: { color: '#334155', fontWeight: '700' },
  okText: { color: '#FFFFFF', fontWeight: '800' },
});
