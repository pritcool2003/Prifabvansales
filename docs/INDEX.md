# Production Readiness Package — Master Index

**Product:** Vansales (Back-office + Field Executive Mobile)  
**Baseline:** RC1 Certified — GO FOR UAT (`docs/archive/RC1_CERTIFICATION_REPORT.md`)  
**Architecture status:** FROZEN  
**Package purpose:** Move from RC1 → Customer UAT → Pilot → Production with support/ops handover  

This package does **not** change application code. It documents processes, checklists, and guides based on the implemented codebase.

---

## How to use this package

| Audience | Start here |
|----------|------------|
| Release / DevOps | [Release/](./Release/) → [Deployment/](./Deployment/) |
| QA / UAT Lead | [UAT/](./UAT/) → [Testing/](./Testing/) |
| Performance | [Performance/](./Performance/) |
| Security | [Security/](./Security/) |
| Operations / SRE | [Operations/](./Operations/) |
| Pilot owner | [Pilot/](./Pilot/) |
| Go-live owner | [Production/](./Production/) |
| End users / trainers | [UserGuides/](./UserGuides/) |

---

## Artifact catalog

### Release engineering (`docs/Release/`)

| Document | Purpose |
|----------|---------|
| [VERSIONING_AND_BRANCHING.md](./Release/VERSIONING_AND_BRANCHING.md) | SemVer, tags, release/hotfix/rollback branches |
| [CHANGELOG.md](./Release/CHANGELOG.md) | Version history starting at RC1 |
| [RELEASE_NOTES_TEMPLATE.md](./Release/RELEASE_NOTES_TEMPLATE.md) | Template for each release |
| [BUILD_AND_ARTIFACT_NAMING.md](./Release/BUILD_AND_ARTIFACT_NAMING.md) | Build numbers, APK/AAB naming |
| [BUILD_CHECKLISTS.md](./Release/BUILD_CHECKLISTS.md) | Android/iOS/EAS/env/secrets/signing/store checklists |

### UAT (`docs/UAT/`)

**Authoritative Enterprise Van Sales UAT pack:**

→ **[EnterpriseVanSales/README.md](./UAT/EnterpriseVanSales/README.md)**

| Document | Purpose |
|----------|---------|
| [Master UAT Plan](./UAT/EnterpriseVanSales/MASTER_UAT_PLAN.md) | Van Sales scope, real modules, out-of-scope |
| [Detailed Test Cases](./UAT/EnterpriseVanSales/DETAILED_TEST_CASES.md) | Cases tied to screens/APIs |
| [Execution Checklist](./UAT/EnterpriseVanSales/EXECUTION_CHECKLIST.md) | Execution tracker |
| [Defect Template](./UAT/EnterpriseVanSales/DEFECT_TEMPLATE.md) | Defect form |
| [Sign-off Template](./UAT/EnterpriseVanSales/SIGN_OFF_TEMPLATE.md) | UAT acceptance |
| [Go-Live Checklist](./UAT/EnterpriseVanSales/GO_LIVE_CHECKLIST.md) | UAT→Pilot→Prod |
| [Final Production Readiness](./UAT/EnterpriseVanSales/FINAL_PRODUCTION_READINESS_CHECKLIST.md) | Production gate |

Supporting matrices (still valid): device/printer under `docs/UAT/`, field scripts under `docs/Testing/`.

