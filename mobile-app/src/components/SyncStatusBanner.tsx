import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { getSyncStatus, subscribeSyncStatus, loadPersistedSyncStatus, SyncStatus } from '../services/syncStatus';
import { themed, tone } from '../theme';

/**
 * Visible synchronisation status (M4.1): "Syncing...", "Synced hh:mm - N customers, M products" or the error with a
 * Retry button. Shown on the Dashboard and the Customers list so a salesman always knows whether the data is current.
 */
export default function SyncStatusBanner({ onRetry }: { onRetry?: () => void }) {
  const [status, setStatus] = useState<SyncStatus>(getSyncStatus());
  useEffect(() => { loadPersistedSyncStatus(); return subscribeSyncStatus(setStatus); }, []);

  const retry = () => {
    if (onRetry) return onRetry();
    try { require('../services/syncEngine').syncEngine.sync().catch(() => undefined); } catch { /* shown through status */ }
  };

  if (status.phase === 'idle' && !status.finishedAt) {
    return (
      <View style={[styles.box, styles.neutral]} testID="sync-banner-idle">
        <Text style={styles.text}>Not synchronised yet</Text>
        <TouchableOpacity onPress={retry}><Text style={styles.link}>Sync now</Text></TouchableOpacity>
      </View>
    );
  }
  if (status.phase === 'syncing') {
    return (
      <View style={[styles.box, styles.info]} testID="sync-banner-syncing">
        <ActivityIndicator size="small" color={tone.accent} />
        <Text style={[styles.text, { marginLeft: 8 }]}>Syncing{status.step ? ` - ${status.step}` : '...'}</Text>
      </View>
    );
  }
  if (status.phase === 'error') {
    return (
      <View style={[styles.box, styles.error]} testID="sync-banner-error">
        <Text style={[styles.text, { color: tone.danger, flex: 1 }]} numberOfLines={2}>Sync failed: {status.error || 'unknown error'}. Data may be out of date.</Text>
        <TouchableOpacity onPress={retry}><Text style={[styles.link, { color: tone.danger }]}>Retry</Text></TouchableOpacity>
      </View>
    );
  }
  if (status.phase === 'auth_required') {
    // M4.4.5B-S2.0 C2-D: synchronisation is paused (sign-in required, credentials not saved, credential state unknown or secure storage
    // unavailable). It is never shown as "Synced"; the status text is the engine's fixed message (no credential material).
    return (
      <View style={[styles.box, styles.paused]} testID="sync-banner-paused">
        <Text style={[styles.text, { color: tone.warning, flex: 1 }]} numberOfLines={3}>{status.error || 'Synchronisation is paused. Your offline work is kept.'}</Text>
        <TouchableOpacity onPress={retry}><Text style={[styles.link, { color: tone.warning }]}>Retry</Text></TouchableOpacity>
      </View>
    );
  }
  const at = status.finishedAt ? new Date(status.finishedAt) : null;
  const time = at ? `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : '';
  const c = status.counts || {};
  return (
    <View style={[styles.box, styles.ok]} testID="sync-banner-ok">
      <Text style={[styles.text, { color: tone.success, flex: 1 }]} numberOfLines={2}>
        Synced {time}{c.customers !== undefined ? ` - ${c.customers} customers, ${c.products} products` : ''}{c.vanStockLines !== undefined ? `, ${c.vanStockLines} van lines` : ''}
      </Text>
      <TouchableOpacity onPress={retry}><Text style={[styles.link, { color: tone.success }]}>Refresh</Text></TouchableOpacity>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 10, marginHorizontal: 16, marginTop: 8, borderRadius: 8 },
  neutral: { backgroundColor: tone.raised }, info: { backgroundColor: tone.accentSoft }, ok: { backgroundColor: tone.successSoft }, error: { backgroundColor: tone.dangerSoft }, paused: { backgroundColor: tone.warningSoft },
  text: { fontSize: 13, color: tone.text }, link: { fontSize: 13, fontWeight: '700', color: tone.accent, marginLeft: 12 },
}));
