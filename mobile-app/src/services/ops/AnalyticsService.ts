import { AnalyticsProps, OpsUserContext } from './types';

export interface AnalyticsService {
  init(): Promise<void> | void;
  setUser(user: OpsUserContext | null): void;
  track(event: string, props?: AnalyticsProps): void;
  trackScreen(screenName: string): void;
  isEnabled(): boolean;
}