Older draft files in `docs/UAT/*.md` (Master Test Plan, etc.) are superseded for formal Van Sales UAT by **EnterpriseVanSales/**.

### Field testing (`docs/Testing/`)

| Document | Purpose |
|----------|---------|
| [FIELD_TEST_PACKAGE.md](./Testing/FIELD_TEST_PACKAGE.md) | Full-day and device capability field scripts |

### Performance (`docs/Performance/`)

| Document | Purpose |
|----------|---------|
| [PERFORMANCE_TEST_PLAN.md](./Performance/PERFORMANCE_TEST_PLAN.md) | Benchmarks, method, pass/fail targets |

### Security (`docs/Security/`)

| Document | Purpose |
|----------|---------|
| [PRODUCTION_SECURITY_CHECKLIST.md](./Security/PRODUCTION_SECURITY_CHECKLIST.md) | Final prod security gate |

### Deployment (`docs/Deployment/`)

| Document | Purpose |
|----------|---------|
| [PRODUCTION_DEPLOYMENT_GUIDE.md](./Deployment/PRODUCTION_DEPLOYMENT_GUIDE.md) | Deploy sequence for API, web, mobile |
| [INFRASTRUCTURE_CHECKLIST.md](./Deployment/INFRASTRUCTURE_CHECKLIST.md) | Infra prerequisites |

Also reference existing: [`../DEPLOYMENT_READINESS.md`](../DEPLOYMENT_READINESS.md), [`../DOCKER_SETUP.md`](../DOCKER_SETUP.md), [`../GO_LIVE_CHECKLIST.md`](../GO_LIVE_CHECKLIST.md).

### Operations (`docs/Operations/`)

| Document | Purpose |
|----------|---------|
| [OPERATIONS_MANUAL.md](./Operations/OPERATIONS_MANUAL.md) | Backup, DR, monitoring, alerts, escalation |
| [MONITORING_AND_SENTRY.md](./Operations/MONITORING_AND_SENTRY.md) | Health, Sentry, logging validation |

Also reference: `mobile-app/src/services/ops/OPS.md`.

### Pilot (`docs/Pilot/`)

| Document | Purpose |
|----------|---------|
| [PILOT_ROLLOUT_PLAN.md](./Pilot/PILOT_ROLLOUT_PLAN.md) | Rollout, success/exit criteria, risks, rollback, reviews |

### Production (`docs/Production/`)

| Document | Purpose |
|----------|---------|
| [GO_LIVE_PACKAGE.md](./Production/GO_LIVE_PACKAGE.md) | Go/No-Go, launch day, post-deploy, incidents |

Also reference: [`../GO_LIVE_CHECKLIST.md`](../GO_LIVE_CHECKLIST.md).

### User guides (`docs/UserGuides/`)

| Document | Purpose |
|----------|---------|
| [INSTALLATION_GUIDE.md](./UserGuides/INSTALLATION_GUIDE.md) | Install web/API/mobile |
| [ADMINISTRATOR_GUIDE.md](./UserGuides/ADMINISTRATOR_GUIDE.md) | Back-office admin |
| [SALES_EXECUTIVE_USER_MANUAL.md](./UserGuides/SALES_EXECUTIVE_USER_MANUAL.md) | Mobile field user |
| [WAREHOUSE_USER_MANUAL.md](./UserGuides/WAREHOUSE_USER_MANUAL.md) | Warehouse role |
| [SUPERVISOR_GUIDE.md](./UserGuides/SUPERVISOR_GUIDE.md) | Supervisor oversight |
| [ARCHITECTURE_GUIDE.md](./UserGuides/ARCHITECTURE_GUIDE.md) | System architecture (frozen) |
| [TROUBLESHOOTING_GUIDE.md](./UserGuides/TROUBLESHOOTING_GUIDE.md) | Common failures |
| [FAQ.md](./UserGuides/FAQ.md) | Frequently asked questions |

Framework deep-dives (existing, do not duplicate):

- Printing: `mobile-app/src/services/printing/PRINTING.md`
- Device: `mobile-app/src/services/device/DEVICE.md`
- Operations framework: `mobile-app/src/services/ops/OPS.md`
- Mobile release: `mobile-app/MOBILE_RELEASE_CHECKLIST.md`
- Client UAT scenarios: `CLIENT_UAT_GUIDE.md`
- RC1 evidence: `docs/archive/RC1_CERTIFICATION_REPORT.md`

---

## Recommended sequence

1. Complete **Release** + **Build** checklists → produce signed preview APK  
2. Execute **UAT** package + **Field** scripts  
3. Run **Performance** + **Security** gates  
4. Enter **Pilot** with daily monitoring  
5. Hold **Go/No-Go** using **Production** package  
6. Hand over **UserGuides** + **Operations** to support  

---

## Explicit non-goals (frozen)

Do not treat these as implemented production features (see README + RC1):

- Biometric unlock / 72-hour offline biometric session  
- Guaranteed 30-second silent background sync  
- mPOS provider SDK  
- Voice order / on-device AI assistant  
- Full Arabic mobile UI (print templates may include bilingual content)  

Bluetooth thermal printing is implemented as a **vendor-independent framework** with an ESC/POS adapter; **hardware UAT is still required**.

---

## Package validation

- Documents reference implemented modules only  
- Existing checklists are linked, not contradicted  
- Architecture frozen; no redesign guidance  
- Critical/High defects only would warrant code changes (none introduced by this package)  
