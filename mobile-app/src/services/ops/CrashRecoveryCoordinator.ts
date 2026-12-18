import { CrashRecord, RecoveryReport } from './types';

export interface CrashRecoveryCoordinator {
  recordFailure(input: Omit<CrashRecord, 'id' | 'recovered' | 'occurredAt'> & { recovered?: boolean }): Promise<CrashRecord>;
  getLastCrash(): Promise<CrashRecord | null>;
  runStartupRecovery(): Promise<RecoveryReport>;
  markRecovered(crashId?: string): Promise<void>;
}
