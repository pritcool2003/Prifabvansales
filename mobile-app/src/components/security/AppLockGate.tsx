/**
 * Covers the signed-in app with a lock screen when the app lock policy says so (spec gap #11).
 * The navigator stays mounted underneath, so unlocking returns the user exactly where they were. Nothing is deleted:
 * "Use password instead" and an expired offline session sign out through the normal logout, which keeps queued work on the device.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../contexts/AuthContext';
import { appLock } from '../../services/appLock';
import type { LockDecision } from '../../services/appLockPolicy';
import { t } from '../../i18n';

export function AppLockGate({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const [decision, setDecision] = useState<LockDecision>({ kind: 'open' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const refresh = () => { appLock.decision().then((d) => { if (alive) setDecision(d); }).catch(() => undefined); };
    appLock.load().then(refresh).catch(() => undefined);
    const unsub = appLock.subscribe(refresh);
    const timer = setInterval(refresh, 60 * 1000); // the 72-hour window can run out while the app is open
    return () => { alive = false; unsub(); clearInterval(timer); };
  }, []);

  const signOut = async () => {
    try { await logout(); } catch (error: any) { Alert.alert(t('profile.stillSyncing'), error?.message || ''); }
  };
  const unlock = async () => {
    setBusy(true);
    try { await appLock.unlockWithBiometric(t('bio.unlock')); } finally { setBusy(false); }
  };

  // auto-prompt once when the lock appears
  useEffect(() => { if (user && decision.kind === 'locked' && decision.unlockWith === 'biometric') unlock(); }, [user, decision.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user || decision.kind === 'open') return <>{children}</>;
  return (
    <View style={styles.fill}>
      {children}
      <View style={styles.overlay} testID="app-lock">
        <Ionicons name={decision.kind === 'session_expired' ? 'time-outline' : 'lock-closed-outline'} size={56} color="#2563EB" />
        <Text style={styles.title}>{decision.kind === 'session_expired' ? t('bio.sessionExpiredTitle') : t('bio.locked')}</Text>
        <Text style={styles.copy}>{decision.kind === 'session_expired' ? t('bio.expired') : t('bio.lockedCopy')}</Text>
        {decision.kind === 'locked' && decision.unlockWith === 'biometric' && (
          <TouchableOpacity style={styles.primary} onPress={unlock} disabled={busy}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{t('bio.unlock')}</Text>}
          </TouchableOpacity>
        )}
        <TouchableOpacity style={decision.kind === 'session_expired' ? styles.primary : styles.secondary} onPress={signOut}>
          <Text style={decision.kind === 'session_expired' ? styles.primaryText : styles.secondaryText}>
            {decision.kind === 'session_expired' ? t('bio.signInAgain') : t('bio.usePassword')}
          </Text>
        </TouchableOpacity>
        <Text style={styles.note}>{t('bio.workKept')}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: '#F8FAFC', alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
  title: { fontSize: 22, fontWeight: '800', color: '#0F172A', textAlign: 'center' },
  copy: { fontSize: 14, color: '#475569', textAlign: 'center', lineHeight: 20 },
  primary: { marginTop: 8, minWidth: 240, borderRadius: 8, backgroundColor: '#2563EB', paddingVertical: 14, alignItems: 'center' },
  primaryText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
  secondary: { minWidth: 240, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', paddingVertical: 13, alignItems: 'center' },
  secondaryText: { color: '#334155', fontWeight: '700', fontSize: 14 },
  note: { marginTop: 8, fontSize: 12, color: '#64748B', textAlign: 'center' },
});
