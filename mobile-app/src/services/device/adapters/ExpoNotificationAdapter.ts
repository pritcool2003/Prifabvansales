import { notificationService } from '../../notificationService';
import { NotificationAdapter } from '../NotificationAdapter';
import { NotificationPayload, NotificationTapHandler, PushRegistration } from '../types';

/**
 * Wraps the existing Expo notification implementation so business code
 * depends on DeviceService, not expo-notifications.
 */
export class ExpoNotificationAdapter implements NotificationAdapter {
  private tapHandler: NotificationTapHandler | null = null;

  async register(): Promise<PushRegistration> {
    const token = await notificationService.registerForPushNotifications();
    return { token, provider: 'expo' };
  }

  async refreshToken(): Promise<PushRegistration> {
    return this.register();
  }

  async getToken(): Promise<string | null> {
    return notificationService.getPushToken();
  }

  async sendTokenToServer(token: string): Promise<void> {
    await notificationService.sendTokenToServer(token);
  }

  async removeTokenFromServer(): Promise<void> {
    await notificationService.removeTokenFromServer();
  }

  async showForeground(notification: NotificationPayload): Promise<void> {
    await notificationService.showNotification(
      notification.title || 'Vansales',
      notification.body || '',
      notification.data
    );
  }

  async setBadgeCount(count: number): Promise<void> {
    await notificationService.setBadgeCount(count);
  }

  async getBadgeCount(): Promise<number> {
    return notificationService.getBadgeCount();
  }

  initializeListeners(handlers: {
    onForeground?: (payload: NotificationPayload & { raw?: unknown }) => void;
    onTap?: NotificationTapHandler;
  }): void {
    this.tapHandler = handlers.onTap || null;
    notificationService.initializeNotificationListeners(
      (notification) => {
        handlers.onForeground?.({
          title: notification?.request?.content?.title,
          body: notification?.request?.content?.body,
          data: notification?.request?.content?.data,
          raw: notification,
        });
      },
      (response) => {
        const content = response?.notification?.request?.content || {};
        const payload = {
          title: content.title,
          body: content.body,
          data: content.data || {},
          raw: response,
        };
        handlers.onTap?.(payload);
        this.tapHandler?.(payload);
      }
    );
  }

  cleanupListeners(): void {
    notificationService.cleanupNotificationListeners();
    this.tapHandler = null;
  }
}
