# Mobile Release Checklist

1. Set `EXPO_PUBLIC_API_URL` to the deployed HTTPS API URL.
2. Run `npm run release:preflight` and `npm run typecheck` inside `mobile-app/`.
3. Build the UAT APK with `eas build --platform android --profile preview`.
4. Install the APK on at least one Android device and test login, offline order capture, reconnection/sync, location permission, camera, notification registration, and logout.
5. Confirm the app uses the intended Android package `com.vansales.executive` and the deployed API—not localhost.
6. For store release, use the `production` EAS profile, complete privacy/store declarations, and run the same physical-device checks.

Native mobile stores tokens through the shared storage wrapper, which uses Expo SecureStore on native devices. Browser sessions remain cookie-only.