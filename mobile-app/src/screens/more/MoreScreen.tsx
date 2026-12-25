import React from 'react'; import { t } from '../../i18n';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { isMobilePreviewRuntime } from '../../services/fieldDataSource';
import { useLanguage } from '../../i18n';
import { Alert } from 'react-native';
import { ModuleKey, moduleOn, useLicensedModules } from '../../services/licensedModules';

// menu entries that belong to an optional licensed module
const ROUTE_MODULE: Record<string, ModuleKey> = { Deliveries: 'DELIVERY', Merchandising: 'MERCHANDISING' };

const modules = [
  { titleKey: 'module.messages', title: 'Messages', route: 'Messages', icon: 'chatbubbles-outline', color: '#2563EB' },
  { titleKey: 'module.vanStock', title: 'Van Stock', route: 'VanStock', icon: 'cube-outline', color: '#2563EB' },
  { titleKey: 'module.collections', title: 'Collections', route: 'Collections', icon: 'card-outline', color: '#D97706' },
  { titleKey: 'module.deliveries', title: 'Deliveries', route: 'Deliveries', icon: 'car-outline', color: '#DC2626' },
  { titleKey: 'module.returns', title: 'Returns', route: 'Returns', icon: 'return-down-back-outline', color: '#B91C1C' },
  { titleKey: 'module.unloadVan', title: 'Unload Van', route: 'VanUnload', icon: 'download-outline', color: '#0F766E' },
  { titleKey: 'module.stockCount', title: 'Stock Count', route: 'StockCount', icon: 'clipboard-outline', color: '#7C3AED' },
  ...(__DEV__ ? [{ title: 'Offline Test (dev)', route: 'DevOfflineTest', icon: 'flask-outline', color: '#EA580C' }] : []),
  { titleKey: 'module.expenses', title: 'Expenses', route: 'Expenses', icon: 'receipt-outline', color: '#7C3AED' },
  { titleKey: 'module.promotions', title: 'Promotions', route: 'Promotions', icon: 'pricetag-outline', color: '#E11D48' },
  { titleKey: 'module.performance', title: 'Performance', route: 'Performance', icon: 'stats-chart-outline', color: '#4F46E5' },
  { titleKey: 'module.dayStart', title: 'Day Start', route: 'DayStart', icon: 'sunny-outline', color: '#0284C7' },
  { titleKey: 'module.dayEnd', title: 'Day End', route: 'DayEnd', icon: 'moon-outline', color: '#475569' },
  { titleKey: 'module.merchandising', title: 'Merchandising', route: 'Merchandising', icon: 'camera-outline', color: '#0F766E' },
  { titleKey: 'module.loadPlanning', title: 'Load Planning', route: 'LoadPlanning', icon: 'layers-outline', color: '#0EA5E9' },
  { titleKey: 'module.warehouse', title: 'Warehouse', route: 'Warehouse', icon: 'business-outline', color: '#059669' },
  { titleKey: 'module.vehicle', title: 'Vehicle', route: 'VehicleManagement', icon: 'car-sport-outline', color: '#9333EA' },
  { titleKey: 'module.help', title: 'Help', route: 'Help', icon: 'help-circle-outline', color: '#0F766E' },
  { titleKey: 'module.profile', title: 'Profile', route: 'Profile', icon: 'person-outline', color: '#334155' },
];

export default function MoreScreen() {
  const navigation = useNavigation<any>();
  const { language, setLanguage } = useLanguage();
  const licensed = useLicensedModules();
  const visibleModules = modules.filter((m) => !ROUTE_MODULE[m.route] || moduleOn(licensed, ROUTE_MODULE[m.route]));
  const switchLanguage = async (next: 'en' | 'ar') => {
    if (next === language) return;
    const { restartRequired } = await setLanguage(next);
    if (restartRequired) Alert.alert(t('lang.restartTitle'), t('lang.restartBody'));
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={styles.title}>{t('nav.more')}</Text>
        <Text style={styles.subtitle}>
          {isMobilePreviewRuntime ? t('more.preview') : t('more.subtitle')}
        </Text>
      </View>

      <TouchableOpacity style={styles.syncCard} onPress={() => navigation.navigate('SyncStatus')}>
        <View style={[styles.iconBox, { backgroundColor: '#DBEAFE' }]}>
          <Ionicons name="sync-outline" size={22} color="#2563EB" />
        </View>
        <View style={styles.syncText}>
          <Text style={styles.moduleTitle}>{t('sync.center')}</Text>
          <Text style={styles.moduleCopy}>{t('more.syncCopy')}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
      </TouchableOpacity>

      <View style={styles.syncCard} testID="language-switch">
        <View style={[styles.iconBox, { backgroundColor: '#E0E7FF' }]}>
          <Ionicons name="language-outline" size={22} color="#4F46E5" />
        </View>
        <Text style={[styles.moduleTitle, styles.syncText]}>{t('more.language')}</Text>
        {(['en', 'ar'] as const).map((code) => (
          <TouchableOpacity key={code} onPress={() => switchLanguage(code)} style={[styles.langChip, language === code && styles.langChipActive]} accessibilityState={{ selected: language === code }}>
            <Text style={[styles.langChipText, language === code && styles.langChipTextActive]}>{t(`lang.${code}`)}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.grid}>
        {visibleModules.map((item) => (
          <TouchableOpacity key={item.route} style={styles.moduleCard} onPress={() => navigation.navigate(item.route)}>
            <View style={[styles.iconBox, { backgroundColor: `${item.color}18` }]}>
              <Ionicons name={item.icon as any} size={22} color={item.color} />
            </View>
            <Text style={styles.moduleTitle}>{'titleKey' in item && item.titleKey ? t(item.titleKey) : item.title}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, paddingBottom: 32 },
  header: { marginBottom: 14 },
  title: { fontSize: 24, fontWeight: '800', color: '#0F172A' },
  subtitle: { marginTop: 4, fontSize: 13, color: '#64748B' },
  syncCard: {
    minHeight: 76,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  syncText: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  moduleCard: {
    width: '48%',
    minHeight: 104,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    justifyContent: 'space-between',
  },
  iconBox: { width: 40, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  moduleTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  langChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: '#CBD5E1' },
  langChipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  langChipText: { fontSize: 13, fontWeight: '700', color: '#334155' },
  langChipTextActive: { color: '#FFFFFF' },
  moduleCopy: { marginTop: 3, fontSize: 12, color: '#64748B', lineHeight: 17 },
});
