import React from 'react'; import { t } from '../../i18n';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../contexts/AuthContext';
import { useNavigation } from '@react-navigation/native';
import { isMobilePreviewRuntime } from '../../services/fieldDataSource';
import { useLanguage } from '../../i18n';
import { Alert } from 'react-native';
import { ModuleKey, moduleOn, useLicensedModules } from '../../services/licensedModules';
import { setThemeChoice, themed, tone, useThemeChoice } from '../../theme';

// menu entries that belong to an optional licensed module
const ROUTE_MODULE: Record<string, ModuleKey> = { Deliveries: 'DELIVERY', Merchandising: 'MERCHANDISING' };

const modules = [
  { titleKey: 'module.messages', title: 'Messages', route: 'Messages', icon: 'chatbubbles-outline' },
  { titleKey: 'module.vanStock', title: 'Van Stock', route: 'VanStock', icon: 'cube-outline' },
  { titleKey: 'module.collections', title: 'Collections', route: 'Collections', icon: 'card-outline' },
  { titleKey: 'module.deliveries', title: 'Deliveries', route: 'Deliveries', icon: 'car-outline' },
  { titleKey: 'module.returns', title: 'Returns', route: 'Returns', icon: 'return-down-back-outline' },
  { titleKey: 'module.unloadVan', title: 'Unload Van', route: 'VanUnload', icon: 'download-outline' },
  { titleKey: 'module.stockCount', title: 'Stock Count', route: 'StockCount', icon: 'clipboard-outline' },
  ...(__DEV__ ? [{ title: 'Offline Test (dev)', route: 'DevOfflineTest', icon: 'flask-outline' }] : []),
  { titleKey: 'module.expenses', title: 'Expenses', route: 'Expenses', icon: 'receipt-outline' },
  { titleKey: 'module.promotions', title: 'Promotions', route: 'Promotions', icon: 'pricetag-outline' },
  { titleKey: 'module.performance', title: 'Performance', route: 'Performance', icon: 'stats-chart-outline' },
  { titleKey: 'module.dayStart', title: 'Day Start', route: 'DayStart', icon: 'sunny-outline' },
  { titleKey: 'module.dayEnd', title: 'Day End', route: 'DayEnd', icon: 'moon-outline' },
  { titleKey: 'module.merchandising', title: 'Merchandising', route: 'Merchandising', icon: 'camera-outline' },
  { titleKey: 'module.loadPlanning', title: 'Load Planning', route: 'LoadPlanning', icon: 'layers-outline' },
  { titleKey: 'module.warehouse', title: 'Warehouse', route: 'Warehouse', icon: 'business-outline' },
  { titleKey: 'module.vehicle', title: 'Vehicle', route: 'VehicleManagement', icon: 'car-sport-outline' },
  { titleKey: 'module.help', title: 'Help', route: 'Help', icon: 'help-circle-outline' },
  { titleKey: 'module.profile', title: 'Profile', route: 'Profile', icon: 'person-outline' },
];

export default function MoreScreen() {
  const navigation = useNavigation<any>();
  const { language, setLanguage } = useLanguage();
  const themeChoice = useThemeChoice();
  const licensed = useLicensedModules();
  const { user } = useAuth();
  // the depot's stock is for the office and warehouse; the server refuses it for a salesman
  const visibleModules = modules.filter((m) => !(m.route === 'Warehouse' && user?.role === 'SALESMAN')).filter((m) => !ROUTE_MODULE[m.route] || moduleOn(licensed, ROUTE_MODULE[m.route]));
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
        <View style={[styles.iconBox, { backgroundColor: tone.accentSoft }]}>
          <Ionicons name="sync-outline" size={22} color={tone.accent} />
        </View>
        <View style={styles.syncText}>
          <Text style={styles.moduleTitle}>{t('sync.center')}</Text>
          <Text style={styles.moduleCopy}>{t('more.syncCopy')}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={tone.textFaint} />
      </TouchableOpacity>

      <View style={styles.syncCard} testID="language-switch">
        <View style={[styles.iconBox, { backgroundColor: tone.accentSoft }]}>
          <Ionicons name="language-outline" size={22} color={tone.accent} />
        </View>
        <Text style={[styles.moduleTitle, styles.syncText]}>{t('more.language')}</Text>
        {(['en', 'ar'] as const).map((code) => (
          <TouchableOpacity key={code} onPress={() => switchLanguage(code)} style={[styles.langChip, language === code && styles.langChipActive]} accessibilityState={{ selected: language === code }}>
            <Text style={[styles.langChipText, language === code && styles.langChipTextActive]}>{t(`lang.${code}`)}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Auto follows the phone's own setting */}
      <View style={styles.syncCard} testID="theme-switch">
        <View style={[styles.iconBox, { backgroundColor: tone.accentSoft }]}>
          <Ionicons name="contrast-outline" size={22} color={tone.accent} />
        </View>
        <Text style={[styles.moduleTitle, styles.syncText]}>Theme</Text>
        {([['light', 'Light'], ['dark', 'Dark'], ['system', 'Auto']] as const).map(([value, label]) => (
          <TouchableOpacity key={value} onPress={() => setThemeChoice(value)} style={[styles.langChip, themeChoice === value && styles.langChipActive]} accessibilityState={{ selected: themeChoice === value }}>
            <Text style={[styles.langChipText, themeChoice === value && styles.langChipTextActive]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.grid}>
        {visibleModules.map((item) => (
          <TouchableOpacity key={item.route} style={styles.moduleCard} onPress={() => navigation.navigate(item.route)}>
            <View style={[styles.iconBox, { backgroundColor: tone.accentSoft }]}>
              <Ionicons name={item.icon as any} size={22} color={tone.accent} />
            </View>
            <Text style={styles.moduleTitle}>{'titleKey' in item && item.titleKey ? t(item.titleKey) : item.title}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  content: { padding: 16, paddingBottom: 32 },
  header: { marginBottom: 14 },
  title: { fontSize: 24, fontWeight: '800', color: tone.text },
  subtitle: { marginTop: 4, fontSize: 13, color: tone.textMuted },
  syncCard: {
    minHeight: 76,
    borderRadius: 8,
    backgroundColor: tone.surface,
    borderWidth: 1,
    borderColor: tone.border,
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
    backgroundColor: tone.surface,
    borderWidth: 1,
    borderColor: tone.border,
    padding: 14,
    justifyContent: 'space-between',
  },
  iconBox: { width: 40, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  moduleTitle: { fontSize: 14, fontWeight: '800', color: tone.text },
  langChip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: tone.borderStrong },
  langChipActive: { backgroundColor: tone.accent, borderColor: tone.accent },
  langChipText: { fontSize: 13, fontWeight: '700', color: tone.textSoft },
  langChipTextActive: { color: tone.onAccent },
  moduleCopy: { marginTop: 3, fontSize: 12, color: tone.textMuted, lineHeight: 17 },
}));
