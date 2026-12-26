import React from 'react'; import { t, useLanguage } from '../i18n'; import { foregroundSync } from '../services/foregroundSync';
import { createStackNavigator } from '@react-navigation/stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { Platform } from 'react-native';

import { useAuth } from '../contexts/AuthContext';
import LoginScreen from '../screens/auth/LoginScreen';
import DashboardScreen from '../screens/dashboard/DashboardScreen';
import CustomerDetailScreen from '../screens/customers/CustomerDetailScreen';
import FieldWorkScreen from '../screens/field/FieldWorkScreen';
import { applyTrackingPolicy } from '../services/workingDay';
import { PrivacyNoticeGate } from '../components/privacy/PrivacyNoticeGate';
import HelpScreen from '../screens/help/HelpScreen';
import MessagesScreen from '../screens/messages/MessagesScreen';

import ProfileScreen from '../screens/profile/ProfileScreen';
import LoadingScreen from '../screens/LoadingScreen';
import { DeliveriesScreen } from '../screens/deliveries/DeliveriesScreen';
import { CollectionsScreen } from '../screens/collections/CollectionsScreen';
import NewCollectionScreen from '../screens/collections/NewCollectionScreen';
import LoadPlanningScreen from '../screens/load-planning/LoadPlanningScreen';

import { VanStockScreen } from '../screens/van-stock/VanStockScreen';
import { VanUnloadScreen, StockCountScreen } from '../screens/stock/StockScreens';
import DevOfflineTestScreen from '../screens/dev/DevOfflineTestScreen';
import { ReturnsScreen } from '../screens/returns/ReturnsScreen';
import NewReturnScreen from '../screens/returns/NewReturnScreen';
import { ExpensesScreen } from '../screens/expenses/ExpensesScreen';
import PromotionsScreen from '../screens/promotions/PromotionsScreen';
import { MerchandisingScreen } from '../screens/merchandising/MerchandisingScreen';
import { BeatPlanScreen } from '../screens/beat/BeatPlanScreen';
import { VehicleManagementScreen } from '../screens/vehicle/VehicleManagementScreen';
import WarehouseScreen from '../screens/warehouse/WarehouseScreen';
import { OrderDetailScreen } from '../screens/orders/OrderDetailScreen';
import InvoiceDetailsScreen from '../screens/invoices/InvoiceDetailsScreen';
import PerformanceScreen from '../screens/dashboard/PerformanceScreen';
import DayStartScreen from '../screens/day/DayStartScreen';
import DayEndScreen from '../screens/day/DayEndScreen';
import SyncStatusScreen from '../screens/sync/SyncStatusScreen';
import PrintPreviewScreen from '../screens/print/PrintPreviewScreen';
import { deviceService } from '../services/device';
import { isExpoGo } from '../utils/runtime';
import { fieldDataSource, isMobilePreviewRuntime } from '../services/fieldDataSource';
import CustomersOnlineScreen from '../screens/customers/CustomersOnlineScreen';
import OrdersOnlineScreen from '../screens/orders/OrdersOnlineScreen';
import MoreScreen from '../screens/more/MoreScreen';
import { TouchableOpacity, ActivityIndicator, View, Text } from 'react-native';
import { tone, useThemeMode } from '../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const Stack = createStackNavigator();
const Tab = createBottomTabNavigator();

const OfflineUnavailableScreen = () => (
  <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: tone.bg }}>
    <Text style={{ fontSize: 18, fontWeight: '700', color: tone.text, textAlign: 'center' }}>
      Offline module unavailable in Expo Go
    </Text>
    <Text style={{ marginTop: 8, fontSize: 14, color: tone.textMuted, textAlign: 'center', lineHeight: 20 }}>
      This screen uses WatermelonDB native storage. Use a custom dev client for the full offline experience.
    </Text>
  </View>
);

type PendingNotificationRoute = { route: string; params?: Record<string, unknown> };
let pendingNotificationRoute: PendingNotificationRoute | null = null;

