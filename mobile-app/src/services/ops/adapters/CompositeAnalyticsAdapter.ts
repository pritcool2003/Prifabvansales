import { isExpoGo } from '../../../utils/runtime';
import { AnalyticsService } from '../AnalyticsService';
import { AnalyticsProps, OpsUserContext } from '../types';
import { requireOptional } from '../../../utils/optionalModules';

function dynamicRequire(name: string): any {
  return requireOptional(name);
}

/**
 * Vendor-neutral analytics. Default console sink + optional Firebase if installed.
 * Screens must never import Firebase/PostHog/Mixpanel directly.
 */
export class CompositeAnalyticsAdapter implements AnalyticsService {
  private enabled = true;
  private firebase: {
    logEvent: (name: string, params?: Record<string, any>) => Promise<void>;
    setUserId?: (id: string | null) => Promise<void>;
  } | null = null;

  init() {
    if (isExpoGo) {
      this.firebase = null;
      return;
    }
    try {
      const mod = dynamicRequire('@react-native-firebase/analytics');
      this.firebase = mod.default ? mod.default() : null;
    } catch {
      this.firebase = null;
    }
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }

  isEnabled() {
    return this.enabled;
  }

  setUser(user: OpsUserContext | null) {
    if (!this.enabled) return;
    this.firebase?.setUserId?.(user?.id || null).catch(() => undefined);
  }

  track(event: string, props?: AnalyticsProps) {
    if (!this.enabled) return;
    const safeName = event.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 40);
    const payload = props || {};
    console.log(`[analytics] ${safeName}`, payload);
    this.firebase?.logEvent(safeName, payload as Record<string, any>).catch(() => undefined);
  }

  trackScreen(screenName: string) {
    this.track('screen_view', { screen_name: screenName });
  }
}
