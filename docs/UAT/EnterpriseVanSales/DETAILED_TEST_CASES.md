# Enterprise Van Sales — Detailed Test Cases

**Legend:** BO = Back-office (`/dashboard/...`) · Mob = Mobile screen name · API = Express path  
**Result codes:** Pass / Fail / Blocked / N/A (Out of Scope)

---

## Test data (minimum for UAT)

| Entity | Minimum | Notes |
|--------|---------|-------|
| Users | 1 each role + 2× SALESMAN | Prisma `UserRole` |
| Products | ≥50 with `itemCode`/SKU; mixed VAT class | `/dashboard/products` |
| Customers | ≥20; ≥1 with TRN; ≥1 credit-limited/blocked | `/dashboard/customers` |
| Customer pricing rows | ≥5 | `/dashboard/customer-pricing` |
| Active promotions | ≥2 | `/dashboard/promotions` |
| Beat / route for today | 1 per salesman | `/dashboard/routes` (Beat Plans) |
| Van + van stock | Assigned to salesman | `/dashboard/van-stock` |
| Open invoices | ≥3 | For collections/returns/credit notes |
| Company settings | TRN, VAT config | `/dashboard/settings/company` |

---

## A. Local environment setup

| ID | Steps | Module / command | Expected |
|----|-------|------------------|----------|
| VS-ENV-001 | Install root + mobile deps | `npm install`, `mobile-app npm install` | Success |
| VS-ENV-002 | Configure `DATABASE_URL` to Postgres | `.env` / Docker | Connects |
| VS-ENV-003 | `npx prisma migrate deploy` | Prisma | Schema up to date |
| VS-ENV-004 | Start API | `npm run server` | Listens; `/health` 200 |
| VS-ENV-005 | Start web | `npm run client` | `/dashboard` login page |
| VS-ENV-006 | Optional Docker stack | `DOCKER_SETUP.md` | postgres, pgbouncer, backend, webapp up |
| VS-ENV-007 | Confirm `/ready` | `GET /ready` | 200 when DB up |

---

## B. Backend & PostgreSQL

| ID | Steps | API / DB | Expected |
|----|-------|----------|----------|
| VS-BE-001 | Hit liveness | `GET /health` | `{ status: 'ok' }` |
| VS-BE-002 | Hit readiness | `GET /ready` | 200 `ready` or 503 if DB down |
| VS-BE-003 | Runtime config | `GET /api/mobile/runtime-config` | JSON flags/logLevel (no auth) |
| VS-BE-004 | Authenticated mobile session | `GET /api/mobile/session` + salesman token | User + van/shift fields |
| VS-BE-005 | Sync manifest | `GET /api/sync/manifest` | Manifest payload |
| VS-BE-006 | DB query via ready | Postgres | `SELECT 1` path works |
| VS-BE-007 | Stop DB; hit ready | `/ready` | 503 `not_ready` |

---

## C. Mobile APK build & install

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-APK-001 | Set HTTPS API URL | `EXPO_PUBLIC_API_URL` | Set |
| VS-APK-002 | Preflight | `npm --prefix mobile-app run release:preflight` | Pass (HTTPS required) |
| VS-APK-003 | EAS preview build | `eas build -p android --profile preview` | APK produced (`eas.json` apk) |
| VS-APK-004 | Install on device | `com.vansales.executive` | App launches |
| VS-APK-005 | Confirm not Expo Go for offline UAT | Runtime | Native build |

---

## D. Authentication

| ID | Steps | Surface | Expected |
|----|-------|---------|----------|
| VS-AUTH-001 | BO login ADMIN | Web auth provider | Dashboard |
| VS-AUTH-002 | BO logout | Web | Session cleared; cookie model (no JWT in localStorage) |
| VS-AUTH-003 | Mobile login SALESMAN | `LoginScreen` / `AuthContext` | Main tabs |
| VS-AUTH-004 | Mobile logout | Profile / auth | Token removed; login shown |
| VS-AUTH-005 | Invalid password | Both | Error; no session |
| VS-AUTH-006 | Mobile offline login attempt | Airplane before login | **Fails** (offline login not supported — expected) |

---

## E. User roles & authorization

| ID | Steps | Role | Expected |
|----|-------|------|----------|
| VS-ROL-001 | Open Settlements approve as ACCOUNTANT | BO Settlements + `POST /api/settlements/:id/approve` | Allowed |
| VS-ROL-002 | SALESMAN calls settlement approve | API | 403 |
| VS-ROL-003 | WAREHOUSE stock adjust | `POST /api/stock-ledger/movements` + permission | Allowed if `STOCK_ADJUST` |
| VS-ROL-004 | WAREHOUSE return approve | Permission matrix | **Denied** (`RETURN_APPROVE` false) |
| VS-ROL-005 | SUPERVISOR open operational report | `/api/reports/daily-sales` etc. | Allowed per `permissionMatrix` |
| VS-ROL-006 | SALESMAN sees only own collections/returns | BO/API ownership filters | No other salesman docs |
| VS-ROL-007 | Salesman BO nav limited | `salesmanItems` in layout | Only allowed sidebar items |

