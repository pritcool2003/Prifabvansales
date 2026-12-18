# RC1 Certification Report — Van Sales Platform

**Date:** 2026-08-03  
**Role:** Principal QA Architect / Release Manager  
**Scope:** Production readiness validation only (no feature development)  
**Artifact class:** Release Candidate 1 (RC1)

---

# Executive Summary

Static and automated validation confirms the post–Phase 1–5 codebase is structurally ready for controlled human UAT. Navigation is closed, financial/print/device/ops abstractions are enforced in screens, TypeScript is clean, security regression is green, and field/settlement/backoffice/integration smoke contracts pass.

This certification run did **not** include physical-device UAT, Bluetooth printer hardware trials, or measured cold-start/memory benchmarks. Production secrets (`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SENTRY_DSN`, `JWT_SECRET`) were not present in the local cert environment; mobile release preflight correctly **blocked** a release build without HTTPS API URL.

One **High** navigation stability defect was fixed during certification: `AuthenticatedMain` now returns a single `View` root instead of a React Fragment (React Navigation screen root requirement).

**RC1 Recommendation: GO FOR UAT**

---

# Production Readiness Score

| Area | Score (0–100) | Weight | Weighted |
|------|---------------|--------|----------|
| 1. Navigation | 95 | 10% | 9.5 |
| 2. Business workflows (static/contract) | 86 | 15% | 12.9 |
| 3. Offline workflows | 78 | 10% | 7.8 |
| 4. Framework validation | 94 | 12% | 11.3 |
| 5. Runtime validation | 62 | 10% | 6.2 |
| 6. Security | 90 | 12% | 10.8 |
| 7. Performance | 35 | 8% | 2.8 |
| 8. Code health | 93 | 8% | 7.4 |
| 9. Release readiness | 74 | 8% | 5.9 |
| 10. Documentation | 88 | 7% | 6.2 |
| **Total** | | **100%** | **80.8 / 100** |

**Interpretation:** ≥80 supports RC1 for UAT. ≥90 with device UAT + signed builds would be required for production recommendation.

---

# Critical Issues

**None open** after certification pass.

| ID | Finding | Disposition |
|----|---------|-------------|
| — | No P0 defects blocking compile, auth contracts, or smoke gates | N/A |

---

# High Issues

| ID | Finding | Evidence | Disposition |
|----|---------|----------|-------------|
| H1 | `AuthenticatedMain` used a React Fragment as the Stack screen root (layout/focus risk under React Navigation) | `AppNavigator.tsx` pre-fix | **Fixed** — wrapped in `<View style={{ flex: 1 }}>` |
| H2 | Mobile release cannot be certified in this environment without HTTPS `EXPO_PUBLIC_API_URL` | `npm --prefix mobile-app run release:preflight` exit 1 | **Accepted gate** — must pass before APK/IPA share |
| H3 | No physical-device / printer / GPS / camera UAT evidence in this run | Certification scope = static + automated | **Open** — required before Pilot |

---

# Medium Issues

| ID | Finding | Evidence |
|----|---------|----------|
| M1 | Offline login is not supported (online auth required); Expo Go cannot run WatermelonDB offline modules | `AuthContext` API login; `OfflineUnavailableScreen` in navigator |
| M2 | Soft-deleted customers/products may linger in local cache until full re-sync | `GO_LIVE_CHECKLIST.md` accepted limitation |
| M3 | Sentry is integrated but inactive until `EXPO_PUBLIC_SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` are set | Ops adapters + Next Sentry configs |
| M4 | Default API fallback `http://localhost:3001` remains in source for local/dev | Gated by release-preflight HTTPS requirement |
| M5 | Backend/webapp Docker healthchecks still recommended, not mandatory | `GO_LIVE_CHECKLIST.md` follow-up |
| M6 | Prisma `initializeData` noise when `localhost:6432` down during smoke side-effects | Smoke scripts still exited 0; env-dependent |

---

# Low Issues

| ID | Finding |
|----|---------|
| L1 | Residual `console.*` in some screens/navigators (ops logger not universally adopted) |
| L2 | No dedicated top-level `ARCHITECTURE.md` (architecture covered across framework docs + README) |
| L3 | Performance budgets not codified in CI |
| L4 | iOS store submission path documented but not executed in this run |

---

# Validation Results

## 1. Navigation — PASS (with H1 fix)

**Stack routes registered:** Main, CustomerDetail, CreateOrder, OrderDetail, Profile, VanStock, Deliveries, Collections, NewCollection, LoadPlanning, Returns, NewReturn, Expenses, Promotions, Merchandising, VehicleManagement, Warehouse, InvoiceDetails, Performance, DayStart, DayEnd, SyncStatus, PrintPreview.

