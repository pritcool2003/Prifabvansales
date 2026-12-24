# Phase 5 — Enterprise Operations Layer

**Status:** Complete — awaiting approval before Phase 6  
**Scope:** Vendor-independent operations / observability / controlled rollout scaffolding  
**Frozen modules (untouched):** Authentication, Database/WatermelonDB schema, Financial Engine, Printing Framework, Device Framework, Offline Sync engine internals

---

## Objective

Prepare production operation: monitoring, diagnostics, feature flags, remote config, health, and crash recovery — without new business features.

## Architecture delivered

```
App / ErrorBoundary / API / Auth (via observability shim)
        ↓
    OpsService
        ↓
 Logging | Monitoring | Analytics | FeatureFlags
 RemoteConfig | HealthChecks | CrashRecovery
        ↓
 Console / Sentry / optional Firebase / AsyncStorage / HTTP
```

### Package layout

| Component | Path |
|-----------|------|
| Facade | `mobile-app/src/services/ops/OpsService.ts` |
| Contracts | `*Service.ts`, `CrashRecoveryCoordinator.ts` |
| Adapters | `mobile-app/src/services/ops/adapters/*` |
| Docs | `mobile-app/src/services/ops/OPS.md` |
| Compat shim | `mobile-app/src/services/observability.ts` |
| Smoke test | `mobile-app/scripts/ops-framework-smoke.js` |

## Capability coverage

| Service | Capabilities |
|---------|--------------|
| **Logging** | DEBUG / INFO / WARN / ERROR, level from remote config, Sentry breadcrumb sink |
| **Monitoring** | Sentry init, release tags, user context, breadcrumbs, exceptions, message capture, PII scrub |
| **Analytics** | Vendor-neutral track/screen APIs; console + optional Firebase; no screen SDK imports |
| **Feature flags** | Runtime enable/disable, local overrides, remote merge |
| **Remote config** | API base URL, log level, printer type, flags, env values; `GET /api/mobile/runtime-config` |
| **Health** | Backend `/health`, DB `/ready`, offline queue, sync engine presence, auth token |
| **Crash recovery** | Persist crash records; startup recovery for storage / DB probe / sync soft init / permission guidance |

## Sentry production integration

### Mobile
- Dependency: `@sentry/react-native`
- Expo plugin: `@sentry/react-native/expo` in `app.json`
- DSN: `EXPO_PUBLIC_SENTRY_DSN`
- Release: `vansales-executive@{version}+{platform}`
- Wired from `opsService.bootstrap()` → `SentryMonitoringAdapter`
- Source maps: set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` on EAS

### Backoffice (Next.js)
- `sentry.server.config.ts` (existing, scrubbing retained)
- Added `sentry.client.config.ts`, `sentry.edge.config.ts`
- `instrumentation.ts` loads edge + node configs
- `next.config.js` enables source-map upload when Sentry env vars present

## App wiring

- `App.tsx` → `opsService.bootstrap()`, screen tracking, sync registration errors → crash records
- `AppErrorBoundary` → log + capture + crash record + mark recovered on retry
- `observability.ts` → thin re-export (AuthContext / api.ts unchanged)

## Server ops endpoint

`GET /api/mobile/runtime-config` (public) returns feature flags, log level, printer type, analytics/sentry toggles.

## Validation

1. `npm run typecheck:mobile`
2. `node mobile-app/scripts/ops-framework-smoke.js`

## Out of scope (Phase 6)

- Self-review GO/NO-GO matrix

## STOP

Phase 5 ends here. Do not start Phase 6 until approved.
