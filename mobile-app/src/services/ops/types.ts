/**
 * Enterprise Operations Framework — shared models.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';

export type PrinterTypePreference = 'bluetooth' | 'system' | 'pdf' | 'auto';

export interface LogContext {
  [key: string]: string | number | boolean | null | undefined;
}

export interface AnalyticsProps {
  [key: string]: string | number | boolean | null | undefined;
}

export interface OpsUserContext {
  id?: string;
  email?: string;
  role?: string;
}

export interface ReleaseInfo {
  name: string;
  version: string;
  channel?: string;
  environment: string;
  dist?: string;
}

export interface RemoteConfigSnapshot {
  apiBaseUrl: string;
  logLevel: LogLevel;
  printerType: PrinterTypePreference;
  featureFlags: Record<string, boolean>;
  environment: string;
  sentryEnabled: boolean;
  analyticsEnabled: boolean;
  healthCheckIntervalMs: number;
  updatedAt: string;
  source: 'defaults' | 'env' | 'storage' | 'remote';
}

export interface HealthCheckResult {
  name: string;
  status: HealthStatus;
  message?: string;
  latencyMs?: number;
  details?: Record<string, unknown>;
  checkedAt: string;
}

export interface HealthReport {
  overall: HealthStatus;
  checks: HealthCheckResult[];
  checkedAt: string;
}

export interface CrashRecord {
  id: string;
  reason: string;
  category: 'startup' | 'database' | 'permission' | 'sync' | 'render' | 'unknown';
  message: string;
  stack?: string;
  recovered: boolean;
  occurredAt: string;
}

export interface RecoveryStepResult {
  step: string;
  ok: boolean;
  message?: string;
}

export interface RecoveryReport {
  attempted: boolean;
  recovered: boolean;
  steps: RecoveryStepResult[];
  lastCrash: CrashRecord | null;
}
