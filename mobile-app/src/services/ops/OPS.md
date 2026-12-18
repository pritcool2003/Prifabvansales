# Enterprise Operations Framework

Vendor-independent operations layer for logging, monitoring, analytics, feature flags, remote configuration, health checks, and crash recovery.

## Architecture

```
App / ErrorBoundary / API client
        ↓
    OpsService  (only public API)
        ↓
 Logging | Monitoring | Analytics | FeatureFlags
 RemoteConfig | Health | CrashRecovery
        ↓
 Adapters (Console / Sentry / Firebase optional / AsyncStorage)
```

Do **not** import `@sentry/react-native`, Firebase Analytics, PostHog, Mixpanel, or App Insights from screens.

## Bootstrap

```ts
import { opsService } from './services/ops';

await opsService.bootstrap();
```

`App.tsx` already bootstraps on launch. `services/observability.ts` remains a compatibility shim.

## Sentry (production)

1. Set `EXPO_PUBLIC_SENTRY_DSN` for mobile builds.
2. Set `NEXT_PUBLIC_SENTRY_DSN` for Next.js backoffice.
3. For source maps on EAS: set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`.
4. Release name is auto-built as `vansales-executive@{version}+{platform}`.

Features wired: release tracking, user context, breadcrumbs (via logger sink), exception reporting, PII scrubbing in `beforeSend`.

## Feature flags & remote config

- Defaults + env + AsyncStorage overrides
- Optional remote: `GET /api/mobile/runtime-config`
- Flags: `opsService.isFeatureEnabled('bluetooth_print')`

## Health checks

```ts
const report = await opsService.health.runAll();
// backend, database (/ready), offline_queue, sync_engine, authentication
```

## Crash recovery

Records failures to AsyncStorage and on next cold start probes storage / database module / sync initialize (soft) without mutating sync or WatermelonDB schema.
