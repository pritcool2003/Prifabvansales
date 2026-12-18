import { AnalyticsProps, OpsUserContext, ReleaseInfo } from './types';

export interface MonitoringService {
  init(release: ReleaseInfo): Promise<void> | void;
  setUser(user: OpsUserContext | null): void;
  addBreadcrumb(message: string, data?: AnalyticsProps, level?: 'debug' | 'info' | 'warning' | 'error'): void;
  captureException(error: unknown, context?: Record<string, unknown>): void;
  captureMessage(message: string, level?: 'info' | 'warning' | 'error'): void;
  isEnabled(): boolean;
}
