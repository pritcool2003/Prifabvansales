/**
 * Transport policy (M4.1): a production (non-__DEV__) build must talk to an https:// API. A plain-http URL is refused
 * unless the build was made with EXPO_PUBLIC_ALLOW_INSECURE_API=true (emulator / local-API test builds only), in which
 * case a loud warning is logged on every start. Together with Android's cleartext opt-out (manifestPlaceholders in
 * app/build.gradle) this makes an accidentally http-configured release fail visibly instead of leaking credentials.
 */
// The localhost fallback exists only for development; a production build with no EXPO_PUBLIC_API_URL gets an empty URL
// and fails visibly in assertSecureApiUrl instead of silently pointing at a developer machine.
export const API_BASE_URL_VALUE = process.env.EXPO_PUBLIC_API_URL || (__DEV__ ? 'http://localhost:3001' : '');

export function isSecureApiUrl(url: string): boolean {
  return /^https:\/\//i.test(url);
}

export function assertSecureApiUrl(url: string = API_BASE_URL_VALUE): void {
  if (__DEV__) return;
  if (!url) throw new Error('This build has no API URL. Rebuild with EXPO_PUBLIC_API_URL=https://... (see docs/product-audit/ANDROID_RELEASE.md).');
  if (isSecureApiUrl(url)) return;
  if (process.env.EXPO_PUBLIC_ALLOW_INSECURE_API === 'true') {
    console.warn(`[SECURITY] INSECURE API URL ${url} allowed by EXPO_PUBLIC_ALLOW_INSECURE_API. Never ship this build.`);
    return;
  }
  throw new Error('This build requires an HTTPS API URL. Rebuild with EXPO_PUBLIC_API_URL=https://... (see docs/product-audit/ANDROID_RELEASE.md).');
}
