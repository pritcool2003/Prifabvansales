import {
  NotificationPayload,
  NotificationTapHandler,
  PushRegistration,
} from './types';

export interface NotificationAdapter {
  register(): Promise<PushRegistration>;
  refreshToken(): Promise<PushRegistration>;
  getToken(): Promise<string | null>;
  sendTokenToServer(token: string): Promise<void>;
  removeTokenFromServer(): Promise<void>;
  showForeground(notification: NotificationPayload): Promise<void>;
  setBadgeCount(count: number): Promise<void>;
  getBadgeCount(): Promise<number>;
  initializeListeners(handlers: {
    onForeground?: (payload: NotificationPayload & { raw?: unknown }) => void;
    onTap?: NotificationTapHandler;
  }): void;
  cleanupListeners(): void;
}
