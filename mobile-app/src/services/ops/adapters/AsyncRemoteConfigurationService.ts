import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { RemoteConfigurationService } from '../RemoteConfigurationService';
import { LogLevel, PrinterTypePreference, RemoteConfigSnapshot } from '../types';
import { API_BASE_URL_VALUE } from '../../apiSecurity';

const STORAGE_KEY = 'ops:remote_config:v1';

function envLogLevel(): LogLevel {
  const raw = String(process.env.EXPO_PUBLIC_LOG_LEVEL || '').toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') return raw;
  return __DEV__ ? 'debug' : 'info';
}

function buildDefaults(): RemoteConfigSnapshot {
  return {
    apiBaseUrl: API_BASE_URL_VALUE,
    logLevel: envLogLevel(),
    printerType: (process.env.EXPO_PUBLIC_PRINTER_TYPE as PrinterTypePreference) || 'auto',
    featureFlags: {
      bluetooth_print: true,
      barcode_scan: true,
      push_notifications: true,
      background_location: Platform.OS !== 'web',
      merchandising_gallery: true,
      ops_health_banner: false,
    },
    environment: process.env.EXPO_PUBLIC_APP_ENV || (__DEV__ ? 'development' : 'production'),
    sentryEnabled: Boolean(process.env.EXPO_PUBLIC_SENTRY_DSN),
    analyticsEnabled: process.env.EXPO_PUBLIC_ANALYTICS_ENABLED !== 'false',
    healthCheckIntervalMs: 60_000,
    updatedAt: new Date().toISOString(),
    source: 'defaults',
  };
}

export class AsyncRemoteConfigurationService implements RemoteConfigurationService {
  private config: RemoteConfigSnapshot = buildDefaults();
  private listeners = new Set<(config: RemoteConfigSnapshot) => void>();
  private hydrated = false;

  get() {
    return this.config;
  }

  subscribe(listener: (config: RemoteConfigSnapshot) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    for (const listener of this.listeners) {
      try {
        listener(this.config);
      } catch {
        // ignore
      }
    }
  }

  async hydrate() {
    if (this.hydrated) return this.config;
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const stored = JSON.parse(raw) as Partial<RemoteConfigSnapshot>;
        this.config = {
          ...buildDefaults(),
          ...stored,
          featureFlags: {
            ...buildDefaults().featureFlags,
            ...(stored.featureFlags || {}),
          },
          source: 'storage',
          updatedAt: new Date().toISOString(),
        };
      }
    } catch {
      this.config = buildDefaults();
    }
    this.hydrated = true;
    this.emit();
    return this.config;
  }

  async setLocalOverrides(partial: Partial<RemoteConfigSnapshot>) {
    await this.hydrate();
    this.config = {
      ...this.config,
      ...partial,
      featureFlags: {
        ...this.config.featureFlags,
        ...(partial.featureFlags || {}),
      },
      source: 'storage',
      updatedAt: new Date().toISOString(),
    };
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
    this.emit();
    return this.config;
  }

  async refresh() {
    await this.hydrate();
    const base = this.config.apiBaseUrl.replace(/\/$/, '');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      const res = await fetch(`${base}/api/mobile/runtime-config`, {
        method: 'GET',
        headers: { Accept: 'application/json', 'X-Mobile-Client': 'vansales-native' },
        // M4.4.5B-S2.0b corrective: a public endpoint; the native cookie jar is never sent to it and never filled by its response
        credentials: 'omit',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return this.config;
      const body = await res.json();
      const remoteFlags = body?.featureFlags || body?.flags || {};
      this.config = {
        ...this.config,
        apiBaseUrl: body?.apiBaseUrl || this.config.apiBaseUrl,
        logLevel: body?.logLevel || this.config.logLevel,
        printerType: body?.printerType || this.config.printerType,
        featureFlags: {
          ...this.config.featureFlags,
          ...remoteFlags,
        },
        environment: body?.environment || this.config.environment,
        sentryEnabled:
          typeof body?.sentryEnabled === 'boolean' ? body.sentryEnabled : this.config.sentryEnabled,
        analyticsEnabled:
          typeof body?.analyticsEnabled === 'boolean'
            ? body.analyticsEnabled
            : this.config.analyticsEnabled,
        healthCheckIntervalMs: Number(body?.healthCheckIntervalMs) || this.config.healthCheckIntervalMs,
        source: 'remote',
        updatedAt: new Date().toISOString(),
      };
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
      this.emit();
    } catch {
      // offline / missing endpoint — keep local config
    }
    return this.config;
  }
}
