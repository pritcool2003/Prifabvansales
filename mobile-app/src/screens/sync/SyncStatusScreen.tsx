import React, { useCallback, useEffect, useRef, useState } from 'react'; import { t } from '../../i18n';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { fieldDataSource, isMobilePreviewRuntime } from '../../services/fieldDataSource';
import { subscribeSyncStatus } from '../../services/syncStatus';

type QueueItem = {
  id: string;
  tableName: string;
  action: string;
  status: string;
  retryCount: number;
  errorMessage?: string;
  createdAt?: Date;
  entityName?: string;
  conflictDetails?: {
    reason: string;
    suggestedAction: string;
  };
};

export default function SyncStatusScreen() {
  const navigation = useNavigation();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState<any>(null);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'ok' | 'error' | 'auth'; text: string } | null>(null);
  const [enginePhase, setEnginePhase] = useState<string>('idle');
  const busy = useRef(false); // one sync at a time: repeated taps must not start overlapping runs

  useEffect(() => subscribeSyncStatus((st) => setEnginePhase(st.phase)), []);

  const load = useCallback(async () => {
    const current = await fieldDataSource.getSyncStatus();
    setStatus(current);

    if (isMobilePreviewRuntime) {
      setItems([]);
    } else {
      const { syncEngine } = require('../../services/syncEngine');
      setItems(await syncEngine.getQueueItems());
    }
  }, []);

  useEffect(() => {
    load().catch((error) => Alert.alert('Sync status unavailable', error.message)).finally(() => setLoading(false));
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  const runSync = async (startedText: string, okText: string) => {
    if (busy.current) { setFeedback({ kind: 'info', text: 'A sync is already running. Please wait.' }); return; }
    busy.current = true;
    setSyncing(true);
    setFeedback({ kind: 'info', text: startedText });
    try {
      await fieldDataSource.syncNow();
      await load();
      const { getSyncStatus } = require('../../services/syncStatus');
      const st = getSyncStatus();
      if (st.phase === 'auth_required' && (!st.reason || st.reason === 'sign_in_required')) {
        setFeedback({ kind: 'auth', text: 'Sign-in required. Your offline work is safe; sign in again to sync it.' });
      } else if (st.phase === 'auth_required') {
        // C2-D: paused for a credential reason that signing in again may not fix (e.g. secure storage unavailable): show the engine's text
        setFeedback({ kind: 'auth', text: st.error || 'Synchronisation is paused. Your offline work is kept.' });
      } else {
        setFeedback({ kind: 'ok', text: `${okText} ${new Date().toLocaleTimeString()}` });
      }
    } catch (error: any) {
      await load().catch(() => undefined);
      setFeedback({ kind: 'error', text: `Sync failed: ${error?.message || 'unable to sync right now'}. Pending work is kept.` });
    } finally {
      busy.current = false;
      setSyncing(false);
    }
  };

  const syncNow = () => runSync('Sync in progress…', 'Sync succeeded at');

  const clearSynced = async () => {
    if (isMobilePreviewRuntime) return;
    const { syncEngine } = require('../../services/syncEngine');
    await syncEngine.clearSyncedItems();
    await load();
  };

  const retryItem = async (id: string) => {
    if (isMobilePreviewRuntime) return;
    const { syncEngine } = require('../../services/syncEngine');
    if (busy.current) { setFeedback({ kind: 'info', text: 'A sync is already running. Please wait.' }); return; }
    await syncEngine.retryQueueItem(id);
    await load();
    await runSync('Retry started…', 'Retry finished at');
  };

  const discardItem = async (id: string) => {
    if (isMobilePreviewRuntime) return;
    Alert.alert('Discard queued work?', 'This removes the local sync item. Use it only after confirming the record is no longer needed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: async () => {
          const { syncEngine } = require('../../services/syncEngine');
          await syncEngine.discardQueueItem(id);
          await load();
        },
      },
    ]);
  };

  const renderItem = ({ item }: { item: QueueItem }) => (
    <View style={styles.queueCard}>
      <View style={styles.queueHeader}>
        <Text style={styles.queueTitle}>{item.entityName || item.tableName}</Text>
        <Text style={[
          styles.badge,
          item.status === 'failed' && styles.badgeFailed,
          item.status === 'conflict' && styles.badgeConflict,
        ]}>
          {item.status.toUpperCase()}
        </Text>
      </View>
      <Text style={styles.queueMeta}>{item.tableName} | {item.action} | retries {item.retryCount}</Text>
      
      {item.conflictDetails ? (
        <View style={styles.conflictCard}>
          <Text style={styles.conflictReason}><Text style={{ fontWeight: '800' }}>{t('sync.conflict')}</Text> {item.conflictDetails.reason}</Text>
          <Text style={styles.conflictAction}><Text style={{ fontWeight: '800' }}>{t('sync.action')}</Text> {item.conflictDetails.suggestedAction}</Text>
        </View>
      ) : item.errorMessage ? (
        <Text style={styles.errorText}>{item.errorMessage}</Text>
      ) : null}

      {(item.status === 'failed' || item.status === 'conflict') && !isMobilePreviewRuntime ? (
        <View style={styles.itemActions}>
          <TouchableOpacity style={styles.itemActionBtn} onPress={() => retryItem(item.id)}>
            <Ionicons name="refresh" size={15} color="#1D4ED8" />
            <Text style={styles.itemActionText}>{t('common.retry')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.itemActionBtn, styles.discardBtn]} onPress={() => discardItem(item.id)}>
            <Ionicons name="trash-outline" size={15} color="#B91C1C" />
            <Text style={[styles.itemActionText, styles.discardText]}>{t('common.discard')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#2563EB" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color="#2563EB" />
        </TouchableOpacity>
        <Text style={styles.title}>{t('sync.center')}</Text>
        <View style={{ width: 28 }} />
      </View>

      <View style={styles.summary}>
        <View style={styles.summaryItem}>
          <Text style={styles.summaryValue}>{status?.pending ?? 0}</Text>
          <Text style={styles.summaryLabel}>{t('sync.pending')}</Text>
        </View>
        <View style={styles.summaryItem}>
          <Text style={styles.summaryValue}>{status?.retrying ?? 0}</Text>
          <Text style={styles.summaryLabel}>{t('sync.retrying')}</Text>
        </View>
        <View style={styles.summaryItem}>
          <Text style={styles.summaryValue}>{status?.failed ?? 0}</Text>
          <Text style={styles.summaryLabel}>{t('sync.failed')}</Text>
        </View>
        <View style={styles.summaryItem}>
          <Text style={[styles.summaryValue, styles.conflictValue]}>{status?.conflicts ?? 0}</Text>
          <Text style={styles.summaryLabel}>{t('sync.conflicts')}</Text>
        </View>
      </View>

      {(status?.conflicts ?? 0) > 0 ? (
        <Text style={{ marginHorizontal: 16, marginBottom: 8, padding: 10, borderRadius: 8, backgroundColor: '#FEF3C7', color: '#92400E', fontWeight: '600' }}>
          {status.conflicts} item{status.conflicts === 1 ? '' : 's'} need review by a supervisor. They are kept on this device and are not lost.
        </Text>
      ) : null}
      {(enginePhase === 'syncing' || feedback) ? (
        <Text style={{
          marginHorizontal: 16, marginBottom: 8, padding: 10, borderRadius: 8, fontWeight: '600',
          backgroundColor: feedback?.kind === 'error' ? '#FEE2E2' : feedback?.kind === 'ok' ? '#DCFCE7' : feedback?.kind === 'auth' ? '#FEF3C7' : '#DBEAFE',
          color: feedback?.kind === 'error' ? '#991B1B' : feedback?.kind === 'ok' ? '#166534' : feedback?.kind === 'auth' ? '#92400E' : '#1E40AF',
        }}>
          {enginePhase === 'syncing' && !syncing ? 'Sync in progress…' : feedback?.text}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <TouchableOpacity style={[styles.primaryBtn, (syncing || enginePhase === 'syncing') && styles.disabled]} onPress={syncNow} disabled={syncing || enginePhase === 'syncing'}>
          {syncing ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{t('sync.now')}</Text>}
        </TouchableOpacity>
        {!isMobilePreviewRuntime && (
          <TouchableOpacity style={styles.secondaryBtn} onPress={clearSynced}>
            <Text style={styles.secondaryText}>{t('sync.clear')}</Text>
          </TouchableOpacity>
        )}
      </View>

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="checkmark-circle-outline" size={34} color="#16A34A" />
            <Text style={styles.emptyText}>
              {isMobilePreviewRuntime ? 'Browser preview has no local queue.' : 'No queued field work.'}
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  title: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  summary: { flexDirection: 'row', margin: 16, borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  summaryItem: { flex: 1, padding: 14, alignItems: 'center' },
  summaryValue: { fontSize: 22, fontWeight: '800', color: '#0F172A' },
  conflictValue: { color: '#B45309' },
  summaryLabel: { marginTop: 4, fontSize: 12, color: '#64748B', fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginBottom: 8 },
  primaryBtn: { flex: 1, height: 44, borderRadius: 8, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontWeight: '800' },
  secondaryBtn: { height: 44, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  secondaryText: { color: '#334155', fontWeight: '800' },
  disabled: { opacity: 0.6 },
  list: { padding: 16, paddingTop: 8 },
  queueCard: { borderRadius: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0', padding: 14, marginBottom: 10 },
  queueHeader: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  queueTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  queueMeta: { marginTop: 4, color: '#64748B', fontSize: 12 },
  badge: { overflow: 'hidden', borderRadius: 6, backgroundColor: '#DBEAFE', color: '#1D4ED8', paddingHorizontal: 8, paddingVertical: 3, fontSize: 11, fontWeight: '800' },
  badgeFailed: { backgroundColor: '#FEE2E2', color: '#B91C1C' },
  badgeConflict: { backgroundColor: '#FEF3C7', color: '#B45309' },
  errorText: { marginTop: 8, color: '#B91C1C', fontSize: 12, lineHeight: 17 },
  conflictCard: { marginTop: 10, padding: 10, borderRadius: 6, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FCD34D' },
  conflictReason: { color: '#92400E', fontSize: 12, lineHeight: 17 },
  conflictAction: { marginTop: 4, color: '#78350F', fontSize: 12, lineHeight: 17 },
  itemActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  itemActionBtn: { minHeight: 34, borderRadius: 8, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EFF6FF', paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  itemActionText: { color: '#1D4ED8', fontSize: 12, fontWeight: '800' },
  discardBtn: { borderColor: '#FECACA', backgroundColor: '#FEF2F2' },
  discardText: { color: '#B91C1C' },
  empty: { alignItems: 'center', paddingVertical: 48, gap: 8 },
  emptyText: { color: '#64748B', fontWeight: '700' },
});
