export interface FeatureFlagService {
  isEnabled(flag: string, defaultValue?: boolean): boolean;
  getAll(): Record<string, boolean>;
  setLocalOverride(flag: string, enabled: boolean): Promise<void>;
  clearLocalOverride(flag: string): Promise<void>;
  refresh(): Promise<void>;
}
