/**
 * Messages (competitor coverage, 2026-12-24): broadcasts and direct messages from supervisors / the office, replies, and new
 * messages to a supervisor. The inbox is cached for offline reading; replies are queued and sent when the phone syncs.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { apiClient } from '../../services/api';
import { syncEngine } from '../../services/syncEngine';
import { createClientRequestId } from '../../services/clientRequestId';
import { themed, tone } from '../../theme';

const cacheKeyFor = (accountId: string | null) => (accountId ? `vansales.messages:v1:${accountId}` : null);

export default function MessagesScreen() {
  const navigation = useNavigation<any>();
  const [messages, setMessages] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [newText, setNewText] = useState('');
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [newTo, setNewTo] = useState<string | null>(null);

  const load = useCallback(async () => {
    const cacheKey = cacheKeyFor(apiClient.getSessionAccountId());
    try {
      const [m, c] = await Promise.all([apiClient.request('/messages'), apiClient.request('/messages/contacts')]);
      setMessages(m); setContacts(c); setOffline(false);
      if (cacheKey) await AsyncStorage.setItem(cacheKey, JSON.stringify({ m, c }));
      const unread = m.filter((x: any) => !x.read).map((x: any) => x.id);
      if (unread.length) apiClient.request('/messages/read', { method: 'POST', body: JSON.stringify({ ids: unread }) }).catch(() => undefined);
    } catch {
      setOffline(true);
      if (cacheKey) {
        try { const cached = JSON.parse((await AsyncStorage.getItem(cacheKey)) || 'null'); if (cached) { setMessages(cached.m); setContacts(cached.c); } } catch { /* nothing cached */ }
      }
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const threads = useMemo(() => {
    const map: Record<string, any[]> = {};
    for (const m of messages) (map[m.threadId || m.id] ||= []).push(m);
    return Object.keys(map).map((id) => ({ id, list: map[id].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt)) }))
      .sort((a, b) => +new Date(b.list[b.list.length - 1].createdAt) - +new Date(a.list[a.list.length - 1].createdAt));
  }, [messages]);

  const queue = async (payload: Record<string, any>) => {
    const threadKey = payload.threadId ? String(payload.threadId) : null;
    const body = (threadKey ? replyText[threadKey] || '' : newText).trim();
    if (!body) return;
    const clientRequestId = createClientRequestId('messages');
    try {
      await syncEngine.queueSync('messages', clientRequestId, 'create', { ...payload, body }, clientRequestId);
      setMessages((list) => [...list, { id: clientRequestId, ...payload, body, createdAt: new Date().toISOString(), read: true, pending: true, sender: { name: 'Me' } }]);
      if (threadKey) {
        setReplyText((prev) => ({ ...prev, [threadKey]: '' }));
      } else {
        setNewText('');
        setNewTo(null);
      }
    } catch (e: any) { Alert.alert('Not sent', e?.message || 'Could not queue the message'); }
  };

  const title = (m: any) => (m.recipientId === null ? 'Broadcast' : m.sender?.name === 'Me' ? `To ${m.recipient?.name || 'supervisor'}` : m.sender?.name || 'Message');

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
        </TouchableOpacity>
        <Text style={styles.title}>Messages{offline ? ' · offline' : ''}</Text>
        <TouchableOpacity
          onPress={() => setNewTo(newTo ? null : contacts[0]?.id || null)}
          testID="new-message"
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="New message"
        >
          <Ionicons name="create-outline" size={24} color={tone.onHeader} />
        </TouchableOpacity>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.body} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />} keyboardShouldPersistTaps="handled">
        {loading && <ActivityIndicator color={tone.accent} style={{ marginTop: 24 }} />}
        {newTo !== null && (
          <View style={styles.card}>
            <Text style={styles.label}>To</Text>
            <View style={styles.wrap}>{contacts.map((c) => (
              <TouchableOpacity key={c.id} style={[styles.chip, newTo === c.id && styles.chipOn]} onPress={() => setNewTo(c.id)}><Text style={[styles.chipText, newTo === c.id && styles.chipTextOn]}>{c.name}</Text></TouchableOpacity>
            ))}</View>
            <TextInput style={styles.input} value={newText} onChangeText={setNewText} placeholder="Message" placeholderTextColor={tone.textFaint} multiline maxLength={2000} />
            <TouchableOpacity style={[styles.send, !newTo && { opacity: 0.5 }]} onPress={() => queue({ recipientId: newTo })} disabled={!newTo}><Text style={styles.sendText}>Send</Text></TouchableOpacity>
          </View>
        )}
        {threads.map((t) => {
          const first = t.list[0]; const last = t.list[t.list.length - 1];
          const unread = t.list.some((m) => !m.read);
          return (
            <View key={t.id} style={[styles.card, first.priority === 'URGENT' && styles.urgent]}>
              <TouchableOpacity onPress={() => setOpen(open === t.id ? null : t.id)}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.threadTitle, unread && { color: tone.accent }]}>{first.priority === 'URGENT' ? '⚠ ' : ''}{title(first)}</Text>
                  <Text style={styles.meta}>{new Date(last.createdAt).toLocaleString()}</Text>
                </View>
                <Text style={styles.preview} numberOfLines={open === t.id ? undefined : 2}>{last.body}</Text>
              </TouchableOpacity>
              {open === t.id && (
                <>
                  {t.list.slice(0, -1).map((m) => <Text key={m.id} style={styles.older}>{m.sender?.name}: {m.body}</Text>)}
                  <TextInput style={styles.input} value={replyText[t.id] || ''} onChangeText={(v) => setReplyText((prev) => ({ ...prev, [t.id]: v }))} placeholder="Reply" placeholderTextColor={tone.textFaint} multiline maxLength={2000} />
                  <TouchableOpacity style={styles.send} onPress={() => queue({ threadId: t.id })}><Text style={styles.sendText}>Reply</Text></TouchableOpacity>
                </>
              )}
            </View>
          );
        })}
        {!loading && !threads.length && <Text style={styles.empty}>No messages.</Text>}
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, backgroundColor: tone.header, borderBottomWidth: 1, borderBottomColor: tone.header },
  title: { fontSize: 18, fontWeight: '800', color: tone.onHeader },
  body: { padding: 12, paddingBottom: 48 },
  card: { backgroundColor: tone.surface, borderRadius: 10, borderWidth: 1, borderColor: tone.border, padding: 12, marginBottom: 10 },
  urgent: { borderColor: tone.dangerBorder, backgroundColor: tone.dangerSoft },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  threadTitle: { fontWeight: '800', color: tone.text, flex: 1, marginRight: 8 },
  meta: { fontSize: 11, color: tone.textMuted },
  preview: { marginTop: 4, color: tone.textSoft },
  older: { marginTop: 6, color: tone.textMuted, fontSize: 13 },
  label: { fontWeight: '700', marginBottom: 6, color: tone.text },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: tone.borderStrong },
  chipOn: { backgroundColor: tone.accent, borderColor: tone.accent },
  chipText: { color: tone.textSoft, fontWeight: '600' },
  chipTextOn: { color: tone.onAccent },
  input: { marginTop: 10, borderWidth: 1, borderColor: tone.borderStrong, borderRadius: 8, padding: 10, minHeight: 44, backgroundColor: tone.surface, color: tone.text },
  send: { marginTop: 8, backgroundColor: tone.accent, borderRadius: 8, paddingVertical: 10, alignItems: 'center' },
  sendText: { color: tone.onAccent, fontWeight: '800' },
  empty: { textAlign: 'center', color: tone.textMuted, marginTop: 24 },
}));