**Reachability evidence:**
- Tabs: Dashboard, Beat Plan (Route), Customers, Orders, More
- More menu covers van/ops modules + Sync Center + Profile
- Dashboard quick actions: CreateOrder, Beat Plan, Collections, VanStock, Returns, More
- Order → PrintPreview / InvoiceDetails; Collections → NewCollection; Returns → NewReturn
- BO sidebar includes Settlements, Sync Issues, Returns, PDC, Load Requests (`app/dashboard/layout.tsx`)

**No orphan stack screens** relative to More/Dashboard/order flows. Archived Beat/Inventory remain under `_archived` (excluded from tsconfig).

## 2. Business Workflows — PASS (contract / static)

| Step | Evidence |
|------|----------|
| Login | `LoginScreen` + `AuthContext` + security tests for mobile auth marking |
| Bootstrap Sync | `syncEngine.initialize` on auth; header sync + SyncStatus |
| Customer Visit | Route/BeatPlan + CustomerDetail |
| Order | `CreateOrderScreen` → OrderRepository / offline queue |
| Customer Pricing | `CustomerPricingRepository` in CreateOrder |
| Promotion | `PromotionEngine.calculateDiscounts` |
| VAT | `calculateInvoice` / `getVatRate` |
| Invoice | OrderDetail → InvoiceDetails |
| PDF / Share | `documentOutputService` via PrintPreview |
| Thermal Print | `printerService` (printing framework) in PrintPreview |
| Collection | Collections + NewCollection |
| Returns | Returns + NewReturn |
| Settlement | DayEnd → `settlementsAPI.submit` (+ offline queue path) |
| Sync | fieldDataSource / syncEngine |
| Dashboard | DashboardScreen |

Automated: `test:phase1-field`, `test:phase5` (settlement), `test:phase6`, `test:phase7` — **all passed** (exit 0).

## 3. Offline Workflows — CONDITIONAL PASS

| Capability | Status |
|------------|--------|
| Offline login | **Not supported** (by design) |
| Offline orders / collections / returns / settlement queue | Implemented via sync queue (native builds) |
| Offline invoice preview / PDF | Document snapshots + PrintPreview offline path |
| Offline queue / recovery | Sync Center + ops crash recovery + sync initialize probe |
| Expo Go | Offline modules intentionally unavailable |

**Requires custom/dev-client or EAS build for UAT of offline paths.**

## 4. Framework Validation — PASS

| Framework | Bypass check |
|-----------|--------------|
| Device | Screens do not import Expo Camera/ImagePicker/Location/Notifications; use `deviceService` |
| Printing | PrintPreview uses `printerService` / document layer only |
| Operations | App/ErrorBoundary use `opsService`; observability shim for Auth/API |
| Financial | CreateOrder uses VAT + Promotion + pricing repos (frozen engines untouched this phase) |

Smoke: `device-framework-smoke.js` PASS; `ops-framework-smoke.js` PASS.

## 5. Runtime Validation — PARTIAL (no device)

| Area | Static | Device UAT |
|------|--------|------------|
| Startup / ops bootstrap | Wired in `App.tsx` | Pending |
| Permissions via DeviceService | Wired | Pending |
| Camera / Gallery / GPS / Barcode / Notifications | Adapter + screen wiring | Pending |
| Printing framework | Wired | Pending hardware |
| Crash recovery / health checks | Implemented | Pending live exercise |

## 6. Security Validation — PASS (automated)

Evidence: `npm run test:security` — **12/12 passed**  
Covers least privilege, ownership filters, cookie/JWT web policy, private uploads, deployment readiness references, UAT HTTPS preflight package, mobile auth marking, release gate, go-live checklist.

Token storage: native SecureStore via `storage` wrapper; Expo Go falls back to AsyncStorage (accepted for preview only).

## 7. Performance Validation — NOT MEASURED

No cold/warm start, DB init latency, sync startup, or memory figures captured in this run. Large list virtualization exists in FlatList-based screens but is **not** load-tested here.

**Score penalty applied; must be measured in UAT on mid-tier Android.**

## 8. Code Health — PASS

| Check | Result |
|-------|--------|
| Mobile TypeScript | `tsc --noEmit` exit **0** |
| Root TypeScript | exit **0** |
| Security tests | 12/12 |
| Field/settlement/BO/integration smoke | exit **0** |
| Screen Expo device SDK imports | **None** |
| Production-path TODOs as placeholders | No “coming soon” screens found |
| Mock promo data | Confined to `__tests__` |

## 9. Release Readiness — CONDITIONAL

