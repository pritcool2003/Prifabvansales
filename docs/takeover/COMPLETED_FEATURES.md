# COMPLETED FEATURES (takeover, 2026-12-18)

Only what was implemented or completed in this takeover. Existing working modules are listed in PROJECT_TAKEOVER.md §2 and were not rewritten.

## Sales and pricing
- **Customer special prices enforced on the server (VS-PRICING-1)** for POST /api/orders, offline sync push, back-order follow-ups and stock-conflict approvals:
  - applicable rule = active, price > 0, effective ≤ now ≤ expiry (inclusive); 48-hour grace after expiry for orders captured offline; no grace before the start;
  - errors: `PRICE_CHANGED` (409, with the current price), `PRICE_RULE_CONFLICT` (409, overlapping rules with different prices), `INVALID_ORDER_LINE` (400), `PRODUCT_NOT_FOUND` (404), `DISCOUNT_NOT_PERMITTED` (409 for non-office discounts);
  - office users (ADMIN, ACCOUNTANT) keep line and order discounts exactly as before;
  - the old mobile "discount = list − special" form is accepted and stored as 0 (it was charged twice);
  - client-supplied time fields are ignored; the server clock decides.
- **Special-price administration**: ADMIN/ACCOUNTANT only; strict validation (`INVALID_PRICING_RULE`), unknown id `PRICING_RULE_NOT_FOUND`, inclusive overlap guard `PRICE_RULE_OVERLAP` under an advisory lock, audit entries; web add page with server-side customer/product search; list rows can be activated, deactivated or deleted.
- Stock-conflict approval re-checks prices at the approval instant, leaves the conflict pending on refusal and records per-line evidence.
- Credit-limit check never uses a client total lower than the server's line total.

## Inventory and master data
- Product API: whitelisted, validated fields; `GET /api/products/:id`; 409 on duplicate item code; price changes audited; **stock can only change through the ledger** (opening balance, GRN, transfer, adjustment, sale).
- Web product edit page now loads and saves the real product.
- Customer creation is retry-safe (`clientRequestId`/`Idempotency-Key`); salesmen cannot set credit terms/ERP code/code/status and the customer is placed in their territory; code collisions return 409 with the remedy.
- Van transfers are retry-safe with a client request id.
- Purchase-order list endpoint and page (real data).

## Field operations
- Journey (beat) plans: office-only create/edit/toggle with validated salesman and customers, single-transaction updates; real add/edit pages with searchable stops, visit days and ordering. Salesmen can still re-sequence their own stops.
- Mobile: special prices sent without a second discount; promotions computed by the same rules on the device and the server (later commit `7670073`) so the printed total equals the invoice; delivery status update uses the API's PATCH.

## Security
- Role guards on ≈60 routes (see SECURITY_AUDIT_FINAL.md); read/write split for mounted routers.
- Deleted accounts are refused at login, refresh and per request; role changes force a new sign-in; deleting a user revokes refresh tokens.
- Sync bootstrap ships only the salesman's own customers' special prices; incremental pulls carry deactivations.

## Reliability
- Idempotency records stuck `IN_PROGRESS` (crashed request) are taken over after a 5-minute lease by exactly one retry; a write that had committed is replayed from its business row.
- Missing document series: 503 `SERIES_NOT_CONFIGURED` with the remedy (was an anonymous 500).

## Database
- Migration `20261218100000_referential_integrity`: 85 foreign keys, validated individually; safe on fresh installs, on databases created with `db push`, and on databases with legacy orphan rows.
- `scripts/check-schema-drift.js`, `scripts/validate-foreign-keys.sql`, `scripts/route-authz-inventory.js`, `scripts/perf-write-bench.js`.

## Build, CI and deployment
- Fonts bundled (no Google Fonts dependency); Node 22 LTS images; backend image uses the Prisma client generated with the pinned CLI and runs as a non-root user.
- CI: Node 22, release-gate build no longer fails on the missing API URL, PostgreSQL for the storage test, full isolated server suite and drift check in `verify`.

## Honest screens (no fake data or fake success)
Multi-currency, route groups, route edit, free-form invoice creation and the profile page now state what is not supported and point to the real workflow. Multi-currency was removed from the navigation.

