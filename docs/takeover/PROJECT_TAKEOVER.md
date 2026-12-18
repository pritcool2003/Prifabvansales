# PROJECT TAKEOVER — VanSales (PriFab VanSales)

Takeover date: 2026-12-18. Source: `vansalesapp-main.zip` (SHA-256 `5c15f35a0d287dafe1dea08221892ac95c62f3061f8605888136737c74aa7250`), 764 files, no Git history inside the archive.
Baseline commit: `3f5feb5 Baseline: VanSales source as received`. Every later change is a separate, described commit on `main`.

## 1. Architecture discovered (verified from the code, not from earlier reports)

| Layer | Technology | Size |
|---|---|---|
| Back-office web | Next.js 13.5 (app router), React 18, Tailwind, Radix UI | 103 pages under `app/` |
| API | Node.js + Express 4 monolith, Prisma 6.16, PostgreSQL | `server/index.js` (≈3,800 lines) + 31 routers + 38 services; 351 routes |
| Database | PostgreSQL, Prisma schema | 87 models, 7 enums, 19 migrations (18 received + 1 added) |
| Mobile | Expo 54 / React Native, WatermelonDB (SQLite) offline store, sync engine with idempotency keys, ESC/POS printing framework | 25 screen groups |
| Ops | Dockerfiles (web, API), docker-compose with PgBouncer, GitHub Actions (verify, release-gate), backup/restore scripts | |

Key mechanisms: server-authoritative stock ledger (`stockLedgerService`), document series with row-locked numbering, idempotency records keyed by `clientRequestId`, maker-checker approvals, audit log, integration outbox, offline sync push/pull (`/api/sync/*`).

## 2. Existing functionality (verified by tests or code reading)
Master data (products, customers, categories, brands, warehouses, routes, territories, beat plans), inventory (opening balances with maker-checker, GRN, warehouse transfers with partial receipt and shortage resolution, load requests approve/issue, van unload, adjustments, reconciliations, integrity check), sales (orders, invoices from orders, VAT, back-orders, fulfilment allocate/pick/deliver, stock conflicts), finance (collections with allocation, credit/debit notes, PDC lifecycle, receivables statement/aging/reconciliation, opening balances), settlement (end-of-day with cash denominations and stock count), reports, compliance/VAT, mobile offline sync with retry safety, printing framework. Earlier milestones M1–M4.4.5 are documented in `docs/product-audit/` and were preserved.

## 3. Initial baseline (measured on the received code, scratch PostgreSQL 16)
| Check | Result |
|---|---|
| Server test suite (55 files) | 709 / 760 tests passed; real failures: 46 in two VS-PRICING-1 files (feature specified by tests but never implemented); the rest were harness/environment issues (no JWT secret passed to child tests, runner counted 0 tests off a TTY, IPv6 not available here) |
| Fresh install from migrations vs `schema.prisma` | 85 foreign keys missing, 1 extra column, 2 extra indexes, nullability/default differences |
| Web typecheck / lint / mobile typecheck | pass |
| Web production build | failed: Google Fonts fetched at build time (and CI build fails because `NEXT_PUBLIC_API_URL` is not set in the release gate) |
| Authorization probe (every route without a declared role guard, called as SALESMAN/WAREHOUSE/AUDITOR/USER/SUPERVISOR) | ≈60 routes reachable by any logged-in user, including writes to credit notes, discounts, promotions, special prices, brands, vehicles; audit log, live locations and all credit notes readable |

## 4. Critical risks found (all fixed unless stated; details in BUG_FIX_REPORT.md)
1. Customer special prices were rejected on every order path, and the mobile app sent a discount equal to the special-price difference that the server subtracted again (12 × 8.50 stored as 84.00 instead of 102.00).
2. ≈60 routes without role checks; any user could change prices, discounts and financial documents.
3. Deleted users could still sign in and keep their tokens.
4. Fresh installations had no referential integrity for 85 relations.
5. Product create/update always failed (500) and could overwrite stock outside the ledger.
6. Salesmen could add any customer to their own beat plan (wider data access), set credit limits on new customers, and created customers outside their territory.
7. Fake screens: product edit, special pricing, discounts, promotions, journey plans, profile reported success without saving; several pages showed invented data.
8. Mobile printed/shared order totals with promotion discounts the server never applies.
9. Stuck `IN_PROGRESS` idempotency keys blocked a retried mobile operation forever.
10. Docker backend image would run `npx prisma generate` without the pinned CLI (pulls the newest Prisma major); Node 18 (EOL).

## 5. Implementation priorities used
Data integrity → security → business correctness → compatibility → reliability → performance → maintainability → UX (as instructed). Existing APIs and contracts were kept; behaviour changes are listed in COMPLETED_FEATURES.md and pinned by tests.

## 6. Decisions made
- Business rules for special prices were taken from the pre-written VS-PRICING-1 test suite (design rev. 3), not invented.
- Schema drift resolved without data loss: keep `debit_notes.vat_breakdown_json`, keep the two `approved_by_id` indexes, keep DB defaults (schema updated instead); FKs added NOT VALID then validated individually.
- Where a back-end does not exist (multi-currency, route groups, route edit, free-form invoices, self-service profile), the screen now says so instead of showing demo data; no new product scope was invented.
- Promotions are not deducted on the device because the server (by design) refuses field discounts; applying promotions server-side was a business decision (KNOWN_LIMITATIONS.md). Resolved later by commit `7670073`, which applies them on the server.
- No production system, credential or data was accessed; everything ran on a scratch PostgreSQL cluster.

## 7. Environment used for this takeover (sandbox)
Linux, Node 22.23, PostgreSQL 16.15 scratch cluster (port 55432). Prisma's native engines could not be downloaded here (network policy), so tests ran with Prisma's official WebAssembly query compiler and the `@prisma/adapter-pg` driver adapter injected by a harness outside the repository, and migrations were applied with an equivalent SQL runner that records Prisma-compatible checksums. Application code is unchanged by this; production uses the normal native engine. No Docker daemon, Android SDK or physical device was available.
