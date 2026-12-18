# Build Numbering & Artifact Naming

## Identifiers

| Platform | Identifier | Current value |
|----------|------------|---------------|
| Android applicationId | `com.vansales.executive` | `app.json` |
| iOS bundleId | `com.vansales.executive` | `app.json` |
| Expo slug | `vansales-executive` | `app.json` |
| Marketing version | `1.0.1` | `expo.version` |
| EAS project | `119e767f-03d1-4d38-9e6e-1ab4e9e43ac2` | `extra.eas.projectId` |

## Build numbering

| Store field | Rule |
|-------------|------|
| Android `versionCode` | Strictly increasing integer per Play upload (start at 1 for first store upload; bump every AAB/APK that ships) |
| iOS `buildNumber` | Strictly increasing string/integer per TestFlight/App Store upload |
| Expo `version` | SemVer marketing version shared with release notes |

Align Sentry release: `vansales-executive@{version}+android` / `+ios`.

## EAS profiles (from `mobile-app/eas.json`)

| Profile | Artifact | Distribution |
|---------|----------|--------------|
| `preview` | **APK** | Internal / UAT / Pilot |
| `production` | **AAB** (app-bundle) | Play Store |

## APK naming convention

```text
vansales-executive-{version}-{channel}-vc{versionCode}-{yyyyMMdd}.apk

examples:
vansales-executive-1.0.1-uat-vc12-20260803.apk
vansales-executive-1.0.1-pilot-vc15-20260810.apk
```

Rename after EAS download if EAS default name differs; keep original EAS build ID in release notes.

## AAB naming convention

```text
vansales-executive-{version}-production-vc{versionCode}-{yyyyMMdd}.aab

example:
vansales-executive-1.0.1-production-vc20-20260820.aab
```

## Web / API artifacts

| Artifact | Suggested name |
|----------|----------------|
| API container image | `vansales-api:{gitDescribe}` |
| Web container image | `vansales-web:{gitDescribe}` |

Prefer immutable digest pins in production compose/orchestrator.
