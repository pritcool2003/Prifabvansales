import { isExpoGo } from '../../../utils/runtime';
import { MonitoringService } from '../MonitoringService';
import { AnalyticsProps, OpsUserContext, ReleaseInfo } from '../types';
import { requireOptional } from '../../../utils/optionalModules';

type SentryModule = {
  init: (options: Record<string, unknown>) => void;
  setUser: (user: Record<string, unknown> | null) => void;
  addBreadcrumb: (crumb: Record<string, unknown>) => void;
  captureException: (error: unknown, hint?: Record<string, unknown>) => void;
  captureMessage: (message: string, level?: string) => void;
  setTag?: (key: string, value: string) => void;
  setRelease?: (release: string) => void;
};

function dynamicRequire(name: string): any {
  return requireOptional(name);
}

function loadSentry(): SentryModule | null {
  if (isExpoGo) return null;
  try {
    return dynamicRequire('@sentry/react-native') as SentryModule;
  } catch {
    try {
      // Legacy package name still used in some builds
      return dynamicRequire('sentry-expo') as SentryModule;
    } catch {
      return null;
    }
  }
}

/**
 * Production monitoring adapter for Sentry.
 * Optional at runtime — Expo Go and missing native modules degrade gracefully.
 */
export class SentryMonitoringAdapter implements MonitoringService {
  private sentry: SentryModule | null = null;
  private enabled = false;
  private release: ReleaseInfo | null = null;

  async init(release: ReleaseInfo) {
    this.release = release;
    const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
    if (!dsn) {
      this.enabled = false;
      return;
    }

    this.sentry = loadSentry();
    if (!this.sentry?.init) {
      this.enabled = false;
      return;
    }

    try {
      this.sentry.init({
        dsn,
        enableInExpoDevelopment: false,
        debug: false,
        environment: release.environment,
        release: release.name,
        dist: release.dist || release.version,
        tracesSampleRate: 0,
        enableAutoSessionTracking: true,
        attachStacktrace: true,
        beforeSend(event: any) {
          if (event?.request) {
            delete event.request.cookies;
            delete event.request.data;
            if (event.request.headers) {
              delete event.request.headers.Authorization;
              delete event.request.headers.authorization;
            }
          }
          return event;
        },
      });
      this.sentry.setTag?.('app.channel', release.channel || 'unknown');
      this.sentry.setTag?.('app.version', release.version);
      this.enabled = true;
    } catch {
      this.enabled = false;
    }
  }

  isEnabled() {
    return this.enabled;
  }

  setUser(user: OpsUserContext | null) {
    try {
      this.sentry?.setUser?.(
        user
          ? { id: user.id, email: user.email, username: user.email, role: user.role }
          : null
      );
    } catch {
      // ignore
    }
  }

  addBreadcrumb(
    message: string,
    data?: AnalyticsProps,
    level: 'debug' | 'info' | 'warning' | 'error' = 'info'
  ) {
    try {
      this.sentry?.addBreadcrumb?.({
        category: 'app',
        message,
        data: data || {},
        level,
      });
    } catch {
      // ignore
    }
  }

  captureException(error: unknown, context?: Record<string, unknown>) {
    try {
      this.sentry?.captureException?.(error, context ? { extra: context } : undefined);
    } catch {
      // ignore
    }
  }

  captureMessage(message: string, level: 'info' | 'warning' | 'error' = 'info') {
    try {
      this.sentry?.captureMessage?.(message, level);
    } catch {
      // ignore
    }
  }
}

export class NoopMonitoringAdapter implements MonitoringService {
  init() {}
  setUser() {}
  addBreadcrumb() {}
  captureException() {}
  captureMessage() {}
  isEnabled() {
    return false;
  }
}
