# Build Preparation Checklists

Complete in order. Stop on any failure. Architecture frozen — no code changes except Critical/High defects.

---

## Environment variable checklist

### API / Server

| Variable | Required | Notes |
|----------|----------|-------|
| `DATABASE_URL` | Yes | Via PgBouncer in Docker/prod (`?pgbouncer=true` when applicable) |
| `JWT_SECRET` | Yes | ≥32 random chars |
| `CORS_ORIGINS` | Yes (prod) | HTTPS origins only; no wildcards in production |
| `NODE_ENV` | Yes | `production` for prod |
| `SEED_ADMIN` | No | Only if explicitly seeding |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Conditional | Never ship default prod passwords |
| `MOBILE_LOG_LEVEL` | Optional | Feeds `/api/mobile/runtime-config` |
| `MOBILE_PRINTER_TYPE` | Optional | `auto` / bluetooth / etc. |
| `FF_*` feature flags | Optional | See runtime-config handler |
| `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` | Recommended | Error monitoring |
| `SENTRY_AUTH_TOKEN` / `SENTRY_ORG` / `SENTRY_PROJECT` | Optional | Source maps |
| `PUBLIC_API_URL` | Optional | Returned in runtime-config |

### Next.js back-office

| Variable | Required | Notes |
|----------|----------|-------|
| `NEXT_PUBLIC_API_URL` | Yes (prod) | Public HTTPS API **without** `/api` |
| `INTERNAL_API_URL` | Optional | Server-side rewrite target |
| `NEXT_PUBLIC_SENTRY_DSN` | Recommended | |
| `NEXT_PUBLIC_SENTRY_RELEASE` | Optional | |

### Mobile (`EXPO_PUBLIC_*`)

| Variable | Required for release | Notes |
|----------|----------------------|-------|
| `EXPO_PUBLIC_API_URL` | **Yes** | Must be **HTTPS** (`release:preflight`) |
| `EXPO_PUBLIC_SENTRY_DSN` | Recommended | |
| `EXPO_PUBLIC_APP_ENV` | Set in EAS profiles | `preview` / `production` |
| `EXPO_PUBLIC_LOG_LEVEL` | Set in EAS profiles | |
| `EXPO_PUBLIC_EXPO_PROJECT_ID` | If push | Or use `extra.eas.projectId` |
| `EXPO_PUBLIC_PRINTER_TYPE` | Optional | Remote/config default `auto` |
| `EXPO_PUBLIC_ANALYTICS_ENABLED` | Optional | Default on unless `false` |

---

## Secrets checklist

- [ ] Secrets stored in CI/CD secret store / EAS secrets — not in git  
- [ ] No production JWT/API keys in `.env` committed to repo  
- [ ] Rotate UAT passwords after UAT (`CLIENT_UAT_GUIDE.md`)  
- [ ] SecureStore used for native tokens (AsyncStorage only in Expo Go preview)  
- [ ] Sentry auth token limited to CI map upload scope  

---

## Signing checklist

### Android

- [ ] Upload keystore / Play App Signing configured in EAS  
- [ ] `applicationId` = `com.vansales.executive`  
- [ ] `versionCode` incremented  
- [ ] Preview APK signed for internal testers  
- [ ] Production AAB signed for Play  

### iOS

- [ ] Apple Developer distribution cert + provisioning profile via EAS  
- [ ] Bundle ID `com.vansales.executive`  
- [ ] `buildNumber` incremented  
- [ ] Privacy usage strings present (camera, location) in `app.json`  

---

## EAS build checklist

- [ ] `cd mobile-app`  
- [ ] Set `EXPO_PUBLIC_API_URL=https://…`  
- [ ] `npm run release:preflight` passes  
- [ ] `npm run typecheck` passes  
- [ ] `eas build --platform android --profile preview` (APK) for UAT/Pilot  
- [ ] `eas build --platform android --profile production` (AAB) for store  
- [ ] `eas build --platform ios --profile production` when iOS in scope  
- [ ] Record EAS build ID in release notes  
- [ ] Rename artifact per [BUILD_AND_ARTIFACT_NAMING.md](./BUILD_AND_ARTIFACT_NAMING.md)  

---

## Android Preview build checklist

- [ ] Profile `preview` → APK  
- [ ] API URL HTTPS (not localhost)  
- [ ] Install on ≥1 physical device  
- [ ] Complete `mobile-app/MOBILE_RELEASE_CHECKLIST.md`  
- [ ] Login, sync, offline order, camera, location, logout  

---

## Android Production build checklist

- [ ] Profile `production` → AAB  
- [ ] Play Console store listing, privacy, data safety  
- [ ] Staged rollout % defined  
- [ ] Production API URL baked in  
- [ ] Sentry DSN present  
- [ ] Proguard/minify enabled via expo-build-properties (already in app.json)  

---

## iOS build checklist

- [ ] Same API/Sentry env as Android channel  
- [ ] TestFlight internal group for UAT  
- [ ] Camera/location permission strings verified on device  
- [ ] Background modes: fetch, location (as declared) — validate OS behavior realistically (not guaranteed 30s sync)  

---

## Play Store / App Store checklist

### Google Play

- [ ] AAB uploaded  
- [ ] Content rating, target audience  
- [ ] Data safety form (location, camera, photos, approx. identifiers)  
- [ ] Store screenshots / description accurate to **implemented** features  
- [ ] Do not claim biometrics, mPOS, or AI assistant  

### Apple App Store

- [ ] Privacy Nutrition Labels  
- [ ] Export compliance  
- [ ] Review notes for login test account  
- [ ] Same feature honesty as Play  

---

## Related commands

```bash
npm run typecheck
npm run typecheck:mobile
npm run test:security
npm run test:smoke
npm run uat:preflight          # with UAT_API_URL=https://…
npm --prefix mobile-app run release:preflight
npm run release:local
```
