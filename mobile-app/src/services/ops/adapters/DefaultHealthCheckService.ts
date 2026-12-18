import { Platform } from 'react-native';
import { isExpoGo } from '../../../utils/runtime';
import { HealthCheckService } from '../HealthCheckService';
import { RemoteConfigurationService } from '../RemoteConfigurationService';
import { HealthCheckResult, HealthReport, HealthStatus } from '../types';

function worst(statuses: HealthStatus[]): HealthStatus {
  if (statuses.includes('unhealthy')) return 'unhealthy';
  if (statuses.includes('degraded')) return 'degraded';
  if (statuses.includes('unknown')) return 'unknown';
  return 'healthy';
}

export class DefaultHealthCheckService implements HealthCheckService {
  constructor(private remoteConfig: RemoteConfigurationService) {}

  async runAll(): Promise<HealthReport> {
    const checks = await Promise.all([
      this.checkBackend(),
      this.checkDatabase(),
      this.checkOfflineQueue(),
      this.checkSyncEngine(),
      this.checkAuthentication(),
    ]);
    return {
      overall: worst(checks.map((c) => c.status)),
      checks,
      checkedAt: new Date().toISOString(),
    };
  }

  async run(name: string): Promise<HealthReport> {
    const map: Record<string, () => Promise<HealthCheckResult>> = {
      backend: () => this.checkBackend(),
      database: () => this.checkDatabase(),
      offline_queue: () => this.checkOfflineQueue(),
      sync_engine: () => this.checkSyncEngine(),
      authentication: () => this.checkAuthentication(),
    };
    const fn = map[name];
    const check = fn
      ? await fn()
      : {
          name,
          status: 'unknown' as HealthStatus,
          message: 'Unknown health check',
          checkedAt: new Date().toISOString(),
        };
    return {
      overall: check.status,
      checks: [check],
      checkedAt: new Date().toISOString(),
    };
  }

  private async checkBackend(): Promise<HealthCheckResult> {
    const started = Date.now();
    const base = this.remoteConfig.get().apiBaseUrl.replace(/\/$/, '');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      const res = await fetch(`${base}/health`, { signal: controller.signal, credentials: 'omit' });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        return {
          name: 'backend',
          status: 'unhealthy',
          message: `HTTP ${res.status}`,
          latencyMs,
          checkedAt: new Date().toISOString(),
        };
      }
      return {
        name: 'backend',
        status: latencyMs > 3000 ? 'degraded' : 'healthy',
        message: 'Backend reachable',
        latencyMs,
        checkedAt: new Date().toISOString(),
      };
    } catch (error: any) {
      return {
        name: 'backend',
        status: 'unhealthy',
        message: error?.message || 'Backend unreachable',
        latencyMs: Date.now() - started,
        checkedAt: new Date().toISOString(),
      };
    }
  }

  private async checkDatabase(): Promise<HealthCheckResult> {
    const started = Date.now();
    const base = this.remoteConfig.get().apiBaseUrl.replace(/\/$/, '');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      const res = await fetch(`${base}/ready`, { signal: controller.signal, credentials: 'omit' });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      if (res.status === 503) {
        return {
          name: 'database',
          status: 'unhealthy',
          message: 'Database not ready',
          latencyMs,
          checkedAt: new Date().toISOString(),
        };
      }
      if (!res.ok) {
        return {
          name: 'database',
          status: 'degraded',
          message: `HTTP ${res.status}`,
          latencyMs,
          checkedAt: new Date().toISOString(),
        };
      }
      return {
        name: 'database',
        status: 'healthy',
        message: 'Database ready',
        latencyMs,
        checkedAt: new Date().toISOString(),
      };
    } catch (error: any) {
      return {
        name: 'database',
        status: 'unhealthy',
        message: error?.message || 'Readiness check failed',
        latencyMs: Date.now() - started,
        checkedAt: new Date().toISOString(),
      };
    }
  }

  private async checkOfflineQueue(): Promise<HealthCheckResult> {
    if (Platform.OS === 'web' || isExpoGo) {
      return {
        name: 'offline_queue',
        status: 'healthy',
        message: 'Online-only runtime (no offline queue)',
        checkedAt: new Date().toISOString(),
      };
    }
    try {
      const { fieldDataSource } = require('../../fieldDataSource');
      const status = await fieldDataSource.getSyncStatus();
      const pending = Number(status.pending || 0) + Number(status.retrying || 0);
      const failed = Number(status.failed || 0);
      let healthStatus: HealthStatus = 'healthy';
      if (failed > 0) healthStatus = 'degraded';
      if (failed > 25 || pending > 200) healthStatus = 'unhealthy';
      return {
        name: 'offline_queue',
        status: healthStatus,
        message: `pending=${pending} failed=${failed}`,
        details: status,
        checkedAt: new Date().toISOString(),
      };
    } catch (error: any) {
      return {
        name: 'offline_queue',
        status: 'degraded',
        message: error?.message || 'Unable to read offline queue',
        checkedAt: new Date().toISOString(),
      };
    }
  }

  private async checkSyncEngine(): Promise<HealthCheckResult> {
    if (Platform.OS === 'web' || isExpoGo) {
      return {
        name: 'sync_engine',
        status: 'healthy',
        message: 'Sync engine not used in preview runtime',
        checkedAt: new Date().toISOString(),
      };
    }
    try {
      const { syncEngine } = require('../../syncEngine');
      const initialized = typeof syncEngine?.initialize === 'function';
      return {
        name: 'sync_engine',
        status: initialized ? 'healthy' : 'degraded',
        message: initialized ? 'Sync engine available' : 'Sync engine missing',
        checkedAt: new Date().toISOString(),
      };
    } catch (error: any) {
      return {
        name: 'sync_engine',
        status: 'unhealthy',
        message: error?.message || 'Sync engine unavailable',
        checkedAt: new Date().toISOString(),
      };
    }
  }

  private async checkAuthentication(): Promise<HealthCheckResult> {
    try {
      // S2.0b: asks the API client (session credentials) instead of reading the token from storage
      const { apiClient } = require('../../api');
      const health = apiClient.credentialHealth();
      if (!health.persisted) {
        return {
          name: 'authentication',
          status: 'degraded',
          message: health.state === 'persist-degraded' ? 'Sign-in details could not be saved on this device' : 'Sign-in details state unknown',
          checkedAt: new Date().toISOString(),
        };
      }
      const present = health.present || (await apiClient.hasSession());
      return {
        name: 'authentication',
        status: present ? 'healthy' : 'degraded',
        message: present ? 'Session token present' : 'No session token',
        checkedAt: new Date().toISOString(),
      };
    } catch (error: any) {
      return {
        name: 'authentication',
        status: 'unhealthy',
        message: error?.message || 'Auth storage check failed',
        checkedAt: new Date().toISOString(),
      };
    }
  }
}
