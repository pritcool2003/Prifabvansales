import AsyncStorage from '@react-native-async-storage/async-storage';
import { FeatureFlagService } from '../FeatureFlagService';
import { RemoteConfigurationService } from '../RemoteConfigurationService';

const OVERRIDE_KEY = 'ops:feature_flag_overrides:v1';

export class DefaultFeatureFlagService implements FeatureFlagService {
  private overrides: Record<string, boolean> = {};
  private loaded = false;

  constructor(private remoteConfig: RemoteConfigurationService) {}

  async ensureLoaded() {
    if (this.loaded) return;
    try {
      const raw = await AsyncStorage.getItem(OVERRIDE_KEY);
      this.overrides = raw ? JSON.parse(raw) : {};
    } catch {
      this.overrides = {};
    }
    this.loaded = true;
  }

  isEnabled(flag: string, defaultValue = false): boolean {
    if (Object.prototype.hasOwnProperty.call(this.overrides, flag)) {
      return Boolean(this.overrides[flag]);
    }
    const remote = this.remoteConfig.get().featureFlags;
    if (Object.prototype.hasOwnProperty.call(remote, flag)) {
      return Boolean(remote[flag]);
    }
    return defaultValue;
  }

  getAll(): Record<string, boolean> {
    return {
      ...this.remoteConfig.get().featureFlags,
      ...this.overrides,
    };
  }

  async setLocalOverride(flag: string, enabled: boolean) {
    await this.ensureLoaded();
    this.overrides[flag] = enabled;
    await AsyncStorage.setItem(OVERRIDE_KEY, JSON.stringify(this.overrides));
  }

  async clearLocalOverride(flag: string) {
    await this.ensureLoaded();
    delete this.overrides[flag];
    await AsyncStorage.setItem(OVERRIDE_KEY, JSON.stringify(this.overrides));
  }

  async refresh() {
    await this.ensureLoaded();
    await this.remoteConfig.refresh();
  }
}
