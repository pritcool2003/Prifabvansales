import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { isExpoGo } from '../../../utils/runtime';
import { CrashRecoveryCoordinator } from '../CrashRecoveryCoordinator';
import { LoggingService } from '../LoggingService';
import { CrashRecord, RecoveryReport, RecoveryStepResult } from '../types';

const CRASH_KEY = 'ops:last_crash:v1';

function createId() {
  return `crash_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export class DefaultCrashRecoveryCoordinator implements CrashRecoveryCoordinator {
  constructor(private logger: LoggingService) {}

  async recordFailure(
    input: Omit<CrashRecord, 'id' | 'recovered' | 'occurredAt'> & { recovered?: boolean }
  ): Promise<CrashRecord> {
    const record: CrashRecord = {
      id: createId(),
      reason: input.reason,
      category: input.category,
      message: input.message,
      stack: input.stack,
      recovered: input.recovered === true,
      occurredAt: new Date().toISOString(),
    };
    await AsyncStorage.setItem(CRASH_KEY, JSON.stringify(record));
    this.logger.error('Crash recorded', {
      category: record.category,
      reason: record.reason,
      message: record.message,
    });
    return record;
  }

  async getLastCrash(): Promise<CrashRecord | null> {
    try {
      const raw = await AsyncStorage.getItem(CRASH_KEY);
      return raw ? (JSON.parse(raw) as CrashRecord) : null;
    } catch {
      return null;
    }
  }

  async markRecovered(crashId?: string) {
    const last = await this.getLastCrash();
    if (!last) return;
    if (crashId && last.id !== crashId) return;
    const next = { ...last, recovered: true };
    await AsyncStorage.setItem(CRASH_KEY, JSON.stringify(next));
  }

  async runStartupRecovery(): Promise<RecoveryReport> {
    const lastCrash = await this.getLastCrash();
    const steps: RecoveryStepResult[] = [];

    if (!lastCrash || lastCrash.recovered) {
      return {
        attempted: false,
        recovered: true,
        steps,
        lastCrash,
      };
    }

    this.logger.warn('Running startup crash recovery', {
      category: lastCrash.category,
      reason: lastCrash.reason,
    });

    steps.push(await this.stepStorage());
    steps.push(await this.stepDatabaseInit());
    steps.push(await this.stepSyncSoftRecover());
    steps.push(await this.stepPermissionsNote(lastCrash));

    const recovered = steps.every((s) => s.ok);
    if (recovered) {
      await this.markRecovered(lastCrash.id);
    }

    return {
      attempted: true,
      recovered,
      steps,
      lastCrash,
    };
  }

  private async stepStorage(): Promise<RecoveryStepResult> {
    try {
      await AsyncStorage.setItem('ops:recovery_ping', String(Date.now()));
      await AsyncStorage.removeItem('ops:recovery_ping');
      return { step: 'storage', ok: true, message: 'AsyncStorage writable' };
    } catch (error: any) {
      return { step: 'storage', ok: false, message: error?.message || 'storage failed' };
    }
  }

  private async stepDatabaseInit(): Promise<RecoveryStepResult> {
    if (Platform.OS === 'web' || isExpoGo) {
      return { step: 'database', ok: true, message: 'Skipped in preview runtime' };
    }
    try {
      // Soft probe only — does not mutate WatermelonDB schema or sync internals.
      const { database } = require('../../../database');
      if (!database) {
        return { step: 'database', ok: false, message: 'Database module missing' };
      }
      return { step: 'database', ok: true, message: 'Database module loaded' };
    } catch (error: any) {
      return {
        step: 'database',
        ok: false,
        message: error?.message || 'Database init probe failed',
      };
    }
  }

  private async stepSyncSoftRecover(): Promise<RecoveryStepResult> {
    if (Platform.OS === 'web' || isExpoGo) {
      return { step: 'sync', ok: true, message: 'Skipped in preview runtime' };
    }
    try {
      const { syncEngine } = require('../../syncEngine');
      if (typeof syncEngine?.initialize === 'function') {
        await syncEngine.initialize().catch((err: unknown) => {
          this.logger.warn('Sync soft recovery warning', {
            message: err instanceof Error ? err.message : String(err),
          });
        });
      }
      return { step: 'sync', ok: true, message: 'Sync initialize probed' };
    } catch (error: any) {
      return { step: 'sync', ok: false, message: error?.message || 'Sync recovery failed' };
    }
  }

  private async stepPermissionsNote(crash: CrashRecord): Promise<RecoveryStepResult> {
    if (crash.category !== 'permission') {
      return { step: 'permissions', ok: true, message: 'No permission recovery required' };
    }
    // Permissions are owned by Device Framework — we only note recovery guidance.
    return {
      step: 'permissions',
      ok: true,
      message: 'Re-request via DeviceService.ensurePermission on next user action',
    };
  }
}
