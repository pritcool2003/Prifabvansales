# BUG FIX REPORT (takeover, 2026-12-18)

Severity at discovery: P0 release blocker / critical security or data integrity, P1 major functionality, P2 moderate, P3 minor.
Every fix is in the commit named and covered by the test named; "shown failing first" means the test failed on the received code.

| # | Sev | Defect (root cause) | Fix | Commit | Test |
|---|---|---|---|---|---|
| 1 | P0 | Mobile sent `discount = (list − special) × qty`; server computed `qty × unit − discount` with unit already special → special-price sales stored below the agreed price (12 × 8.50 → 84.00) | Non-office discounts refused; legacy form stored as 0; mobile sends 0 | 12bb501 | vs-pricing-1 T34–T36, T43 (shown failing first) |
| 2 | P1 | Server compared order prices with the base price only → every order at a valid special price rejected (`PRICE_CHANGED`) | `pricingService` + checks on 4 pathways | 12bb501 | vs-pricing-1 (49 + 7 tests; 46 failed first) |
| 3 | P0 | `/api/customer-pricing` had no role check: any user could create/change/delete special prices; no validation (500s) | Office-only, validation, overlap guard, audit | 12bb501 | vs-pricing-1-pricing-routes T26–T29, T50–T52 |
| 4 | P0 | ≈60 routes accepted any authenticated user (credit/debit note creation, discounts, promotions, brands, vehicles, sales targets/sessions, e-invoice generation, audit log, live tracking, analytics, dashboards…) | Role groups + `methodRoles` | c009519 | security-authz-matrix (probe before/after in evidence/) |
| 5 | P0 | Deleted users could sign in; refresh worked; tokens stayed valid | Checks at login, refresh, per request; refresh tokens revoked on delete | e5b7ea4 | security-authz-matrix test 4 |
| 6 | P1 | Salesman could create beat plans with any customer → wider mobile customer access | Beat plans office-only; customers/salesman validated | 1fa84f0 | takeover-products-plans |
| 7 | P1 | Sync bootstrap shipped every customer's special prices to every salesman | Scoped to the salesman's customers | c009519 | security-authz-matrix test 3 |
| 8 | P0 | 85 foreign keys missing on migration-built databases | Migration with per-constraint validation | 238d0c6 | drift check = 0; full suite with FKs enforced |
| 9 | P1 | `POST/PUT /api/products` passed the body to Prisma: web payload (`supervisorCategory`) and the server's own `created_at` keys → always 500; `stockQuantity` editable without a ledger entry | Field whitelist + validation; stock only via ledger | 1fa84f0 | takeover-products-plans (failing first: 500) |
| 10 | P1 | Fake screens reported success without saving: product edit, special price add, discount add, promotion add, journey plan add/edit, profile | Wired to real APIs or replaced by honest notices | 1fa84f0 | web typecheck/build; API tests above |
| 11 | P2 | Pages showing invented data: purchase orders, multi-currency, route groups, route edit, invoice add; dead edit/delete buttons on special prices | Real list endpoint/page or honest notices; buttons wired | 1fa84f0 | — |
| 12 | P1 | Device deducted promotions in totals and printed documents; server invoices without them → customer document lower than invoice | Promotions shown as eligible only | 1fa84f0 | mobile typecheck; vs-pricing-1 T43 still pinned |
| 13 | P1 | Idempotency record left `IN_PROGRESS` by a crash blocked the key forever (M4.4.5A D-A3) | Lease takeover with compare-and-set; replay from committed business row | 3bbb7c5 | idempotency-lease (5) |
| 14 | P2 | Customers and van transfers not retry-safe (duplicate documents on retry) | `executeIdempotent` with client key | 3bbb7c5 | takeover-customers-transfers, numbering-closure |
| 15 | P1 | Salesman could set credit limit/days/rebate/ERP code on new customers; customers created without territory (invisible to creator) | Stripped for salesmen; territory assigned | 3bbb7c5 | takeover-customers-transfers |
| 16 | P2 | Customer code collision → 500; missing CUST series → 500 | 409 DUPLICATE_CUSTOMER / 503 SERIES_NOT_CONFIGURED with remedy | 3bbb7c5, 1fa84f0 | numbering-closure, seed-series (updated) |
| 17 | P1 | Backend Docker runner: `npm ci --omit=dev` runs postinstall `npx prisma generate` without the pinned CLI → downloads the newest Prisma major | `--ignore-scripts`, copy generated client from builder | 3bbb7c5 | not built here (no Docker daemon) |
| 18 | P2 | Node 18 (EOL) base images | Node 22 LTS | 3bbb7c5 | not built here |
| 19 | P2 | CI release gate always failed at `npm run build` (`NEXT_PUBLIC_API_URL` required) | Set in workflow | 3bbb7c5 | — |
| 20 | P2 | Web build needed network access to Google Fonts | Fonts bundled from `@fontsource` | 73775f7 | web build passes offline |
| 21 | P2 | Test runner reported 0 tests (TAP output) and DB tests exited without a JWT secret | Runner fixes | 73775f7 | suite counts |
| 22 | P2 | Mobile delivery status used `PUT /deliveries/:id` (API has PATCH) → always failed | PATCH | c009519 | mobile typecheck |
| 23 | P2 | Journey plan update deleted stops and re-created them outside a transaction | Single transaction | 1fa84f0 | takeover-products-plans |
| 24 | P3 | Unreachable duplicate `POST /api/orders` handler | Removed | 12bb501 | numbering-closure route guard |
| 25 | P2 | Discount/promotion create returned 500 on invalid input | 400 with code | 1fa84f0 | — |
| 26 | P1 | Merchandising photo, return photo and shelf-analysis uploads always failed with 400: `server/index.js` used a disk-storage multer, but the content check reads the in-memory buffer | Routes use the shared memory uploader (storageService, private) | launch group A | launch-group-a (files) |
| 27 | P2 | `orders.total_amount` was stored as sent by the client (VAT-inclusive from mobile, pre-VAT from office) | The server calculates it from the stored lines with the invoice VAT rules; backfill script for existing rows | launch group A | launch-group-a (totals) |
| 28 | P2 | Any logged-in user could download any stored file | Owner recorded at upload (`stored_files`); download limited to the owner and back-office roles; 404 otherwise | launch group A | launch-group-a (files) |
| 29 | P2 | Mobile "Add delivery proof" called a route that did not exist; on Android the dialog never opened (`Alert.prompt` is iOS-only) | New `POST /api/deliveries/:id/proof`; in-app dialog on the phone | launch group A | launch-group-a (proof) |

Tests that pinned the old (defective) behaviour and were updated deliberately, never weakened: `numbering-closure.test.js` (collision now 409 with remedy; keyed customer replay added), `seed-series.test.js` (503 with remedy instead of 500), `storage.test.js` (token must belong to a real user).