## Behaviour changes callers should know about
| Before | After |
|---|---|
| Order at a valid special price: 409 PRICE_CHANGED | accepted |
| Salesman/sync order with any discount: stored, total reduced | 409 DISCOUNT_NOT_PERMITTED (except the legacy mobile form, stored as 0) |
| Any role could call ≈60 routes | 403 for roles outside the documented groups |
| `POST /api/products` with web form payload: 500 | 201; non-zero stock → 400 STOCK_VIA_LEDGER_ONLY |
| Customer code collision: 500 | 409 DUPLICATE_CUSTOMER |
| Missing CUST/ST series: 500 | 503 SERIES_NOT_CONFIGURED |
| Deleted user: could sign in | 401 |
| Salesman beat-plan create/edit | 403 (office only) |

## Added after the first handover (2026-12-18/19)
- **Promotions on documents**: the server applies line discounts and BOGO free goods. These go to the invoice, VAT and the stock ledger, and match what the device shows.
- **UAE e-invoicing (PINT AE)**: invoice and credit note XML, validation, readiness check, and transmission through an accredited service provider (ASP) client with status tracking; office screen `Dashboard → E-Invoicing`.
- **Arabic mobile UI** with right-to-left layout and an in-app language switch.
- **Biometric unlock** and a **72-hour offline session**.
- **30-second sync** while the app is open; immediate push after new work is saved.
- **Bluetooth thermal printing** wired to a native module (Android).
- **Card collections** go through a payment-terminal boundary with validated slip capture.
- **Store-build configuration** for EAS production builds.
Coverage against the specification: SPEC_COVERAGE.md.

## Competitor coverage (2026-12-24; matrix in COMPETITOR_COVERAGE.md)
- **Surveys and audits**: survey templates; filled in offline during visits with photos; results per question.
- **Customer assets** (coolers, freezers, racks, POSM): register, place and withdraw with history, field verification (condition, purity, photo), service requests.
- **Targets**: customer and item targets with real achievement figures. The old screen showed a fixed 0; the phone's targets were demo numbers.
- **Suggested order**: built from each customer's purchase history and available offline in order entry.
- **Supervisor approval codes**: for orders over the credit limit and check-ins outside the geofence. Single use, checked offline on the phone.
- **Field alerts**: fake GPS and outside-geofence events. Offline visits are now checked for geofence and fake GPS too.
- **Messaging**: supervisor and salesman messages and broadcasts; replies from the phone work offline.
- **Delivery e-signature**: captured on the phone; the server builds the SVG from the stroke points.
- **Shelf audit**: share of shelf and near-expiry checks, with Shelf Insights reports.
- **Customer contacts and delivery windows.**
- **Voucher collections**: separate bucket in end-of-day settlement.
- **Invoice PDF and email; SMS/WhatsApp delivery notices**: only to customers who agreed. Nothing is sent until a provider is configured; every attempt is logged.
- **B2B customer portal (`/portal`)**: own prices, banners and promotions, cart, PENDING orders for the office, order history, invoices, templates, recurring orders. Has its own sign-in with lockout and a forced password change.

## Essential gaps from the competitor comparison (2026-12-24)
- Volume / slab discounts (by units or by value, up to 10 slabs) and bundle prices (price per complete set of 2 or more products). The server and the phone's offline engine give identical results.
- Return authorisation thresholds: returns against an invoice within the value and unit limits are approved automatically (credit note created); larger ones wait. No limits = every return waits.
- Skip a planned outlet with a reason on the phone (offline, synced as `visitSkips`); 8 reason codes.
- Planned vs Actual Route page: plan order vs check-in order, visited / skipped / missed, visits outside the plan, coverage, sequence adherence, GPS distance and trail.
- Automatic warnings every hour, each once: UNVISITED_OUTLET, TARGET_LAG (weekly), LOW_VAN_STOCK (also pushed to the salesman). Thresholds on the Field Control page.
- ERP import API: customers, products and customer prices matched by ERP code, with dry run and per-record results; imports are not echoed back to the ERP.
- Behaviour change: mobile local schema version 2 (adds `promotions.rule_config`; migration step included). Four milestone tests that pinned version 1 now pin version 2.
