/**
 * Privacy notice on the phone (UAE PDPL, 2026-12-24): after sign-in the salesman reads the current notice (English or Arabic)
 * and accepts it before using the app; a changed notice is shown again. Offline, a notice accepted before is enough.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, I18nManager, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from '../../services/api';
import { useLanguage } from '../../i18n';
import { themed, tone } from '../../theme';

const key = (userId: string) => `vansales.privacyAccepted:${userId}`;

export function PrivacyNoticeGate({ userId }: { userId: string | null | undefined }) {
  const { language } = useLanguage();
  const [notice, setNotice] = useState<{ version: number; en: string; ar: string } | null>(null);
  const [lang, setLang] = useState<'en' | 'ar'>(language);
  useEffect(() => setLang(language), [language]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setNotice(null);
    if (!userId) return () => { live = false; };
    (async () => {
      try {
        const r: any = await apiClient.request('/privacy/notice', { retries: 0 } as any);
        if (!live) return;
        if (r?.accepted) { await AsyncStorage.setItem(key(userId), String(r.notice.version)); return; }
        setNotice({ version: r.notice.version, en: r.notice.en, ar: r.notice.ar });
      } catch {
        // offline: allow if a notice was accepted on this phone before
        const prev = await AsyncStorage.getItem(key(userId)).catch(() => null);
        if (live && !prev) setNotice({ version: -1, en: 'Connect to the internet once to read and accept the privacy notice.', ar: 'اتصل بالإنترنت مرة واحدة لقراءة إشعار الخصوصية والموافقة عليه.' });
      }
    })();
    return () => { live = false; };
  }, [userId]);
  if (!notice || !userId) return null;
  const accept = async () => {
    if (notice.version < 0) { setNotice(null); setTimeout(() => setNotice(notice), 0); return; }
    setBusy(true); setError(null);
    try {
      await apiClient.request('/privacy/accept', { method: 'POST', body: JSON.stringify({ version: notice.version, language: lang, channel: 'MOBILE' }), retries: 0 } as any);
      await AsyncStorage.setItem(key(userId), String(notice.version));
      setNotice(null);
    } catch (e: any) { setError(e?.message || 'Could not record your acceptance; try again'); } finally { setBusy(false); }
  };
  return (
    <Modal visible transparent={false} animationType="slide" onRequestClose={() => undefined}>
      <View style={styles.page} testID="privacy-notice">
        <View style={styles.header}>
          <Text style={styles.title}>{lang === 'ar' ? 'إشعار الخصوصية' : 'Privacy notice'}</Text>
          <TouchableOpacity onPress={() => setLang(lang === 'en' ? 'ar' : 'en')}><Text style={styles.switch}>{lang === 'en' ? 'العربية' : 'English'}</Text></TouchableOpacity>
        </View>
        <ScrollView style={styles.body}><Text style={[styles.text, { textAlign: (lang === 'ar') !== I18nManager.isRTL ? 'right' : 'left', writingDirection: lang === 'ar' ? 'rtl' : 'ltr' }]}>{lang === 'ar' ? notice.ar : notice.en}</Text></ScrollView>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <TouchableOpacity style={styles.accept} onPress={accept} disabled={busy}>
          {busy ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.acceptText}>{notice.version < 0 ? (lang === 'ar' ? 'إعادة المحاولة' : 'Try again') : (lang === 'ar' ? 'قرأت وأوافق' : 'I have read this and agree')}</Text>}
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const styles = themed(() => StyleSheet.create({
  page: { flex: 1, backgroundColor: tone.surface, paddingTop: 48, paddingHorizontal: 20, paddingBottom: 24 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 22, fontWeight: '800', color: tone.text },
  switch: { color: tone.accent, fontWeight: '700', fontSize: 15 },
  body: { flex: 1 },
  text: { fontSize: 15, lineHeight: 22, color: tone.text },
  error: { color: tone.danger, marginVertical: 8 },
  accept: { backgroundColor: tone.accent, borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 12 },
  acceptText: { color: tone.onAccent, fontWeight: '800', fontSize: 16 },
}));
