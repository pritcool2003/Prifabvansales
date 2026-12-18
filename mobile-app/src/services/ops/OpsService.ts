/**
 * Enterprise Operations facade.
 * App code should use opsService — never Sentry/Firebase/analytics SDKs directly.
 */

import { AnalyticsService } from './AnalyticsService';
import { CrashRecoveryCoordinator } from './CrashRecoveryCoordinator';
import { FeatureFlagService } from './FeatureFlagService';
import { HealthCheckService } from './HealthCheckService';
import { LoggingService } from './LoggingService';
import { MonitoringService } from './MonitoringService';
import { RemoteConfigurationService } from './RemoteConfigurationService';
import { ConsoleLoggingService } from './adapters/ConsoleLoggingService';
import { CompositeAnalyticsAdapter } from './adapters/CompositeAnalyticsAdapter';
import { DefaultCrashRecoveryCoordinator } from './adapters/DefaultCrashRecoveryCoordinator';
import { DefaultFeatureFlagService } from './adapters/DefaultFeatureFlagService';
import { DefaultHealthCheckService } from './adapters/DefaultHealthCheckService';
import { AsyncRemoteConfigurationService } from './adapters/AsyncRemoteConfigurationService';
import { SentryMonitoringAdapter } from './adapters/SentryMonitoringAdapter';
import { resolveReleaseInfo } from './releaseInfo';
import {
  AnalyticsProps,
  CrashRecord,
  HealthReport,
  LogContext,
  OpsUserContext,
  RecoveryReport,
  ReleaseInfo,
  RemoteConfigSnapshot,
} from './types';

export type OpsServiceDeps = {
  logging?: LoggingService;
  monitoring?: MonitoringService;
  analytics?: AnalyticsService;
  featureFlags?: FeatureFlagService;
  remoteConfig?: RemoteConfigurationService;
  health?: HealthCheckService;
  crashRecovery?: CrashRecoveryCoordinator;
};

export class OpsService {
  private static instance: OpsService;
  private bootstrapped = false;

  readonly logging: LoggingService;
  readonly monitoring: MonitoringService;
  readonly analytics: AnalyticsService;
  readonly featureFlags: FeatureFlagService;
  readonly remoteConfig: RemoteConfigurationService;
  readonly health: HealthCheckService;
  readonly crashRecovery: CrashRecoveryCoordinator;

  private release: ReleaseInfo;

  private constructor(deps?: OpsServiceDeps) {
    const logging = deps?.logging || new ConsoleLoggingService();
    const remoteConfig =
      deps?.remoteConfig || new AsyncRemoteConfigurationService();
    const monitoring = deps?.monitoring || new SentryMonitoringAdapter();
    const analytics = deps?.analytics || new CompositeAnalyticsAdapter();
    const featureFlags =
      deps?.featureFlags || new DefaultFeatureFlagService(remoteConfig);
    const health = deps?.health || new DefaultHealthCheckService(remoteConfig);
    const crashRecovery =
      deps?.crashRecovery || new DefaultCrashRecoveryCoordinator(logging);

    this.logging = logging;
    this.remoteConfig = remoteConfig;
    this.monitoring = monitoring;
    this.analytics = analytics;
    this.featureFlags = featureFlags;
    this.health = health;
    this.crashRecovery = crashRecovery;
    this.release = resolveReleaseInfo();

    // Bridge logger → Sentry breadcrumbs without coupling screens to Sentry.
    if (logging instanceof ConsoleLoggingService) {
      logging.addSink((level, message, context) => {
        if (!this.monitoring.isEnabled()) return;
        const sentryLevel =
          level === 'error' ? 'error' : level === 'warn' ? 'warning' : level === 'debug' ? 'debug' : 'info';
        this.monitoring.addBreadcrumb(message, context as AnalyticsProps, sentryLevel);
      });
    }
  }

  static create(deps?: OpsServiceDeps) {
    return new OpsService(deps);
  }

  static getInstance() {
    if (!OpsService.instance) {
      OpsService.instance = new OpsService();
    }
    return OpsService.instance;
  }

  static configureForTests(factory: () => OpsService) {
    OpsService.instance = factory();
  }

  getReleaseInfo() {
    return this.release;
  }

  async bootstrap(): Promise<{
    release: ReleaseInfo;
    config: RemoteConfigSnapshot;
    recovery: RecoveryReport;
    health: HealthReport;
  }> {
    if (this.bootstrapped) {
      return {
        release: this.release,
        config: this.remoteConfig.get(),
        recovery: {
          attempted: false,
          recovered: true,
          steps: [],
          lastCrash: await this.crashRecovery.getLastCrash(),
        },
        health: await this.health.runAll(),
      };
    }

    this.release = resolveReleaseInfo();
    this.logging.info('Ops bootstrap starting', {
      release: this.release.name,
      environment: this.release.environment,
    });

    if (this.remoteConfig instanceof AsyncRemoteConfigurationService) {
      await this.remoteConfig.hydrate();
    }
    const config = await this.remoteConfig.refresh();
    this.logging.setLevel(config.logLevel);

    if (this.featureFlags instanceof DefaultFeatureFlagService) {
      await this.featureFlags.ensureLoaded();
    }

    await this.monitoring.init(this.release);

    this.analytics.init();
    if (this.analytics instanceof CompositeAnalyticsAdapter) {
      this.analytics.setEnabled(config.analyticsEnabled);
    }

    const recovery = await this.crashRecovery.runStartupRecovery();
    if (recovery.attempted) {
      this.analytics.track('ops_crash_recovery', {
        recovered: recovery.recovered,
        steps: recovery.steps.length,
      });
    }

    const health = await this.health.runAll();
    this.analytics.track('ops_bootstrap', {
      overall_health: health.overall,
      sentry: this.monitoring.isEnabled(),
      analytics: this.analytics.isEnabled(),
    });

    this.bootstrapped = true;
    this.logging.info('Ops bootstrap complete', {
      health: health.overall,
      sentry: this.monitoring.isEnabled(),
    });

    return { release: this.release, config, recovery, health };
  }

  // Convenience API used by compatibility shim / app code
  setUserContext(user: OpsUserContext | null) {
    this.monitoring.setUser(user);
    this.analytics.setUser(user);
  }

  captureException(error: unknown, context?: Record<string, unknown>) {
    this.logging.error('Exception captured', {
      message: error instanceof Error ? error.message : String(error),
    });
    this.monitoring.captureException(error, context);
  }

  trackEvent(name: string, props?: AnalyticsProps) {
    this.monitoring.addBreadcrumb(name, props, 'info');
    this.analytics.track(name, props);
  }

  trackScreenView(screenName: string) {
    this.analytics.trackScreen(screenName);
    this.monitoring.addBreadcrumb('screen_view', { screen_name: screenName }, 'info');
  }

  log = {
    debug: (message: string, context?: LogContext) => this.logging.debug(message, context),
    info: (message: string, context?: LogContext) => this.logging.info(message, context),
    warn: (message: string, context?: LogContext) => this.logging.warn(message, context),
    error: (message: string, context?: LogContext) => this.logging.error(message, context),
  };

  isFeatureEnabled(flag: string, defaultValue = false) {
    return this.featureFlags.isEnabled(flag, defaultValue);
  }

  async recordCrash(
    input: Omit<CrashRecord, 'id' | 'recovered' | 'occurredAt'> & { recovered?: boolean }
  ) {
    const record = await this.crashRecovery.recordFailure(input);
    this.monitoring.captureMessage(`crash:${record.category}:${record.reason}`, 'error');
    return record;
  }
}

export const opsService = OpsService.getInstance();