| Item | Status |
|------|--------|
| Android package `com.vansales.executive` | Present (`app.json`) |
| iOS bundle `com.vansales.executive` | Present |
| EAS preview + production profiles | Present (`eas.json`) |
| Sentry mobile + Next configs | Present; DSN env required |
| Feature flags / remote config | Ops framework + `/api/mobile/runtime-config` |
| `release:preflight` | Fails without HTTPS `EXPO_PUBLIC_API_URL` (**correct**) |
| CI verify + release-gate | Workflows include mobile typecheck |

## 10. Documentation — PASS

| Doc | Path |
|-----|------|
| Deployment | `DEPLOYMENT_READINESS.md` |
| Go-live / release checklist | `GO_LIVE_CHECKLIST.md` |
| Mobile release | `mobile-app/MOBILE_RELEASE_CHECKLIST.md` |
| UAT guide | `CLIENT_UAT_GUIDE.md` |
| Printing | `mobile-app/src/services/printing/PRINTING.md` |
| Device | `mobile-app/src/services/device/DEVICE.md` |
| Operations | `mobile-app/src/services/ops/OPS.md` |
| Phase reports | `docs/PHASE_4_*`, `docs/PHASE_5_*` |
| README | `README.md` |

---

# Performance Summary

| Metric | Result |
|--------|--------|
| Cold start | **Not measured** |
| Warm start | **Not measured** |
| Database initialization | **Not measured** (module load probe only in crash recovery) |
| Sync startup | **Not measured** |
| Memory / large lists | **Not measured** |

**UAT requirement:** capture p50/p95 on target devices before Pilot.

---

# Security Summary

- Automated privilege and auth regression: **PASS**
- Secrets must be supplied via environment (not hardcoded in cert env)
- Release preflight enforces HTTPS API for mobile release builds
- Sentry `beforeSend` scrubbing present on Next + mobile monitoring adapter
- Remaining risk: misconfigured CORS / weak JWT / missing DSN in a real deploy (process risk, not code defect)

---

# Remaining Risks

1. Hardware printer + Bluetooth transport on production devices  
2. Offline WatermelonDB behavior only on native builds  
3. Unmeasured performance under large catalogs  
4. Observability dark until Sentry DSNs configured  
5. Accepted soft-delete local cache lag  
6. Human UAT defect discovery rate unknown  

---

# UAT Checklist

- [ ] Deploy API + web to UAT; confirm `/health` and `/ready` = 200  
- [ ] Set `EXPO_PUBLIC_API_URL=https://…` and pass `mobile-app` `release:preflight`  
- [ ] Set Sentry DSNs (mobile + Next) and verify one test event  
- [ ] EAS preview APK on physical Android (and iOS TestFlight if in scope)  
- [ ] Execute `CLIENT_UAT_GUIDE.md` for Admin / Accountant / Salesman  
- [ ] Full field path: login → sync → visit → order (pricing/promo/VAT) → PDF/share → thermal print → collection → return → day-end settlement → sync → dashboard  
- [ ] Airplane-mode: offline order, collection, return, invoice preview/PDF, reconnect sync  
- [ ] Camera, gallery, barcode, GPS, notifications permission happy-paths  
- [ ] Crash recovery: force fail once; confirm recovery + Sentry/breadcrumb  
- [ ] Record defects with `X-Request-Id`, role, device, steps  

---

# Deployment Checklist

- [ ] `npm run release:local` / Release Gate green on target commit  
- [ ] DB backup + `prisma migrate deploy` + DocumentSeries cutover per `GO_LIVE_CHECKLIST.md`  
- [ ] Production env: `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGINS`, `NEXT_PUBLIC_API_URL`, `EXPO_PUBLIC_API_URL`, Sentry vars  
- [ ] Confirm private upload storage durable  
- [ ] Mobile production EAS profile; store listings / privacy  
- [ ] Sign-off table in `GO_LIVE_CHECKLIST.md` completed  

---

# RC1 Recommendation

## GO FOR UAT

**Evidence summary:**
- Typecheck (mobile + root): **0 errors**
- Security regression: **12/12**
- Smoke (field, settlement, backoffice, integration): **PASS**
- Device + Ops framework smokes: **PASS**
- Navigation closure + framework non-bypass (static): **PASS**
- One High nav root issue: **fixed during certification**
- Device/hardware/performance/production secrets: **not yet evidenced** → blocks Pilot/Production recommendation

**Not selected:**
- **GO FOR PILOT** — requires successful UAT checklist on physical devices  
- **GO FOR PRODUCTION** — requires Pilot sign-off + measured performance + live Sentry  
- **NO-GO** — no open Critical defects; automated gates green  

---

**STOP.** No further development after this certification. Await approval before post-RC work.
