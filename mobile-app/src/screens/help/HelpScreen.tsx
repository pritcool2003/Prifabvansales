/** Help on the phone (2026-12-25): the articles this user may read, kept on the device so they open without a connection. */
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, I18nManager, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../i18n';
import { themed, tone } from '../../theme';

type Article = { slug: string; category: string; titleEn: string; titleAr?: string | null; bodyEn: string; bodyAr?: string | null; keywords?: string | null };

// the phone swaps left and right itself once the layout runs from the right
const side = (rtl: boolean) => (rtl !== I18nManager.isRTL ? ('right' as const) : ('left' as const));

function Body({ text, rtl }: { text: string; rtl: boolean }) {
  const dir = { textAlign: side(rtl), writingDirection: rtl ? ('rtl' as const) : ('ltr' as const) };
  const bold = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.length > 4 && p.startsWith('**') ? <Text key={i} style={styles.bold}>{p.slice(2, -2)}</Text> : p));
  return <>{text.split('\n').map((raw, i) => {
    const line = raw.trim();
    if (!line) return <View key={i} style={{ height: 8 }} />;
    if (line.startsWith('## ')) return <Text key={i} style={[styles.heading, dir]}>{line.slice(3)}</Text>;
    return <Text key={i} style={[styles.text, dir]}>{bold(line.replace(/^- /, '•  '))}</Text>;
  })}</>;
}

export default function HelpScreen() {
  const { user } = useAuth() as any;
  const { language } = useLanguage();
  const ar = language === 'ar';
  const key = `vansales.help:v1:${user?.role || ''}`;
  const [articles, setArticles] = useState<Article[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Article | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const saved = await AsyncStorage.getItem(key).then((s) => (s ? JSON.parse(s) : null)).catch(() => null);
      if (live && saved) setArticles(saved);
      try {
        const r: any = await apiClient.request('/kb/bundle');
        if (!live || !Array.isArray(r?.articles)) return;
        setArticles(r.articles); setOffline(false);
        AsyncStorage.setItem(key, JSON.stringify(r.articles)).catch(() => undefined);
      } catch { if (live) { setOffline(true); if (!saved) setArticles([]); } }
    })();
    return () => { live = false; };
  }, [key]);

  const title = (a: Article) => (ar && a.titleAr ? a.titleAr : a.titleEn);
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = (articles || []).filter((a) => { const s = `${a.titleEn} ${a.titleAr || ''} ${a.keywords || ''} ${a.bodyEn} ${a.bodyAr || ''}`.toLowerCase(); return words.every((w) => s.includes(w)); });
    const inTitle = (a: Article) => (words.length && words.every((w) => `${a.titleEn} ${a.titleAr || ''} ${a.keywords || ''}`.toLowerCase().includes(w)) ? 0 : 1);
    return words.length ? [...list].sort((a, b) => inTitle(a) - inTitle(b)) : list;
  }, [articles, query]);

  if (open) return (
    <ScrollView style={styles.container} contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
      <TouchableOpacity onPress={() => setOpen(null)} style={styles.back} accessibilityRole="button"><Ionicons name="arrow-back" size={18} color={tone.accent} /><Text style={styles.backText}>{ar ? 'كل المقالات' : 'All articles'}</Text></TouchableOpacity>
      <Text style={[styles.title, { textAlign: side(Boolean(ar && open.titleAr)) }]}>{title(open)}</Text>
      <Body text={ar && open.bodyAr ? open.bodyAr : open.bodyEn} rtl={Boolean(ar && open.bodyAr)} />
    </ScrollView>
  );
  return (
    <View style={styles.container}>
      <View style={styles.search}><Ionicons name="search-outline" size={18} color={tone.textMuted} /><TextInput style={styles.input} placeholder={ar ? 'ابحث في المساعدة' : 'Search help'} placeholderTextColor={tone.textMuted} value={query} onChangeText={setQuery} /></View>
      {offline && <Text style={styles.note}>{ar ? 'لا يوجد اتصال. تظهر المقالات المحفوظة على الهاتف.' : 'No connection. Showing the articles saved on this phone.'}</Text>}
      {articles === null ? <ActivityIndicator style={{ marginTop: 40 }} size="large" color={tone.accent} /> : (
        <FlatList data={shown} keyExtractor={(a) => a.slug} contentContainerStyle={{ padding: 16, paddingTop: 0 }} keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={styles.empty}>{ar ? 'لا توجد نتائج' : 'Nothing found'}</Text>}
          renderItem={({ item }) => <TouchableOpacity style={styles.row} onPress={() => setOpen(item)}><View style={{ flex: 1 }}><Text style={styles.rowTitle}>{title(item)}</Text><Text style={styles.rowSub}>{item.category}</Text></View><Ionicons name="chevron-forward" size={18} color={tone.textFaint} /></TouchableOpacity>} />
      )}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 16, marginBottom: 12, paddingHorizontal: 12, backgroundColor: tone.surface, borderRadius: 8, borderWidth: 1, borderColor: tone.borderStrong },
  input: { flex: 1, paddingVertical: 11, fontSize: 15, color: tone.text },
  note: { marginHorizontal: 16, marginBottom: 10, color: tone.warning, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: tone.border },
  rowTitle: { fontSize: 15, fontWeight: '600', color: tone.text },
  rowSub: { fontSize: 12, color: tone.textMuted, marginTop: 2 },
  empty: { textAlign: 'center', color: tone.textMuted, marginTop: 40 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8 },
  backText: { color: tone.accent, fontSize: 15 },
  title: { fontSize: 21, fontWeight: '700', color: tone.text, marginVertical: 10 },
  heading: { fontSize: 16, fontWeight: '700', color: tone.text, marginTop: 10, marginBottom: 4 },
  text: { fontSize: 15, lineHeight: 23, color: tone.text },
  bold: { fontWeight: '700' },
}));
