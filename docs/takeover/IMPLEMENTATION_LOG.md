# IMPLEMENTATION LOG (takeover, 2026-12-18)

Persistent log so work can resume from the repository state. One entry per commit on `main` (oldest first).

| # | Commit | Area | What was done | Verified by |
|---|---|---|---|---|
| 0 | `3f5feb5` | Baseline | Source as received, untouched; ZIP kept as `BASELINE_vansalesapp-main.zip` outside the repo | SHA-256 recorded in PROJECT_TAKEOVER.md |
| 1 | `73775f7` | Build/test | Self-hosted fonts (no Google Fonts at build/run time); `metadataBase` from `NEXT_PUBLIC_SITE_URL`; test runner counts TAP results and gives child tests a random JWT secret; new `scripts/check-schema-drift.js` | Web build passes; suite counts real |
| 2 | `12bb501` | Pricing (VS-PRICING-1) | `pricingService`; identity/price/discount checks on all four order pathways; stock-conflict approval re-check with audit evidence; `/api/customer-pricing` office-only, validated, overlap-guarded, audited; mobile sends `discount: 0`; dead duplicate `POST /api/orders` removed | 56/56 VS-PRICING-1 tests (were 10/56) |
| 3 | `c009519` | Security | `methodRoles` middleware + role groups on ≈60 routes; e-invoice/QR/return-photo permissions; salesman reads only own user record; sync bootstrap prices scoped to the salesman's customers; mobile delivery status uses PATCH | `security-authz-matrix.test.js` (64 routes × 7 roles) |
| 4 | `238d0c6` | Database | Migration `20261218100000_referential_integrity` (85 FKs, validation per constraint, defaults, index rename); `schema.prisma` aligned; `scripts/validate-foreign-keys.sql` | Fresh install 0 drift; upgrade with orphans; rollback/re-apply; full suite with FKs enforced |
| 5 | `3bbb7c5` | Integrity/ops | Idempotency lease takeover + committed-write recovery; retry-safe customers and van transfers; salesman customer creation restricted; 409/503 instead of 500 for code collisions/missing series; Node 22 Docker images, pinned Prisma client in runner, non-root; CI fixes and full suite in CI | `idempotency-lease`, `takeover-customers-transfers`, updated `numbering-closure` |
| 6 | `1fa84f0` | Web/API/mobile | Real product edit, special pricing, discounts, promotions, journey plans, purchase-order list; honest notices for unsupported screens; product API whitelist (stock only via ledger), `GET /api/products/:id`; beat plans office-only and transactional; device no longer deducts promotions | `takeover-products-plans`, web typecheck/lint/build, mobile typecheck |
| 7 | `ee925c5` | E2E | `e2e-business-journey.test.js`: the full 15-step journey plus failure scenarios over the real API | 11/11, 3 consecutive runs |
| 8 | `bd0256c` | Performance | `scripts/perf-write-bench.js`; measurements on 10k products / 5k customers / 40k orders / 100k ledger rows | `docs/takeover/evidence/perf-*.txt` |
| 9 | `e5b7ea4` | Security | Deleted accounts refused at login, refresh and on every request (10 s cache); role change forces re-login; deleting a user revokes refresh tokens | `security-authz-matrix.test.js` test 4 |
| 10 | (docs commit) | Docs | The 12 takeover documents in `docs/takeover/`, evidence files, README pointer | — |
| 11 | `7670073` | Promotions | Server promotion engine (line discounts, BOGO free goods into invoice and stock ledger); `/promotions/calculate` uses the engine; device engine fixes | `promotions-server.test.js` (9) |
| 12 | `4368925` | E-invoicing | PINT AE UBL generator, validator, ASP client, status lifecycle, readiness, office screen; company emirate/TRN validation | `einvoicing-pint-ae.test.js` (5) |
| 13 | `491f127` | Spec #16 | Mobile i18n (EN/AR, RTL, language switch) on the main field flows | `mobile-i18n.test.js` (4) |
| 14 | `e344a5a` | Spec #11 | Biometric app lock and 72-hour offline session | `mobile-app-lock.test.js` (7) |
| 15 | `a7c176f` | Spec #12–14 | 30-second foreground sync loop; Bluetooth Classic transport wiring and fixes; card terminal boundary | `mobile-sync-print-pay.test.js` (7) |
| 16 | (this commit) | Spec #17, docs | Store-build config (EAS autoIncrement, iOS locales and export compliance, Face ID string), preflight supports managed builds, SPEC_COVERAGE.md, doc refresh | preflight pass; trial prebuild |
| 17 | (launch group A) | Totals, files, proof | Server-calculated order totals + backfill script; `stored_files` migration and owner-only downloads; `POST /api/deliveries/:id/proof` + Android-safe dialog; photo uploads fixed (shared memory uploader) | `launch-group-a.test.js` (9); full suite 836/838 (2 IPv6-only) |