---

## F. Product management (BO)

| ID | Steps | Screen / API | Expected |
|----|-------|--------------|----------|
| VS-PRD-001 | List products | `/dashboard/products` | List loads |
| VS-PRD-002 | Add product with item code + VAT class | `/dashboard/products/add` | Saved |
| VS-PRD-003 | Edit product | `/dashboard/products/edit/[id]` | Updates |
| VS-PRD-004 | Categories | `/dashboard/categories` | CRUD as implemented |
| VS-PRD-005 | Mobile sees product after sync | `GET /api/mobile/products` / Orders | SKU available |

---

## G. Customer management (BO + Mobile)

| ID | Steps | Screen / API | Expected |
|----|-------|--------------|----------|
| VS-CUS-001 | List/add/edit customer | `/dashboard/customers` | Saved |
| VS-CUS-002 | Customer with TRN | Customer form | Stored for VAT invoice |
| VS-CUS-003 | Mobile customer list | `CustomersScreen` / `/api/mobile/customers` | Scoped list |
| VS-CUS-004 | Customer detail → Create Order | `CustomerDetail` → `CreateOrder` | Prefill customer |
| VS-CUS-005 | Customer ledger | `GET /api/mobile/customers/:id/ledger` | Balances where implemented |

---

## H. Beat plans & route management

| ID | Steps | Screen / API | Expected |
|----|-------|--------------|----------|
| VS-BEAT-001 | Open Beat Plans | `/dashboard/routes` | List |
| VS-BEAT-002 | Add/edit route | `/dashboard/routes/add`, `edit/[id]` | Saved |
| VS-BEAT-003 | Today’s routes BO | `/dashboard/routes/today` | Loads |
| VS-BEAT-004 | Journey plans | `/dashboard/journey-plans` | Loads (as implemented) |
| VS-BEAT-005 | Mobile Route tab | `BeatPlanScreen` → `RouteScreen` | Today plan |
| VS-BEAT-006 | Mobile today route API | `GET /api/mobile/route/today` | Stops for salesman |
| VS-BEAT-007 | Check-in with GPS | Route + `deviceService` location | Visit recorded per implementation |

---

## I. Van loading / warehouse

| ID | Steps | Screen / API | Expected |
|----|-------|--------------|----------|
| VS-VAN-001 | Van stock BO | `/dashboard/van-stock` | Quantities |
| VS-VAN-002 | Load request create | `/dashboard/van-stock/load-requests/add` | Request saved |
| VS-VAN-003 | Van transfer | `/dashboard/van-transfers` + `/api/van-transfers` | Create/approve/complete path |
| VS-VAN-004 | Warehouse list/stock | `/dashboard/warehouse`, `/api/warehouse` | Warehouses + stock |
| VS-VAN-005 | Stock ledger adjust (WAREHOUSE) | `/api/stock-ledger/movements` | Movement posted |
| VS-VAN-006 | Mobile Van Stock | `VanStock` | Shows assigned van stock |
| VS-VAN-007 | Mobile Load Planning | `LoadPlanning` | Opens; data as implemented |
| VS-VAN-008 | Mobile Warehouse | `Warehouse` | Opens |

---

## J. Sales Executive workflows (mobile)

| ID | Steps | Screens | Expected |
|----|-------|---------|----------|
| VS-SE-001 | Login + sync | Auth, Sync header / `SyncStatus` | Data ready |
| VS-SE-002 | Day Start | `DayStart` + `/api/shifts` | Shift active |
| VS-SE-003 | Visit customer on route | Route → Customer | Detail opens |
| VS-SE-004 | Create order online | `CreateOrder` | Order saved; VAT shown |
| VS-SE-005 | Create order offline | Airplane → submit → reconnect → sync | **One** server order |
| VS-SE-006 | Order detail | `OrderDetail` | Lines/totals |
| VS-SE-007 | Collection | `NewCollection` | Saved / queued |
| VS-SE-008 | Return + photo | `NewReturn` + `deviceService` camera/gallery | Evidence URI |
| VS-SE-009 | Day End settlement | `DayEnd` → `settlementsAPI.submit` | Submitted or queued offline |
| VS-SE-010 | Dashboard KPIs | `DashboardScreen` | Loads `/api/mobile/dashboard` |
| VS-SE-011 | Performance | `Performance` | `/api/mobile/performance` |

---

