# UAT Master Test Plan (superseded)

> **Superseded for formal Enterprise Van Sales UAT.**  
> Use **[EnterpriseVanSales/MASTER_UAT_PLAN.md](./EnterpriseVanSales/MASTER_UAT_PLAN.md)** and the pack index **[EnterpriseVanSales/README.md](./EnterpriseVanSales/README.md)**.

The remainder of this file is retained only for historical reference from the Production Readiness Package draft.

---

## 1. Objectives

1. Validate end-to-end business workflows on **HTTPS UAT** environment.  
2. Validate mobile native offline paths on **EAS preview APK** (not Expo Go).  
3. Confirm authorization boundaries for ADMIN / ACCOUNTANT / SALESMAN / WAREHOUSE.  
4. Produce evidence for Pilot go/no-go.  

## 2. In scope

- Back-office modules reachable from dashboard sidebar (customers, products, orders, invoices, collections, returns, settlements, sync issues, van stock / load requests, PDC, reports as implemented).  
- Mobile: login, day start/end, route, customers, orders (pricing/promo/VAT), PDF/share/print preview, collections, returns, sync, device permissions (camera/gallery/GPS/barcode/notifications), settlement via Day End.  
- Automated gates already green at RC1 remain regression baselines.  

## 3. Out of scope (do not fail UAT for these)

- Biometric unlock  
- mPOS  
- Voice / on-device AI  
- Full Arabic mobile UI  
- Guaranteed background sync interval  
- App Store production submission (separate Production checklist)  

## 4. Roles & responsibilities

| Role | Responsibility |
|------|----------------|
| UAT Lead | Plan, defect triage, exit criteria |
| Product Owner | Acceptance sign-off |
| QA | Execute test cases + exploratory |
| Mobile owner | APK install, device matrix |
| Ops | Environment stability, backups |

## 5. Entry criteria

- [ ] API + web deployed to UAT with production-like env (`DEPLOYMENT_READINESS.md`)  
- [ ] `UAT_API_URL=https://… npm run uat:preflight` pass  
- [ ] Migrations applied; `/health` + `/ready` = 200  
- [ ] Temporary ADMIN / ACCOUNTANT / SALESMAN accounts created  
- [ ] Preview APK built with HTTPS `EXPO_PUBLIC_API_URL`; `release:preflight` pass  
- [ ] RC1 report available; Critical defects = 0  

## 6. Exit criteria

- [ ] All **P0/P1** defects closed or waived with written risk acceptance  
- [ ] Acceptance scenarios in `CLIENT_UAT_GUIDE.md` + [ACCEPTANCE_CRITERIA.md](./ACCEPTANCE_CRITERIA.md) signed  
- [ ] Smoke + regression checklists completed for final UAT build  
- [ ] Device + printer matrix rows executed for pilot device set  
- [ ] Credentials reset after UAT  

## 7. Test types

| Type | Artifact |
|------|----------|
| Formal cases | [TEST_CASES.md](./TEST_CASES.md) |
| Smoke | [SMOKE_TEST_CHECKLIST.md](./SMOKE_TEST_CHECKLIST.md) |
| Regression | [REGRESSION_CHECKLIST.md](./REGRESSION_CHECKLIST.md) |
| Exploratory | [EXPLORATORY_TESTING_GUIDE.md](./EXPLORATORY_TESTING_GUIDE.md) |
| Field | `docs/Testing/FIELD_TEST_PACKAGE.md` |
| Performance | `docs/Performance/PERFORMANCE_TEST_PLAN.md` |
| Security | `docs/Security/PRODUCTION_SECURITY_CHECKLIST.md` |

## 8. Environments

| Name | API | Mobile |
|------|-----|--------|
| UAT | HTTPS API | Preview APK |
| Local (dev only) | localhost | Not for acceptance |

## 9. Defect severity

| Sev | Definition |
|-----|------------|
| Critical | Data loss, security breach, cannot login/sync/settle |
| High | Major workflow blocked; no workaround |
| Medium | Workaround exists; incorrect non-financial UX |
| Low | Cosmetic / minor |

Financial miscalculation (VAT/pricing/promo) = **Critical/High** always.
