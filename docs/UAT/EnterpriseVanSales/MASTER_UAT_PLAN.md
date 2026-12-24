# Enterprise Van Sales — Master UAT Plan

**Product:** Vansales (Field + Back-office)  
**Authority:** Codebase + RC1 (`docs/archive/RC1_CERTIFICATION_REPORT.md`) + Production Readiness Package (`docs/INDEX.md`)  
**Baseline:** RC1 — **GO FOR UAT**  
**Document set:** This folder (`docs/UAT/EnterpriseVanSales/`)

| Companion | File |
|-----------|------|
| Detailed test cases | [DETAILED_TEST_CASES.md](./DETAILED_TEST_CASES.md) |
| Execution checklist | [EXECUTION_CHECKLIST.md](./EXECUTION_CHECKLIST.md) |
| Defect template | [DEFECT_TEMPLATE.md](./DEFECT_TEMPLATE.md) |
| Sign-off template | [SIGN_OFF_TEMPLATE.md](./SIGN_OFF_TEMPLATE.md) |
| Go-live checklist | [GO_LIVE_CHECKLIST.md](./GO_LIVE_CHECKLIST.md) |
| Final production readiness | [FINAL_PRODUCTION_READINESS_CHECKLIST.md](./FINAL_PRODUCTION_READINESS_CHECKLIST.md) |

Also reference (do not replace): `CLIENT_UAT_GUIDE.md`, `DEPLOYMENT_READINESS.md`, `GO_LIVE_CHECKLIST.md` (repo root), `mobile-app/MOBILE_RELEASE_CHECKLIST.md`.

---

## 1. Purpose

Validate that the **implemented** Enterprise Van Sales platform works for:

- Local engineering validation  
- Customer / internal UAT on HTTPS  
- Evidence for Pilot and Production gates  

This is **not** a consumer e-commerce UAT. There is no customer self-service portal, wishlist, loyalty, wallet, or online checkout in this product.

---

## 2. System under test (source of truth)

| Layer | Location | Runtime |
|-------|----------|---------|
| Back-office | `app/dashboard/*` (Next.js) | Browser |
| API | `server/` (Express + Prisma) | Node |
| Database | `prisma/schema.prisma` → PostgreSQL (+ PgBouncer in Docker) | Postgres |
| Mobile | `mobile-app/` (Expo / React Native) | **EAS APK** (not Expo Go for offline) |

### Implemented roles (`UserRole` in Prisma)

| Role | Typical surface |
|------|-----------------|
| `ADMIN` | Full back-office |
| `ACCOUNTANT` | Finance, settlements approve/reject, returns, reports |
| `SUPERVISOR` | Approvals + operational reports (permission matrix) |
| `WAREHOUSE` | Stock view/adjust (`STOCK_*`); **cannot** approve returns or manage configuration |
| `SALESMAN` | Mobile field app + limited BO items |

### Mobile navigation (real screens)

**Tabs:** Dashboard, Beat Plan (`RouteScreen` via `BeatPlanScreen`), Customers, Orders, More  

**Stack (examples):** `CreateOrder`, `OrderDetail`, `InvoiceDetails`, `PrintPreview`, `Collections` / `NewCollection`, `Returns` / `NewReturn`, `DayStart` / `DayEnd`, `SyncStatus`, `VanStock`, `LoadPlanning`, `Warehouse`, `VehicleManagement`, `Merchandising`, `Promotions`, `Deliveries`, `Expenses`, `Performance`, `Profile`

### Key API families (real routes)

