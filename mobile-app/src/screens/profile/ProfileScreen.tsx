import React from 'react'; import { t } from '../../i18n';
import { View, Text, StyleSheet, TouchableOpacity, SafeAreaView, ScrollView, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../contexts/AuthContext';
import { useNavigation } from '@react-navigation/native';
import { Switch } from 'react-native';
import { appLock } from '../../services/appLock';
import { themed, tone } from '../../theme';

export default function ProfileScreen() {
  const { user, logout: signOut, loggingOut } = useAuth();
  const navigation = useNavigation();
  const [biometric, setBiometric] = React.useState(appLock.getState().biometricEnabled);
  const offlineHours = Math.floor(appLock.remainingOfflineMs() / 3600000);
  const toggleBiometric = async (next: boolean) => {
    const ok = await appLock.setBiometric(next, t('bio.unlock'));
    if (!ok && next) Alert.alert(t('bio.setting'), t('bio.unavailable'));
    setBiometric(appLock.getState().biometricEnabled);
  };

  // M4.4.5B-S1: signing out waits for a running synchronisation to finish (it never clears credentials while a request is in flight).
  const logout = async () => {
    try { await signOut(); } catch (error: any) { Alert.alert(t('profile.stillSyncing'), error?.message || 'Synchronisation is still finishing. Try signing out again in a moment.'); }
  };

  // Logging out never synchronises or deletes queued work. Warn about it first and let the user cancel.
  const confirmLogout = async () => {
    let summary: { total: number; byType: Record<string, number>; conflicts: number } | null = null;
    try {
      const { syncEngine } = require('../../services/syncEngine');
      summary = await syncEngine.getUnsyncedSummary();
    } catch (error) {
      console.warn('[LOGOUT] could not read the offline queue', error);
    }
    if (!summary || summary.total === 0) {
      if (summary) return logout();
      Alert.alert(t('profile.logoutTitle'), 'The unsynced-work check was unavailable. Work saved on this device is kept, but is not synchronised by logging out.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Log out', style: 'destructive', onPress: () => { logout(); } },
      ]);
      return;
    }
    const NL = String.fromCharCode(10);
    const lines = Object.entries(summary.byType).map(([k, n]) => `- ${n} ${k}`).join(NL);
    const review = summary.conflicts ? NL + NL + `${summary.conflicts} need review in Sync Center.` : '';
    Alert.alert(
      `${summary.total} unsynced transaction${summary.total === 1 ? '' : 's'}`,
      lines + NL + NL + 'Logging out does NOT synchronise this work. It stays on this device and will sync after you sign in again (same account, with a connection).' + review,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Log out anyway', style: 'destructive', onPress: () => { logout(); } },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Profile</Text>
      </View>
      <ScrollView>
        <View style={styles.content}>
          <View style={styles.profileCard}>
            <View style={styles.avatar}><Text style={styles.avatarText}>{user?.name.charAt(0)}</Text></View>
            <Text style={styles.name}>{user?.name}</Text>
            <Text style={styles.email}>{user?.email}</Text>
          </View>
          <View style={styles.securityCard} testID="biometric-setting">
            <View style={{ flex: 1 }}>
              <Text style={styles.securityTitle}>{t('bio.setting')}</Text>
              <Text style={styles.securityCopy}>{t('bio.offlineLeft', { hours: offlineHours })}</Text>
            </View>
            <Switch value={biometric} onValueChange={toggleBiometric} />
          </View>
          <TouchableOpacity style={[styles.logoutButton, loggingOut && { opacity: 0.6 }]} onPress={confirmLogout} disabled={loggingOut}>
            <Ionicons name="log-out-outline" size={20} color={tone.onAccent} style={styles.icon} />
            <Text style={styles.logoutText}>{loggingOut ? 'Signing out...' : 'Logout'}</Text>
          </TouchableOpacity>
          {loggingOut ? (
            <Text testID="logout-waiting" style={{ textAlign: 'center', color: tone.textMuted, marginTop: 8 }}>
              Waiting for synchronisation to finish before signing out. Your queued work is kept.
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: tone.header, borderBottomWidth: 1, borderBottomColor: tone.header },
  headerTitle: { fontSize: 18, fontWeight: '600', marginLeft: 12, color: tone.onHeader  },
  content: { padding: 16 },
  securityCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: tone.surface, borderRadius: 8, borderWidth: 1, borderColor: tone.border, padding: 14, marginBottom: 16 },
  securityTitle: { fontSize: 15, fontWeight: '700', color: tone.text },
  securityCopy: { marginTop: 3, fontSize: 12, color: tone.textMuted },
  profileCard: { backgroundColor: tone.surface, borderRadius: 12, padding: 24, alignItems: 'center', marginBottom: 24, elevation: 2 },
  avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: tone.accent, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  avatarText: { fontSize: 28, fontWeight: 'bold', color: tone.onAccent },
  name: { color: tone.text, fontSize: 20, fontWeight: 'bold', marginBottom: 4 },
  email: { fontSize: 14, color: tone.textMuted },
  logoutButton: { backgroundColor: tone.danger, borderRadius: 8, paddingVertical: 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  icon: { marginRight: 8 },
  logoutText: { color: tone.onAccent, fontSize: 16, fontWeight: '600' },
}));
