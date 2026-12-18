# Enterprise Van Sales — Final Production Readiness Checklist

Single-page gate before declaring **Production ready**. Source: RC1 + this UAT pack + Production Readiness Package.

**Release:** _____________ **Date:** _____________

---

## 1. Certification & UAT

| Item | Done |
|------|------|
| RC1 report exists; recommendation honored | ☐ |
| Enterprise Van Sales UAT executed ([EXECUTION_CHECKLIST.md](./EXECUTION_CHECKLIST.md)) | ☐ |
| UAT sign-off Accepted ([SIGN_OFF_TEMPLATE.md](./SIGN_OFF_TEMPLATE.md)) | ☐ |
| Pilot exit criteria met (`docs/Pilot/PILOT_ROLLOUT_PLAN.md`) | ☐ |
| Open Critical defects = 0 | ☐ |

## 2. Platform components

| Component | Ready |
|-----------|-------|
| PostgreSQL migrated + backed up | ☐ |
| API `/health` + `/ready` monitored | ☐ |
| Next.js back-office on HTTPS | ☐ |
| Mobile `com.vansales.executive` store/enterprise build | ☐ |
| `EXPO_PUBLIC_API_URL` HTTPS verified | ☐ |
| `GET /api/mobile/runtime-config` OK | ☐ |

## 3. Core Van Sales capabilities proven

| Capability | Proven in UAT/Pilot |
|------------|---------------------|
| Auth + roles (5 roles) | ☐ |
| Beat plan / route / visit | ☐ |
| Order + customer pricing + promotion + UAE VAT | ☐ |
| Offline sync idempotency | ☐ |
| Invoice PDF / Share / PrintPreview | ☐ |
| Printing framework path (or PDF waiver) | ☐ |
| Device framework (camera/gallery/GPS/barcode) | ☐ |
| Collections + Returns | ☐ |
| Credit notes (BO) | ☐ |
| Settlements (Day End + BO approve) | ☐ |
| Van stock / load / warehouse adjust | ☐ |
| Reports (`/api/reports/*`) | ☐ |
| Sync Issues handling | ☐ |

## 4. Frameworks intact

| Framework | Screens do not bypass |
|-----------|------------------------|
| DeviceService | ☐ |
| printerService / document output | ☐ |
| OpsService / Sentry adapter configured | ☐ |
| Financial engines not recalculated in print | ☐ |

## 5. Security & ops

| Item | Done |
|------|------|
| `test:security` green on release commit | ☐ |
| JWT_SECRET / CORS_ORIGINS production-grade | ☐ |
| Private uploads not public | ☐ |
| Sentry scrubbing validated | ☐ |
| Backup + restore proven | ☐ |
| Escalation matrix published | ☐ |
| DocumentSeries cutover plan rehearsed | ☐ |

## 6. Explicit exclusions acknowledged

| Exclusion | Acknowledged |
|-----------|--------------|
| No consumer e-commerce / wishlist / loyalty / wallet | ☐ |
| No biometrics / mPOS / voice AI as go-live features | ☐ |
| Soft-delete mobile cache lag accepted | ☐ |
| Offline login not supported | ☐ |

## 7. Go / No-Go

| Decision | ☐ GO FOR PRODUCTION · ☐ NO-GO · ☐ DEFER |
|----------|------------------------------------------|

**Conditions / defer reasons:**

---

| Role | Name | Signature | Date |
|------|------|-----------|------|
| Product Owner | | | |
| Engineering Lead | | | |
| QA / UAT Lead | | | |
| Operations | | | |
| Security | | | |