## K. Customer pricing

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-PRICE-001 | Create pricing rule BO | `/dashboard/customer-pricing/add` | Saved |
| VS-PRICE-002 | API list | `GET` customer-pricing routes | Returns rules |
| VS-PRICE-003 | Mobile order uses rule | `CreateOrder` + `CustomerPricingRepository` + `/api/mobile/customers/:id/pricing` | Cart price ≠ list when override exists |

---

## L. Promotion engine

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-PROMO-001 | Create active promotion BO | `/dashboard/promotions/add` | Saved |
| VS-PROMO-002 | Mobile promotions list | `Promotions` / `/api/mobile/promotions` | Visible |
| VS-PROMO-003 | Cart applies discount | `PromotionEngine.calculateDiscounts` in `CreateOrder` | Discount in review |
| VS-PROMO-004 | Expired promo | Dates outside window | No discount |

---

## M. UAE VAT

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-VAT-001 | Company VAT/TRN settings | `/dashboard/settings/company` | Saved |
| VS-VAT-002 | Order line VAT | `calculateInvoice` / `getVatRate` in `CreateOrder` | VAT amount shown |
| VS-VAT-003 | VAT report | `GET /api/reports/vat` (permission) | Rows for period |
| VS-VAT-004 | Compliance VAT returns (Accountant) | `/dashboard/compliance` + compliance API | As implemented |

---

## N. Invoice, PDF, share, printing framework

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-INV-001 | BO invoices list | `/dashboard/invoices` | List |
| VS-INV-002 | Mobile invoice details | `InvoiceDetails` | Opens from order |
| VS-INV-003 | Print Preview | `PrintPreview` | HTML from snapshot / `printAPI` |
| VS-INV-004 | PDF generate | `documentOutputService` | File URI |
| VS-INV-005 | Share | `shareDocumentHtmlAsPdf` / `sharePdfFile` | Share sheet |
| VS-INV-006 | A4 vs thermal toggle | PrintPreview UI | Layout switches |
| VS-INV-007 | Thermal via framework | `printerService.discover/connect/print*` | Uses printing framework only |
| VS-INV-008 | Offline snapshot preview | Order create saves snapshot | Preview without server |
| VS-INV-009 | Mobile print APIs | `GET /api/mobile/print/invoices/:id` (etc.) | HTML/doc when online |

---

## O. Device framework

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-DEV-001 | Camera return evidence | `deviceService.capturePhoto` | URI; permission via manager |
| VS-DEV-002 | Gallery pick | `deviceService.pickFromGallery` | URI(s) |
| VS-DEV-003 | Merchandising photos | `MerchandisingScreen` | Camera/gallery chooser |
| VS-DEV-004 | GPS | `deviceService.getSecureLocation` / tracking | Coords or controlled error |
| VS-DEV-005 | Barcode | `CreateOrder` scanner via `getBarcodeScannerModule` | Add/not-found |
| VS-DEV-006 | Notifications register | `deviceService.registerPush` after login | Token path (skip if DSN/project missing — note) |
| VS-DEV-007 | Deny permission | OS deny camera | `DeviceError` / alert; no crash |
| VS-DEV-008 | No direct Expo imports in screens | Static/RC1 smoke | Pass |

---

## P. Collections

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-COL-001 | Mobile new collection | `NewCollection` | Against invoice/customer |
| VS-COL-002 | BO collections | `/dashboard/collections` | Visible scoped |
| VS-COL-003 | PDC | `/dashboard/collections/pdc` | Page loads; PDC flows as implemented |
| VS-COL-004 | Offline collection | Queue + sync | One server record |

---

## Q. Returns

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-RET-001 | Mobile new return | `NewReturn` | Requires customer/invoice/product/qty |
| VS-RET-002 | BO returns list/detail | `/dashboard/returns` | Visible |
| VS-RET-003 | Approval path | Accountant/Admin as configured | Status changes |
| VS-RET-004 | WAREHOUSE cannot approve | Role test | Denied |

---

## R. Credit notes (BO)

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-CN-001 | List credit notes | `/dashboard/credit-notes` | List from `/api/credit-notes` |
| VS-CN-002 | Create credit note | `/dashboard/credit-notes/add` + `POST /api/credit-notes` | Number `CN…` created |
| VS-CN-003 | View detail | `/api/credit-notes/:id` | Customer, invoice, lines |
| VS-CN-004 | Print path if exposed | compliance print service on route | As implemented |

**Note:** Credit notes are **back-office**. Mobile field app does not own CN creation — do not invent a mobile CN screen test.

---

## S. Settlements

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-SET-001 | Mobile Day End submit | `DayEnd` / settlements API | Created or offline queued |
| VS-SET-002 | BO list | `/dashboard/settlements` | Appears |
| VS-SET-003 | Approve | `POST /api/settlements/:id/approve` as ADMIN/ACCOUNTANT | Approved |
| VS-SET-004 | Reject | `POST /api/settlements/:id/reject` | Rejected |
| VS-SET-005 | SALESMAN approve attempt | API | 403 |