function NotificationNavigationBridge() {
  const navigation = useNavigation<any>();

  React.useEffect(() => {
    deviceService.setNavigationHandler((route, params) => {
      try {
        navigation.navigate(route, params);
      } catch (error) {
        pendingNotificationRoute = { route, params };
        console.warn('Notification navigation deferred:', error);
      }
    });

    if (pendingNotificationRoute) {
      const pending = pendingNotificationRoute;
      pendingNotificationRoute = null;
      navigation.navigate(pending.route, pending.params);
    }

    return () => deviceService.setNavigationHandler(null);
  }, [navigation]);

  return null;
}

const CustomersScreen = isMobilePreviewRuntime
  ? CustomersOnlineScreen
  : require('../screens/customers/CustomersScreen').default;

const OrdersScreen = isMobilePreviewRuntime
  ? OrdersOnlineScreen
  : require('../screens/orders/OrdersScreen').default;

const CreateOrderScreen = isExpoGo
  ? OfflineUnavailableScreen
  : Platform.OS === 'web'
    ? require('../screens/orders/CreateOrderScreen.web').default
    : require('../screens/orders/CreateOrderScreen').default;

function MainTabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        tabBarIcon: ({ focused, color, size }) => {
          let iconName: keyof typeof Ionicons.glyphMap;

          switch (route.name) {
            case 'Dashboard':
              iconName = focused ? 'home' : 'home-outline';
              break;
            case 'Customers':
              iconName = focused ? 'people' : 'people-outline';
              break;
            case 'Orders':
              iconName = focused ? 'receipt' : 'receipt-outline';
              break;
            case 'Beat Plan':
              iconName = focused ? 'map' : 'map-outline';
              break;
            case 'More':
              iconName = focused ? 'grid' : 'grid-outline';
              break;
            default:
              iconName = 'home-outline';
          }

          return <Ionicons name={iconName} size={size} color={color} />;
        },
        tabBarActiveTintColor: tone.accent,
        tabBarInactiveTintColor: tone.textFaint,
        tabBarStyle: { backgroundColor: tone.surface, borderTopColor: tone.border },
        headerShown: false,
      })}
    >
      <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ tabBarLabel: t('nav.dashboard'), title: t('nav.dashboard') }} />
      <Tab.Screen name="Beat Plan" component={BeatPlanScreen} options={{ tabBarLabel: t('nav.route'), title: t('nav.route') }} />
      <Tab.Screen name="Customers" component={CustomersScreen} options={{ tabBarLabel: t('nav.customers'), title: t('nav.customers') }} />
      <Tab.Screen name="Orders" component={OrdersScreen} options={{ tabBarLabel: t('nav.orders'), title: t('nav.orders') }} />
      <Tab.Screen name="More" component={MoreScreen} options={{ tabBarLabel: t('nav.more'), title: t('nav.more') }} />
    </Tab.Navigator>
  );
}

function AuthenticatedMain() {
  return (
    <View style={{ flex: 1 }}>
      <NotificationNavigationBridge />
      <MainTabs />
    </View>
  );
}