| 18 | f203283 | Competitor coverage | Surveys and audits, customer assets | `field-execution.test.js` (7) |
| 19 | 8c0cefe | Competitor coverage | Customer/item targets with real achievement, suggested orders | `targets-recommendations.test.js` (4) |
| 20 | 0f16797 | Competitor coverage | Approval codes, field alerts, offline-visit checks, messaging | `field-control.test.js` (7), `mobile-field-control.test.js` (3) |
| 21 | 52b2cc0 | Competitor coverage | Delivery e-signature, share of shelf and expiry, contacts and delivery windows, vouchers | `field-evidence.test.js` (5) |
| 22 | f9d17b4 | Competitor coverage | Invoice PDF and email, SMS/WhatsApp notices, notification log | `notifications.test.js` (4) |
| 23 | 7502c8c, 8296b5d | Competitor coverage | B2B portal; two fixes found by the browser walkthrough | `portal.test.js` (7); headless Chrome walkthrough |
| 24 | (this commit) | Essential gaps | Slab and bundle pricing (server + phone), return thresholds, skip reasons, planned vs actual route, automatic warnings, ERP import | `essential-gaps.test.js` (8), `essential-gaps-mobile.test.js` (2); full suite 883/885 (2 IPv6-only); headless Chrome walkthrough of the new pages |
| 25 | (this commit) | Licensed modules | Signed licence keys (Ed25519), module gate on API paths, sync and pre-sale orders, Licence & Modules page, menus filtered on web and phone, vendor keygen and issue scripts | `licence.test.js` (8), `licence-mobile.test.js` (3); full suite 894/896 (2 IPv6-only); headless Chrome: key refused/installed, menus and page guard |
| 26 | (this commit) | UAE data rules, AI | Notices + acceptance, GPS working-day limit, consent history, data requests, retention job, breach register, data location, e-invoice archive ZIP, signature evidence; AI gateway (no mock, licence + provider + PDPL gate, redaction, call log) with shelf recognition, order from text/photo/PDF, cheque reading; Arabic company-name default repaired | `privacy-ai.test.js` (9, fake provider in Anthropic and OpenAI formats), `privacy-ai-wiring.test.js` (3); full suite 906/908 (2 IPv6-only); headless Chrome walkthrough |
| 27 | (this commit) | Demo data | Sample data set loaded through the real flows (opening stock, van loads, sync sales, invoices, collections, pending return); keep it, or remove exactly what it added by following the foreign keys (real rows keep their record with the link cleared; refused when a real document contains demo lines; unsent ERP exports removed; document numbers given back when safe) | `demo-data.test.js` (6); full suite 912/914 (2 IPv6-only); headless Chrome load → preview → remove |

## How to resume
1. `git log --oneline` and this file give the state. KNOWN_LIMITATIONS.md lists open items by priority.
2. Test database: any local PostgreSQL superuser URL on a non-default port: `TEST_ADMIN_URL=postgresql://postgres:<pw>@localhost:55432/postgres node scripts/run-tests.js` (builds `vansales_test_template` with `prisma migrate deploy` on first use; delete it to rebuild after a new migration).
3. Drift check after any schema change: `DATABASE_URL=<fresh migrated db> node scripts/check-schema-drift.js` must print `0 drift item(s)`.
4. Authorization inventory after adding routes: `node scripts/route-authz-inventory.js --unguarded`.

| 28 | (2026-12-25) | Light theme | Light theme beside the dark one: warm grey background instead of white, deep spruce sidebar with an amber marker for the current page, sun/moon switch in the top bar (remembered per browser, applied before first paint). Shell and dashboard use theme variables; older screens' fixed dark Tailwind colours are mapped for light by `app/theme-light-legacy.css` (generated by `scripts/gen-light-legacy-css.py`) | Headless Chrome on all 60 menu pages in both themes: no crashes, no script errors, no text below 3:1 contrast; toggle persists after reload; Arabic RTL and phone size checked |
