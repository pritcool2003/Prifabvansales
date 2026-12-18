/**
 * Compatibility shim — prefer `opsService` from `services/ops`.
 * Keeps existing Auth / API / App imports stable (frozen auth surface unchanged).
 */

import { opsService } from './ops';

export function initObservability() {
  // Fire-and-forget; App.tsx also awaits bootstrap for recovery/health.
  void opsService.bootstrap();
}

export function setUserContext(user: { id?: string; email?: string; role?: string } | null) {
  opsService.setUserContext(user);
}

export function captureException(error: unknown, context?: Record<string, any>) {
  opsService.captureException(error, context);
}

export function trackEvent(
  name: string,
  props?: Record<string, string | number | boolean | null | undefined>
) {
  opsService.trackEvent(name, props);
}

export function trackScreenView(screenName: string) {
  opsService.trackScreenView(screenName);
}

export { opsService };