export default function AppNavigator() {
  const { user, loading } = useAuth();
  // Remount the navigator when the UI language changes so every screen re-reads its strings.
  const { language } = useLanguage();
  const mode = useThemeMode();
  const insets = useSafeAreaInsets();

  const [isSyncing, setIsSyncing] = React.useState(false);
  const [syncPending, setSyncPending] = React.useState(0);

  const refreshSyncStatus = React.useCallback(async () => {
    if (isMobilePreviewRuntime) {
      setSyncPending(0);
      return;
    }

    try {
      const status = await fieldDataSource.getSyncStatus();
      setSyncPending(status.pending + status.retrying);
    } catch (error) {
      console.error('Failed to fetch sync status', error);
    }
  }, []);

  const handleSync = async () => {
    setIsSyncing(true);
    try {
      await fieldDataSource.syncNow();
    } catch (e) {
      console.error('Sync failed', e);
    } finally {
      await refreshSyncStatus();
      setIsSyncing(false);
    }
  };

  React.useEffect(() => {
    if (Platform.OS === 'web') return;

    // UAE PDPL (2026-12-24): background location only during the working day (day start to day end), see services/workingDay.ts.
    // Background location needs a separate (Android 11+: settings-screen) permission; not having it is an expected state.
    applyTrackingPolicy(Boolean(user) && !isExpoGo).catch(console.error);
    refreshSyncStatus().catch(console.error);
  }, [user, refreshSyncStatus]);
  // spec gap #12: push queued work within 30 seconds while the app is open, signed in and online
  React.useEffect(() => { foregroundSync.setSignedIn(Boolean(user)); }, [user]);

  if (loading) {
    return <LoadingScreen />;
  }

  const HeaderSyncButton = () => (
    <TouchableOpacity
      onPress={handleSync}
      disabled={isExpoGo}
      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
      accessibilityRole="button"
      accessibilityLabel="Sync now"
      style={{ marginRight: 16, position: 'relative', opacity: isExpoGo ? 0.4 : 1 }}
    >
      {isSyncing ? <ActivityIndicator color={tone.onHeader} /> : <Ionicons name="sync-outline" size={24} color={tone.onHeader} />}
      {!isSyncing && syncPending > 0 && (
        <View style={{ position: 'absolute', top: -6, right: -8, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: tone.danger, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 }}>
          <Text style={{ color: tone.onAccent, fontSize: 10, fontWeight: '700' }}>{syncPending > 9 ? '9+' : String(syncPending)}</Text>
        </View>
      )}
    </TouchableOpacity>
  );

  return (
    <>
    <PrivacyNoticeGate userId={(user as any)?.id || (user as any)?.userId || null} />
    <Stack.Navigator key={`${language}-${mode}`}
      screenOptions={{ 
        headerShown: false,
        headerRight: () => <HeaderSyncButton />,
        headerStyle: { backgroundColor: tone.header, borderBottomWidth: 0, elevation: 0, shadowOpacity: 0 },
        headerTintColor: tone.onHeader,
        headerTitleStyle: { fontWeight: '700' },
        // screens draw their own header: keep it below the status bar and buttons above the phone's navigation bar
        cardStyle: { backgroundColor: tone.header, paddingTop: insets.top, paddingBottom: insets.bottom },
      }}>
      {user ? (
        <>
          <Stack.Screen name="Main" component={AuthenticatedMain} options={{ headerShown: true, title: t('app.name'), cardStyle: { backgroundColor: tone.bg } }} />
          <Stack.Screen name="CustomerDetail" component={CustomerDetailScreen} />
          <Stack.Screen name="FieldWork" component={FieldWorkScreen} />
          <Stack.Screen name="CreateOrder" component={CreateOrderScreen} />
          <Stack.Screen name="OrderDetail" component={OrderDetailScreen} />
          <Stack.Screen name="Profile" component={ProfileScreen} />
          <Stack.Screen name="Messages" component={MessagesScreen} />
          <Stack.Screen name="Help" component={HelpScreen} />
          <Stack.Screen name="VanStock" component={VanStockScreen} />
          <Stack.Screen name="VanUnload" component={VanUnloadScreen} />
          <Stack.Screen name="StockCount" component={StockCountScreen} />
          {__DEV__ && <Stack.Screen name="DevOfflineTest" component={DevOfflineTestScreen} />}
          <Stack.Screen name="Deliveries" component={DeliveriesScreen} />
          <Stack.Screen name="Collections" component={CollectionsScreen} />
          <Stack.Screen name="NewCollection" component={NewCollectionScreen} />
          <Stack.Screen name="LoadPlanning" component={LoadPlanningScreen} />
          <Stack.Screen name="Returns" component={ReturnsScreen} />
          <Stack.Screen name="NewReturn" component={NewReturnScreen} />
          <Stack.Screen name="Expenses" component={ExpensesScreen} />
          <Stack.Screen name="Promotions" component={PromotionsScreen} />
          <Stack.Screen name="Merchandising" component={MerchandisingScreen} />
          <Stack.Screen name="VehicleManagement" component={VehicleManagementScreen} />
          <Stack.Screen name="Warehouse" component={WarehouseScreen} />
          <Stack.Screen name="InvoiceDetails" component={InvoiceDetailsScreen} />
          <Stack.Screen name="Performance" component={PerformanceScreen} />
          <Stack.Screen name="DayStart" component={DayStartScreen} />
          <Stack.Screen name="DayEnd" component={DayEndScreen} />
          <Stack.Screen name="SyncStatus" component={SyncStatusScreen} />
          <Stack.Screen name="PrintPreview" component={PrintPreviewScreen} />
        </>
      ) : (
        <Stack.Screen name="Login" component={LoginScreen} />
      )}
    </Stack.Navigator>
    </>
  );
}