| Area | Examples |
|------|----------|
| Health | `GET /health`, `GET /ready` |
| Auth | `/api/auth/*` (cookie web / token mobile) |
| Mobile field | `/api/mobile/*` (session, dashboard, customers, orders, products, van-stock, route/today, invoices, collections, returns, print/*, promotions, performance, …) |
| Sync | `/api/sync/manifest`, `/bootstrap`, `/push`, `/issues` |
| Runtime config | `GET /api/mobile/runtime-config` |
| Commercial | `/api/customer-pricing`, `/api/promotions`, `/api/discounts` |
| Finance | `/api/settlements`, `/api/credit-notes`, `/api/debit-notes`, `/api/collections` (via main server), returns |
| Stock | `/api/warehouse`, `/api/stock-ledger`, van transfers, load requests (BO pages) |
| Reports | `/api/reports/*` (daily-sales, vat, aging, cash-collections, stock-variance, van-stock, returns-damage-expiry, visit-productivity, settlement-variance) |
| Shifts | `/api/shifts` (Day Start / Day End) |

### Frameworks (must not be bypassed in UI)

| Framework | Path | UAT rule |
|-----------|------|----------|
| Device | `mobile-app/src/services/device` | Screens use `deviceService` |
| Printing | `mobile-app/src/services/printing` | Screens use `printerService` |
| Document PDF/Share | `mobile-app/src/services/document` | Print Preview |
| Operations | `mobile-app/src/services/ops` | Bootstrap, health, Sentry adapter |
| Financial | VAT util, CustomerPricingRepository, PromotionEngine, settlements API | No recalculation in print layer |

---

## 3. In scope (test these)

1. Local setup (API, Postgres, web, mobile build prep)  
2. Backend health, ready, core APIs  
3. PostgreSQL migrations / readiness  
4. Mobile EAS preview APK  
5. Back-office modules linked in `app/dashboard/layout.tsx`  
6. Authentication (web cookie + mobile SecureStore path)  
7. Role authorization (ADMIN / ACCOUNTANT / SUPERVISOR / WAREHOUSE / SALESMAN)  
8. Sales Executive full-day mobile workflows  
9. Warehouse stock adjust + van load / load requests (as implemented)  
10. Supervisor approvals + report permissions  
11. Product & customer management (BO)  
12. Beat Plans (`/dashboard/routes`) + mobile Route / journey  
13. Van loading (Van Stock, Load Requests, Load Planning, Van Transfers)  
14. Offline sync (native only)  
15. Customer Pricing + Promotion Engine + UAE VAT on order  
16. Invoice path + Print Preview PDF / Share / thermal framework  
17. Device Framework (camera, gallery, GPS, barcode, notifications, permissions)  
18. Collections, Returns, Credit Notes (BO `/dashboard/credit-notes` + `/api/credit-notes`)  
19. Settlements (mobile Day End + BO Settlements approve/reject)  
20. Dashboard + Reports (`/dashboard/reports`, `/api/reports/...`)  
21. Notifications (mobile push registration when configured; BO bell if present)  
22. API / DB / security / performance / regression / cross-device  
23. Production readiness gates  

---

## 4. Out of scope (do **not** invent tests)

Mark defects against these as **invalid / out of scope** unless Product changes scope:

| Item | Reason |
|------|--------|
| Customer self-service login / storefront | Not in product |
| Wishlist, loyalty, referrals, wallet | Not implemented |
| Online shopping cart / shipping methods / delivery zones (consumer) | Not this domain |
| Biometric unlock / 72h offline biometric | README / RC1 gap |
| mPOS card SDK | Not implemented |
| Voice order / on-device AI assistant | Not implemented |
| Guaranteed 30s silent background sync | OS limitation |
| Full Arabic mobile UI | Print bilingual only where configured |
| Expo Go as proof of WatermelonDB offline | Explicitly unsupported |
| App Store/Play **submission** completion | Separate production packaging (test build readiness only) |

**Bluetooth thermal print:** Framework is in scope; **hardware success** may be waived for UAT exit with PDF/share pass (see RC1 / printer matrix).

---

## 5. Environments

| Env | API | Web | Mobile | Use |
|-----|-----|-----|--------|-----|
| Local | `http://localhost:3001` | `:3000` | Dev client / optional | Engineering only |
| UAT | HTTPS API | HTTPS web | EAS `preview` APK | **Formal UAT** |
| Pilot | Prod-like HTTPS | Same | Preview or staged | After UAT sign-off |

Acceptance evidence must come from **UAT HTTPS**, not localhost.

---

## 6. Entry criteria

- [ ] RC1 report available; Critical open = 0  
- [ ] `npx prisma migrate deploy` on UAT DB  
- [ ] `GET /health` and `GET /ready` = 200  
- [ ] `UAT_API_URL=https://… npm run uat:preflight` pass  
- [ ] `npm run test:security` pass (12 tests)  
- [ ] Users created: ADMIN, ACCOUNTANT, SUPERVISOR, WAREHOUSE, SALESMAN (≥2 salesmen for scope tests)  
- [ ] Master data per [DETAILED_TEST_CASES.md](./DETAILED_TEST_CASES.md) §Test data  
- [ ] `EXPO_PUBLIC_API_URL=https://…` + `npm --prefix mobile-app run release:preflight`  
- [ ] Preview APK installed on ≥1 physical Android  

---

## 7. Exit criteria

- [ ] All **Critical / High** UAT defects closed or formally waived  
- [ ] [SIGN_OFF_TEMPLATE.md](./SIGN_OFF_TEMPLATE.md) completed  
- [ ] [EXECUTION_CHECKLIST.md](./EXECUTION_CHECKLIST.md) ≥95% applicable rows Pass  
- [ ] Offline order idempotency proven (one server order)  
- [ ] Role negative tests pass  
- [ ] Temporary passwords reset  

---

## 8. Severity model

| Severity | Van Sales examples |
|----------|-------------------|
| Critical | Cannot login; sync duplicates money docs; VAT/price wrong; authz bypass; settlement data loss |
| High | Day End blocked; Print Preview crash; offline queue stuck; return photo path broken |
| Medium | UI confusion; non-blocking report filter bug |
| Low | Label typo; cosmetic |

---

## 9. Responsibilities

| Role | Duty |
|------|------|
| UAT Lead | Plan, triage, exit |
| QA | Execute cases + checklist |
| Mobile owner | APK, device matrix |
| Admin tester | BO master data |
| Accountant tester | Credit notes, settlements, reports |
| Supervisor tester | Approvals + visit/sales reports |
| Warehouse tester | Stock ledger / warehouse / load |
| Salesman tester | Full field day |
| Ops | Env stability |

---

## 10. Traceability

Every test case ID in [DETAILED_TEST_CASES.md](./DETAILED_TEST_CASES.md) maps to a real module/screen/API. Execution results are recorded in [EXECUTION_CHECKLIST.md](./EXECUTION_CHECKLIST.md).