---

## T. Dashboard & reports

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-RPT-001 | BO dashboard | `/dashboard` | Widgets load |
| VS-RPT-002 | Reports hub | `/dashboard/reports` | Catalog |
| VS-RPT-003 | Daily sales | `GET /api/reports/daily-sales` | Data or empty set |
| VS-RPT-004 | VAT report | `GET /api/reports/vat` | Permissioned |
| VS-RPT-005 | Cash collections | `GET /api/reports/cash-collections` | Permissioned |
| VS-RPT-006 | Van stock report | `GET /api/reports/van-stock` | Permissioned |
| VS-RPT-007 | Settlement variance | `GET /api/reports/settlement-variance` | Permissioned |
| VS-RPT-008 | Analytics page | `/dashboard/analytics` | Loads (treat advanced AI claims as advisory) |
| VS-RPT-009 | Mobile dashboard | `DashboardScreen` | Loads |

---

## U. Notifications

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-NOT-001 | Mobile register after login | `AuthContext` + `deviceService` | Token send attempted |
| VS-NOT-002 | BO notification bell | Dashboard layout notifications | Items or empty |
| VS-NOT-003 | Tap navigation | Payload `route`/`screen` + `NotificationNavigationBridge` | Navigates when configured |

If Expo projectId / push not configured: mark **Blocked** with environment note — not a product defect.

---

## V. Offline sync

| ID | Steps | Module | Expected |
|----|-------|--------|----------|
| VS-SYNC-001 | Bootstrap | `syncEngine` / `/api/sync/bootstrap` | Local DB populated |
| VS-SYNC-002 | Push queue | `/api/sync/push` | Ack; idempotent |
| VS-SYNC-003 | Sync Issues BO | `/dashboard/sync-issues` + `/api/sync/issues` | ADMIN/ACCOUNTANT |
| VS-SYNC-004 | Mobile Sync Center | `SyncStatus` | Pending counts |
| VS-SYNC-005 | Soft-delete cache lag | Known limitation | Document only — not fail UAT |

---

## W. API validation (spot checks)

| ID | Call | Expected |
|----|------|----------|
| VS-API-001 | `GET /api/mobile/customers` without token | 401 |
| VS-API-002 | Write limiter paths orders/collections/returns/settlements | Legitimate writes succeed |
| VS-API-003 | `GET /api/reports/summary` (if used) | Auth required |

---

## X. Database validation

| ID | Check | Expected |
|----|-------|----------|
| VS-DB-001 | After order sync, order row exists | Prisma/order table |
| VS-DB-002 | Settlement row after Day End | `settlement` |
| VS-DB-003 | Credit note number unique | `credit_note_number` |
| VS-DB-004 | Migrate status | Up to date on UAT |

---

## Y. Security validation

| ID | Check | Expected |
|----|-------|----------|
| VS-SEC-001 | `npm run test:security` | 12/12 |
| VS-SEC-002 | Private upload not public URL | Auth download only |
| VS-SEC-003 | CORS production config | No `*` on UAT/prod-like |
| VS-SEC-004 | Mobile tokens not in web localStorage | Web cookie model |

---

## Z. Performance validation

Execute per `docs/Performance/PERFORMANCE_TEST_PLAN.md` on pilot device. Record medians; do not fail UAT exit solely on guidance targets unless PO mandates.

| ID | Metric | Record |
|----|--------|--------|
| VS-PERF-001 | Cold start | |
| VS-PERF-002 | Sync bootstrap | |
| VS-PERF-003 | Large product scroll | |
| VS-PERF-004 | Offline queue drain (10 orders) | |

---

## AA. Regression & cross-device

| ID | Steps | Expected |
|----|-------|----------|
| VS-REG-001 | Automated suite after each High fix | typecheck, security, smoke, device/ops smokes |
| VS-REG-002 | Device matrix ≥2 Android | `docs/UAT/DEVICE_COMPATIBILITY_MATRIX.md` |
| VS-REG-003 | Printer matrix software paths | PDF/share pass mandatory |

---

## Out of Scope checklist (explicit N/A)

| ID | Item | Mark |
|----|------|------|
| VS-OOS-001 | Customer storefront login | N/A |
| VS-OOS-002 | Wishlist / loyalty / wallet / referrals | N/A |
| VS-OOS-003 | Consumer shipping zones | N/A |
| VS-OOS-004 | Biometrics | N/A |
| VS-OOS-005 | mPOS SDK | N/A |
| VS-OOS-006 | Voice / on-device LLM | N/A |
| VS-OOS-007 | Full Arabic mobile UI | N/A |
| VS-OOS-008 | Expo Go offline acceptance | N/A |
