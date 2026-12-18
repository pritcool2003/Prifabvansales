# Android production release (M4.1)

Nothing secret is stored in this repository. The release build fails closed: without a production keystore it refuses to build (unless `-PallowDebugSigning=true`, local smoke tests only).

## 1. Create the production keystore (once, outside the project)
```
keytool -genkeypair -v -keystore vansales-release.jks -alias vansales -keyalg RSA -keysize 2048 -validity 10000
```
- Store the `.jks` and its passwords in the company password vault / CI secret store, with an offline backup. Losing the key means no more updates under the same Play listing unless Play App Signing is enabled (recommended: let Google hold the app-signing key and use this key only as the upload key).
- Never commit `*.jks`, `*.keystore` (except the public debug key) or `keystore.properties`; `android/.gitignore` already lists them.

## 2. Provide the signing configuration at build time
Either environment variables:
```
ANDROID_KEYSTORE_FILE=/secure/path/vansales-release.jks
ANDROID_KEYSTORE_PASSWORD=...
ANDROID_KEY_ALIAS=vansales
ANDROID_KEY_PASSWORD=...
```
or a properties file kept **outside** the project, referenced by `ANDROID_KEYSTORE_PROPERTIES=/secure/path/keystore.properties` with the keys `storeFile`, `storePassword`, `keyAlias`, `keyPassword`.

## 3. HTTPS API
- The API URL is compiled in: `EXPO_PUBLIC_API_URL=https://api.<your-domain>`.
- A non-debug build refuses to talk to an `http://` URL (`src/services/apiSecurity.ts`), and the Android manifest sets `usesCleartextTraffic="false"` (placeholder `usesCleartextTraffic` in `app/build.gradle`, default false). `android:allowBackup` is `false`.
- Emulator-only escape hatch for local testing against `http://10.0.2.2:3001`: build with `EXPO_PUBLIC_ALLOW_INSECURE_API=true` and a cleartext manifest. **Known limitation found in M4.1:** passing `-PallowCleartext=true` did not change the built manifest in my two attempts (cause not investigated); the emulator tests used a temporary `src/release/AndroidManifest.xml` overlay that was deleted afterwards. A build made with the insecure flag logs a `[SECURITY]` warning on start and must never be distributed.
- The server needs a real TLS certificate (reverse proxy such as nginx / a load balancer), HSTS and a restricted CORS origin list. Not part of this repository.

## 4. Build commands
ARM64 only (what current phones need; about 35 MB):
```
cd mobile-app/android
set SENTRY_DISABLE_AUTO_UPLOAD=true      # unless SENTRY_AUTH_TOKEN is configured for source-map upload
set EXPO_PUBLIC_API_URL=https://api.<your-domain>
gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
gradlew bundleRelease   -PreactNativeArchitectures=arm64-v8a   # Play Store bundle
```
`-PreactNativeArchitectures=...` also filters the packaged `.so` files (without it the APK carries every ABI, about 90 MB). The gradle build task caches the JS bundle: after changing `EXPO_PUBLIC_*` values delete `android/app/build/generated/assets/createBundleReleaseJsAndAssets` before building, otherwise the old URL stays in the bundle (this happened in M4.1).

## 5. Verify the artifact
```
apksigner verify --print-certs app-release.apk        # must show the production certificate, not the Android Debug one
aapt dump xmltree app-release.apk AndroidManifest.xml  # usesCleartextTraffic=0x0, allowBackup=0x0, no debuggable
```

## 6. Release test checklist (physical device is mandatory)
Install on at least one ARM64 phone per Android version in use (10, 12, 14): first start without Metro, login, initial sync status banner, customers / products / price lists / promotions / route / van stock present, offline order + collection + return + unload + stock count, restart with queued items, reconnect and sync, conflict handling, GPS stamp, camera, Bluetooth printing (once implemented), background to foreground, low battery / airplane-mode toggles, upgrade install over the previous version with data kept.

## 7. What was and was not tested in M4.1
- Signed release APKs (external test key, not a production key) built for ARM64-only and x86_64; certificate verified with `apksigner`.
- x86_64 release on the Android emulator: install, login, automatic initial sync, offline restart, cached receivables. Details in `M4_1_FINAL_REPORT.md`.
- The ARM64-only APK installs on the x86_64 emulator but crashes at start (`SoLoader: couldn't find DSO libreactnative.so`, it looks in `lib/x86_64` because the emulator's primary ABI is x86_64 and the APK contains only arm64). This is an emulator ABI-translation limit, **not evidence about a real ARM64 phone**. No physical device was available, so the ARM64 build has not been run anywhere.
