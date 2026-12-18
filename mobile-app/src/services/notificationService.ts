import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { notificationsAPI } from './api';
import { isExpoGo, supportsNativeBackgroundTasks } from '../utils/runtime';
import { requireOptional } from '../utils/optionalModules';

const PUSH_TOKEN_KEY = 'expo_push_token';
const NOTIFICATION_TASK_NAME = 'vansales-notification-task';

type NotificationSubscription = { remove: () => void };

function dynamicRequire(packageName: string): any {
  return requireOptional(packageName);
}

function getNotificationModules() {
  const Notifications = dynamicRequire('expo-notifications');
  const Device = dynamicRequire('expo-device');
  const Constants = dynamicRequire('expo-constants').default;
  const TaskManager = supportsNativeBackgroundTasks ? dynamicRequire('expo-task-manager') : null;

  return { Notifications, Device, Constants, TaskManager };
}

export class NotificationService {
  private foregroundSubscription: NotificationSubscription | null = null;
  private responseSubscription: NotificationSubscription | null = null;
  private handlerConfigured = false;
  private taskDefined = false;

  private configureNotificationHandler() {
    if (this.handlerConfigured || Platform.OS === 'web' || isExpoGo) return;

    const { Notifications } = getNotificationModules();
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
      }),
    });

    this.handlerConfigured = true;
  }

  private defineBackgroundTask() {
    if (!supportsNativeBackgroundTasks || this.taskDefined) return;

    const { TaskManager } = getNotificationModules();
    if (!TaskManager || TaskManager.isTaskDefined(NOTIFICATION_TASK_NAME)) {
      this.taskDefined = true;
      return;
    }

    TaskManager.defineTask(NOTIFICATION_TASK_NAME, async ({ data, error }: any) => {
      if (error) {
        console.error('Background notification task failed:', error);
        return;
      }

      if (data) {
        console.log('Background notification received:', data);
      }
    });

    this.taskDefined = true;
  }

  private getExpoProjectId(Constants: any): string | undefined {
    const easProjectId = Constants?.easConfig?.projectId;
    const configProjectId = Constants?.expoConfig?.extra?.eas?.projectId;
    const envProjectId = process.env.EXPO_PUBLIC_EXPO_PROJECT_ID;

    return easProjectId || configProjectId || envProjectId;
  }

  async registerForPushNotifications(): Promise<string | null> {
    if (Platform.OS === 'web' || isExpoGo) {
      console.log('Push notifications skipped in Expo Go.');
      return null;
    }

    const { Notifications, Device, Constants } = getNotificationModules();
    this.configureNotificationHandler();

    if (!Device.isDevice) {
      console.warn('Push notifications only work on physical devices');
      return null;
    }

    try {
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;

      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== 'granted') {
        console.warn('Push notification permission not granted');
        return null;
      }

      const projectId = this.getExpoProjectId(Constants);
      if (!projectId) {
        throw new Error(
          'Expo projectId missing. Set EXPO_PUBLIC_EXPO_PROJECT_ID or configure extra.eas.projectId.'
        );
      }

      const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
      const token = tokenData.data;
      await AsyncStorage.setItem(PUSH_TOKEN_KEY, token);

      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'Default',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: '#3B82F6',
        });

        await Notifications.setNotificationChannelAsync('orders', {
          name: 'Orders',
          importance: Notifications.AndroidImportance.HIGH,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: '#10B981',
          sound: 'default',
        });
      }

      await this.ensureBackgroundNotificationTaskRegistered();

      console.log('Push token registered:', token);
      return token;
    } catch (error) {
      console.error('Failed to register for push notifications:', error);
      return null;
    }
  }

  async ensureBackgroundNotificationTaskRegistered() {
    if (Platform.OS === 'web' || !supportsNativeBackgroundTasks) return;

    try {
      const { Notifications, TaskManager } = getNotificationModules();
      this.defineBackgroundTask();

      const isRegistered = await TaskManager.isTaskRegisteredAsync(NOTIFICATION_TASK_NAME);
      if (!isRegistered) {
        await Notifications.registerTaskAsync(NOTIFICATION_TASK_NAME);
      }
    } catch (error) {
      console.error('Failed to register background notification task:', error);
    }
  }

  async getPushToken(): Promise<string | null> {
    return AsyncStorage.getItem(PUSH_TOKEN_KEY);
  }

  async sendTokenToServer(token: string) {
    try {
      await notificationsAPI.registerDeviceToken(token);
      console.log('Push token sent to server');
    } catch (error) {
      console.error('Failed to send push token to server:', error);
    }
  }

  async removeTokenFromServer() {
    try {
      await notificationsAPI.unregisterDeviceToken();
      console.log('Push token removed from server');
    } catch (error) {
      console.error('Failed to remove push token on server:', error);
    }
  }

  async scheduleLocalNotification(
    title: string,
    body: string,
    data?: Record<string, unknown>,
    triggerSeconds: number = 1
  ) {
    if (Platform.OS === 'web' || isExpoGo) return;

    try {
      const { Notifications } = getNotificationModules();
      await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          data,
          sound: 'default',
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: triggerSeconds,
        },
      });

      console.log('Local notification scheduled');
    } catch (error) {
      console.error('Failed to schedule notification:', error);
    }
  }

  async showNotification(title: string, body: string, data?: Record<string, unknown>) {
    await this.scheduleLocalNotification(title, body, data, 1);
  }

  async cancelAllNotifications() {
    if (Platform.OS === 'web' || isExpoGo) return;
    const { Notifications } = getNotificationModules();
    await Notifications.cancelAllScheduledNotificationsAsync();
  }

  async getBadgeCount(): Promise<number> {
    if (Platform.OS === 'web' || isExpoGo) return 0;
    const { Notifications } = getNotificationModules();
    return Notifications.getBadgeCountAsync();
  }

  async setBadgeCount(count: number) {
    if (Platform.OS === 'web' || isExpoGo) return;
    const { Notifications } = getNotificationModules();
    await Notifications.setBadgeCountAsync(count);
  }

  addNotificationReceivedListener(callback: (notification: any) => void): NotificationSubscription | null {
    if (Platform.OS === 'web' || isExpoGo) return null;
    const { Notifications } = getNotificationModules();
    return Notifications.addNotificationReceivedListener(callback);
  }

  addNotificationResponseListener(callback: (response: any) => void): NotificationSubscription | null {
    if (Platform.OS === 'web' || isExpoGo) return null;
    const { Notifications } = getNotificationModules();
    return Notifications.addNotificationResponseReceivedListener(callback);
  }

  initializeNotificationListeners(
    onForeground?: (notification: any) => void,
    onResponse?: (response: any) => void
  ) {
    if (Platform.OS === 'web' || isExpoGo) return;

    this.cleanupNotificationListeners();
    this.configureNotificationHandler();

    this.foregroundSubscription = this.addNotificationReceivedListener((notification) => {
      console.log('Foreground notification received:', notification.request.identifier);
      onForeground?.(notification);
    });

    this.responseSubscription = this.addNotificationResponseListener((response) => {
      console.log('Notification interaction received:', response.notification.request.identifier);
      onResponse?.(response);
    });
  }

  cleanupNotificationListeners() {
    if (this.foregroundSubscription) {
      this.foregroundSubscription.remove();
      this.foregroundSubscription = null;
    }

    if (this.responseSubscription) {
      this.responseSubscription.remove();
      this.responseSubscription = null;
    }
  }
}

export const notificationService = new NotificationService();
