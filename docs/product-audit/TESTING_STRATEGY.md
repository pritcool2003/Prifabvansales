# Testing Strategy

Existing: smoke scripts (phase1/5/6/7); node:test for security, concurrency, soft-delete, storage. None executed in this audit.

Add:
1. Unit: vatService, promotions (web/mobile parity), commission, stock math.
2. Integration on disposable Postgres: order -> invoice -> collection -> return, idempotent replays, concurrent stock.
3. E2E: Playwright (web), Maestro/Detox (mobile offline scenarios).
4. Security: RBAC matrix over every route, tenant isolation, injection.
5. Performance: k6 on sync, order submit, dashboards.

CI gate: lint, typecheck, tests. A feature is not "production-ready" until its tests pass.

## Status (2026-11-06)
Scratch DB recipe (no Docker): `initdb` + `pg_ctl` from PostgreSQL 18 into a temp dir on port 55432, then `prisma migrate deploy` with DATABASE_URL and DIRECT_URL pointing there. Run `npm run test:receivables`, `npm run test:security`, `node --test server/*.test.js`.
Tested: receivables, PDC, audit attribution, RBAC on new routes, concurrent invoice payment.
Not yet tested: VAT/discount edge cases, returns -> credit note -> stock, load/unload, EOD stock reconciliation, mobile sync of collections on the new schema, browser UI, performance.

## Status after M2
Run all: `node --test server/*.test.js` (8 suites, 58 tests) with DATABASE_URL pointing at the scratch Postgres; `npm run test:inventory`, `npm run test:receivables`.
| Level | Covered | Not covered |
|---|---|---|
| Unit (pure) | allocation planner (M1) | stock maths helpers are exercised only through the DB |
| Integration (DB) | receivables 14, inventory 23, existing 21 | volume/performance, long-running soak |
| HTTP | M1: 17 checks, M2: 41 checks (scripts kept outside the repo in the session scratchpad; to be promoted into `scripts/`) | full UI paths |
| Mobile | `tsc` only | emulator/device runs, offline-sync of stock, printing |
| Web | `tsc` + lint | browser tests of warehouse page and return inspection |

## Status after M3
79 node tests across 9 suites plus 5 smoke scripts. HTTP checks: M1 17, M2 41, M3 37 (scripts in the session scratchpad, not yet in the repo). Browser: the fulfilment workflow was driven through the real UI; mobile: native build installed and launched on an Android emulator, but no scenario could be executed (startup error + unresponsive emulator), so mobile offline behaviour is verified only through server-side sync tests. Not covered: volume/performance, multi-device concurrency, printing.

## Added in M4
- server/vat.test.js, equivalence scripts (server/scripts/*-equivalence.js), load scripts (server/scripts/perf-*.js, scratch perf DB only), emulator harness (mobile-app/src/screens/dev/DevOfflineTestScreen.tsx, dev builds only). Browser checks were manual via the in-app browser and are not automated.

## Added in M4.1
- server/m41.test.js (statement, outstanding, supervisor policy via inventory.test.js, transfers, back-orders, scope); scripts/outstanding-equivalence.js. Browser flows are still manual (in-app browser); the signed-release emulator checks are manual.

## M4.2 additions
Run server tests serially: `node --test --test-concurrency=1 server/*.test.js` (101 tests). Load/concurrency scenarios: `server/scripts/m42-concurrency.js` against a scratch performance database only. Restore drill: `scripts/backup-postgres.js`, `restore-postgres.js`, `verify-restore.js`. Screen-level mistakes (D1) are not caught by API tests; every priority mobile workflow needs a hand or UI-automation run before release.

## M4.2.1 additions
Server tests now run with **one database per test file** (`npm run test:server`, `scripts/run-tests.js`; serial option `npm run test:server:serial`). The shared-database parallel run is unsupported: `m3` and `m41` race on the global `inventory.allocation` setting (demonstrated 3/3 failing shared-concurrent, 3/3 passing shared-serial, 4/4 passing isolated-parallel). Instructions and evidence: `M4_2_1_TEST_ISOLATION.md`. New suite `server/m421.test.js` (15 tests: identity helpers, picker guards, reconciliation deletion, logout/session/Sync Center source guards, backup credential handling). 116 tests in 14 files pass. Mobile screens still have no UI-test runner: mobile behaviour is verified by hand on the emulator (`M4_2_1_MOBILE_REGRESSION_MATRIX.md`).

## M4.3C additions
- `server/launch-safety.test.js` (6 tests) starts the REAL API as a child process in every launch mode (repository root, `server/`, production layout with compiled side-car JS, forced wrong ts-node configuration) against the per-file isolated database, and checks over HTTP and by an independent database read that a reconciliation with two items and a settlement keep their items. It also unit-tests the startup guard and proves that the Map/Set canary fails when recompiled to ES5. It must be part of the server suite (`npm run test:server`); the file can be pointed at another launcher with `M43C_SERVER_ENTRY=<file in server/>` to prove a test fails without a fix.
- Server suite is now 15 files / 122 tests. Run it on a scratch cluster addressed as `127.0.0.1` (IPv4-only Docker containers otherwise add about 2 s per connection on Windows and concurrency tests fail with `P2028`).
- Known intermittent failure: `server/m3.test.js` (document-series seeding race, pre-existing, section 8 of the M4.3C report). A red `m3` with all 21 tests failing in under a second is this race: rerun before investigating.
- Not covered: `nodemon` launch, the real Docker image build, non-Windows hosts, UI.

## M4.3D additions
- `server/db-init.test.js` (12 tests) covers database initialization: repeated and simultaneous initialization from independent starters (25 rounds x 6), racing with test setup, preservation of existing document series and company settings, creation of missing defaults, visible failure and retry, and API readiness (a real server with a healthy database and with an empty one, plus the `/ready` 503 branch).
- **Rule for tests that touch document series:** start `test.before` with `await db.initializeData();` before seeding any series that overlaps the defaults (SO, SI, RC, CN, DN, EXP, PO, SET, APR). Seven files do this now. The earlier known intermittent failure of `m3.test.js` is resolved by this rule plus the conflict-safe initialization.
- Reliability evidence required for startup/seeding changes: at least 10 consecutive runs of the affected file and 5 consecutive full-suite runs. Current state: `m3` 10 of 10, full suite 5 of 5 (16 files, 134 tests).
- Suite size is now 16 files / 134 tests. Run it on a scratch cluster addressed as `127.0.0.1`.
- Not covered: the Next.js half of `npm run dev`, a real Docker image build, `inventoryService.nextNumber()` first-use concurrency.

## M4.3E additions
- `server/series-first-use.test.js` (12 tests) covers first-use provisioning of document series under concurrency (30 simultaneous first uses x 10 rounds, 50-way mixed types and branches, rollback under concurrency with exact-number assertions), preservation of customised and retired series, error propagation, real GRN and load-request documents through the services, and 40 simultaneous HTTP requests against a real API process.
- **Fixture rule:** a test that wants a "first use" of GRN or LR must delete the documents (GRNs, load requests) together with the series, because document numbers are unique; resetting only the series makes the restarted numbering collide with existing documents (`grn_number` unique violation), which is a fixture error, not a product defect.
- Evidence standard used for concurrency fixes: measure the defect first with the same harness (120 of 300 transactions failing), prove the new tests fail on the original code (7 of 12), then 10 consecutive runs of the file and 5 consecutive full-suite runs.
- Suite size: 17 files / 146 tests. Not covered: end-to-end warehouse transfer and opening balance documents under concurrency, `ST`/`CUST` provisioning, real Docker build.

## M4.3F additions
- `server/test-api.js` is the shared helper for tests that need the real API (starts `node index.js` from `server/` against the per-file database; `caller`, `login`).
- New suites: `wt-numbering` (warehouse transfers: first use, rollback, dispatch/receive exactly once), `ob-numbering` (opening balances: first use, rollback, maker-checker, posting once, cross-document race), `return-numbering` (returns and the sync idempotency path, plus the shared idempotency service), `seed-series` (ST/CUST seeding and the customer-code flow). Suite size: 21 files / 174 tests.
- Techniques worth reusing: inject a failure after the document exists by temporarily replacing `auditService.record` (every second call throws) and assert exactly the committed numbers `1..n`, no orphan lines and a rolled-back counter; prove a test can fail by running it against the original files (backups), then restoring the fixed ones and verifying hashes; concurrency tests assert outcomes callers see, not log text.
- API conventions for assertions: successful POSTs answer 201, unauthenticated POSTs 403 (CSRF guard), the sync push answers 207 if any operation failed or must be retried.
- Evidence standard met: 5 consecutive full-suite runs; the affected files passed 9 of 10 and then 20 of 20 consecutive runs, the single failure coinciding with a machine stall (diagnostics added to the HTTP and rollback assertions so a recurrence names its cause).
- Real Docker build and container run are now part of the verification (see `DATA_OPERATIONS.md`). Not covered: `docker compose`/PgBouncer, OB ALIGN mode, partial-receipt transfers, return approval flows, mobile.

## M4.3G additions
- `server/numbering-closure.test.js` (10 tests) covers CUST and ST end to end and contains the **route-shadowing guard**: it walks `app._router` (mounted routers with their prefixes) and fails when an earlier `:param` route shadows a later literal route of the same method; the detector is itself tested on the historical defect shape and was shown to fail against the pre-fix `index.js`.
- The same file can run against a **restored copy of the real database** (`DATABASE_URL=<copy> node --test server/numbering-closure.test.js`): it seeds ST/CUST idempotently and uses only relative expectations, so it works on a pristine copy and on a template clone.
- Current suite: 22 files / 184 tests; evidence standard met in M4.3G: full suite 5 of 5 consecutive, focused file 10 of 10, typechecks pass.
- Known coverage gaps (classified in the closure report): OB `ALIGN`, partial-receipt warehouse transfers, return approval/inspection/restock, Docker Compose with PgBouncer, non-Windows hosts, linux/arm64 images. One earlier unexplained failure of the affected-files loop remains open; the HTTP and rollback assertions now print their cause.

## M4.4 Phase 0 additions (planning only, no test code written yet)
- Current state: 22 server files / 184 tests; **no browser test runner and no mobile UI test runner exist**; mobile has typechecks and two framework smoke scripts only. No physical-device validation exists and none may be claimed.
- Planned server suites (M4.4.1): return approve -> credit note -> inspect -> restock; partial-receipt warehouse transfers (partial, cumulative, over-receipt 409, resolve, replay); OB `ALIGN` (admin only, concurrency with the advisory lock, NEW_ONLY contrast); PDC lifecycle over HTTP; credit/debit note status and apply; the `PUT /api/collections/:id` contract (status ignored, refNo not overwritten).
- Planned client coverage: web typecheck plus (if approved, decision D4) Playwright for collections, returns, credit notes, warehouse receive; mobile typecheck, sync-engine replay tests for collections/returns/transfer receipts, and an emulator checklist labelled as emulator evidence only.
- Evidence standard unchanged: affected files 10 of 10 consecutive, full suite 5 of 5, typechecks pass; tests that fail are never skipped or downgraded; new tests must be shown to fail on the defect they target.
- See `M4_4_WORKFLOW_GAP_ASSESSMENT.md` and `M4_4_IMPLEMENTATION_ROADMAP.md`.

## M4.4.1 additions (server contract tests)
- Six new files, 62 tests: `m441-returns-credit` (13), `m441-wt-partial` (11), `m441-ob-align` (9), `m441-pdc` (14), `m441-notes` (8), `m441-collection-put` (7), plus the helper `server/m441-helpers.js`. Suite size: **28 files / 246 tests**.
- Technique: real API process per file against its own scratch database; assertions on HTTP status AND on database state (balances through `/api/receivables/customers/:id/balance`, ledger rows, stock buckets); concurrency tests (N simultaneous identical requests, exactly one effect); full transition matrix for PDC; conservation checks for transfers.
- D5 rule verified: only `Approved` credit/debit notes affect the customer balance; applying a note moves value between buckets and never changes the net.
- Evidence standard met: each new file 10 of 10, full suite 5 of 5 (246/246), typechecks and lint pass, mutation checks for seven behaviours on an isolated copy (`server_mut`, fresh copy per mutation, source hashes verified unchanged). Pitfall found: in PowerShell variable names are case-insensitive and `h` is an alias, so helper scripts must not use `$m`/`$M` or a function named `H`.
- Test-writing notes: the credit-note status route returns no error `code` (assert the message); audit rows use `diffJson` and `ts`; PDC deposit requires the due date to have arrived (`PDC_NOT_DUE`); every successful inventory POST answers 201.
- Not covered: OB ALIGN for VAN, batch/expiry transfers, credit-note allocation reversal, browser and mobile UI (Playwright and the emulator checklist come in later sub-milestones), PgBouncer/Compose, non-Windows hosts.
- Details: `M4_4_1_SERVER_CONTRACT_TEST_REPORT.md`.

## M4.4.2 additions (mobile collections, decision D1)
- `server/m442-mobile-collections.test.js` (9 tests): part A = **static source guards** over `mobile-app/src` (the app still has no UI test runner; this is not UI automation), part B = real-API checks that the removed Verify/Deposit requests are refused without side effects and that the supported mobile flow (sync push create, idempotent replay) works. Suite: **29 files / 255 tests**.
- Pattern for guarding mobile code without a UI runner: read the source, strip comments, assert on forbidden requests/labels and on the surviving read-only requests; run the guard against a copy of the original source (env override) to prove it fails there.
- Evidence: new file + `m441-collection-put` 10 of 10; full suite 5 of 5 (255/255); mobile and server typechecks pass. Web typecheck not run (no web change).
- Manual emulator checklist for the Collections screen: `M4_2_1_MOBILE_REGRESSION_MATRIX.md` section 6 (NOT EXECUTED). No emulator or device result is claimed.
- Details: `M4_4_2_MOBILE_COLLECTIONS_REPORT.md`.

## M4.4.3 additions (return -> credit note web workflow; first automated browser tests)
- New server files: `m443-return-credit-web-contract.test.js` (7, HTTP contract for the S1-S3 read model and the chain the web drives) and `m443-web-guards.test.js` (8, **static** source guards, including parity of the web's role hints with the server permission matrix). Suite: **31 files / 270 tests**.
- **Playwright is now installed** (`@playwright/test` 1.65.1, Chromium 159.0.8154.6; browser cache ~744 MB outside the repository). `playwright.config.js`, `e2e/harness/*` and `e2e/returns-credit-notes.spec.js` (8 specs). Run with `TEST_ADMIN_URL=<scratch superuser url> npx playwright test`. The harness creates a throw-away database `vansales_e2e_<id>` from the migrated template, starts the API on 3101 and Next on 3100 (own build folder `.next-e2e`, same `JWT_SECRET` for both), seeds deterministic scenarios and random user passwords, logs in once per role through the UI, and tears everything down (only processes and the database it created).
- Rules learned: (1) the Next.js middleware verifies the session with `JWT_SECRET`, so the web test process needs the API's secret; (2) the login endpoint is rate limited, so tests must cache API tokens; (3) use real Playwright interactions for user behaviour (a synthetic `dispatchEvent` is not evidence of a user click); prove financial effects in the scratch database (counts of credit notes, allocations, audit entries, exact amounts), not only on screen; (4) a double click lands wherever the next element is: assert "at most one dialog, one request, one effect", not a specific UI reaction; (5) never assume a multi-file run executed every file: the runner must enumerate files, check each file's test count and use the real exit code; (6) `next dev` with another `distDir` adds that folder to `tsconfig.json` `include`: check and restore it.
- Evidence standard met: affected files 10 of 10 (52/52), full suite 5 of 5 (270/270), browser 10 of 10 (8/8), typechecks and lint pass, frozen-source hashes identical before and after, all earlier failed runs preserved. Evidence folder: `D:\vsNG1\backups\m443-20261120\evidence`.
- Not covered: manual browser testing, other browsers, production build, mobile emulator/device, and the static guards were not shown failing on the original code.
- Details: `M4_4_3_IMPLEMENTATION_REPORT.md`.

## M4.4.4 additions (warehouse transfer partial receipt and shortage resolution, web)
- New server files: `m444-transfer-web-contract.test.js` (9, HTTP contract for the read model T1/T2, read guards, `outstandingQty` through the lifecycle, batch-split rows, zero receipt then RETURN_TO_SOURCE, audit records, permissions, receive semantics; **failed 5 of 9 on the unmodified server**, passes 9/9) and `m444-web-guards.test.js` (10, **static** source guards plus a unit test of `validateReceiptTarget`; includes the stale-load guard added after browser run 9 failed).
- New browser spec `e2e/warehouse-transfers.spec.js` (10 specs: B1-B9 and batch-split rows) using real clicks and key presses; every spec asserts transfer status, received quantities, `warehouse_stocks`, `stock_ledger` and `audit_log` in the scratch database (`e2e/helpers.js`, psql restricted to `vansales_e2e_*`). Seed gained `warehouse` and `auditor` users, a second product and transfer scenarios built through the real services.
- Rule learned: under `next dev` (React strict mode) the mount effect runs twice, so a late second load can reset typed inputs; only the latest started load may apply its result. The first loop failed on this (browser run 9 of 10) and was restarted from zero.
- Evidence standard met after the restart: affected 10 of 10 (68/68), full suite 5 of 5 (289/289, 33 files), browser 10 of 10 (18/18) with `tsconfig.json` sha unchanged around each run, typechecks (web, server, mobile) and lint pass. The failed first attempt is preserved.
- Not covered: manual browser, other browsers, production build, mobile (unchanged), emulator/device, accounting posting for WRITE_OFF (none exists).
- Details: `M4_4_4_IMPLEMENTATION_REPORT.md`.

## M4.4.5A additions (contract and offline-safety tests for mobile collections; tests only)
- New `server/m445a-collection-sync-contract.test.js` (31, real API on a per-file scratch database, asserts rows, invoice status, audit, outbox, balance): multi-invoice, partial, auto-allocate, on-account through `/api/sync/push`; 16 rejection cases that change nothing; replay, key reuse, in-progress and failed keys; mobile request shape. New `server/m445a-mobile-collection-guards.test.js` (11, static, executes the real classifier code extracted from `syncEngine.ts`).
- Tests labelled BASELINE pin current behaviour that M4.4.5B/C/D change on purpose; update them in the same change.
- Evidence: affected 10 of 10 (86/86), full suite 5 of 5 (35 files, 331/331), typechecks pass; first run failed 2 of 30 on wrong test assumptions (preserved). Not run: emulator/device, mutation testing of the server, web suites (no web change).
- Details: `M4_4_5A_TEST_REPORT.md`.

## M4.4.5B additions (safe single-invoice entry and sync safety, mobile)
- New `server/m445b-mobile-entry-guards.test.js` (20): executes `mobile-app/src/services/collectionEntry.ts` and the classifier and message code of `syncEngine.ts` (transpiled), plus static guards on the creation screen. New `server/m445b-collection-entry-safety.test.js` (7): real API on scratch databases (statement contract, stale cache refused by the server, exact storage of client-accepted amounts, in-progress retry with the same key and payload).
- Two M4.4.5A baseline tests were updated on purpose (creation screen, D-A1); the change and its mutation checks are in `M4_4_5B_IMPLEMENTATION_REPORT.md`.
- **Test execution boundary**: any test that imports database fixtures or application modules runs only through `scripts/run-tests.js`; direct `node --test` is only for verified static files. The reliability runner now starts with an isolation probe (host, port, database name and `current_database()` of a runner child) and gates the file count.
- Evidence: affected 10 of 10 (8 files, 113/113), full suite 5 of 5 (37 files, 358/358), mobile/server/web typechecks and lint pass. Not run: emulator/device (checklist section 7 of the mobile regression matrix, all NOT RUN).

## M4.4.5B access-control correction (statement, ledger, cache, queue ownership)
- New `server/m445b-access-scope.test.js` (12, real API on scratch databases): a salesman gets only own open invoices, other salesmen's invoices only as an anonymous count and amount, own receipts only, a whitelisted ledger, no internal fields at any nesting level; balance and aging stay customer-wide; ADMIN and ACCOUNTANT keep full access; SUPERVISOR, AUDITOR, WAREHOUSE denied; territory and the stricter beat-plan rule; identifier and query tampering; collection creation and idempotency intact. New `server/m445b-access-mobile.test.js` (13, static file, executes `statementCache.ts` and `queueOwnership.ts`): cache isolation between accounts, no cache after 401/403/404, logout and account-switch clearing, account A's queued work never sent as account B.
- `m445b-collection-entry-safety` E4 was updated on purpose (the colleague's invoice used to be listed; it is now only counted anonymously).
- Evidence: affected 10 of 10 (11 files, 145/145), full suite 5 of 5 (39 files, 383/383), mobile/server/web typechecks and lint pass. Failing-first: 9 of 12 database tests fail on the original server code; the original cache code served account A's statement to account B after 404, 403 and offline. Not run: emulator/device.
- Details: `M4_4_5B_ACCESS_CONTROL_IMPLEMENTATION_REPORT.md`.

## M4.4.5B-S1 additions (sync lifecycle hardening)
- New `server/m445s1-sync-lifecycle.test.js` (29, static file, no database imports): executes `sessionBinding.ts`, `syncLifecycle.ts`, `atomicQueue.ts` and the submission verdict in `queueOwnership.ts` with controlled promises and fakes (no real clocks), and guards the wiring in `api.ts`, `syncEngine.ts`, `AuthContext.tsx`, the callers and repositories. One A guard assertion was updated on purpose (the collection is now queued by `queueWithRecords`).
- Evidence: affected 10 of 10 (14 files, 202), full suite 5 of 5 (40 files, 412), mobile/server/web typechecks and lint pass. Failing-first: 28 of 29 failed on the original code. Mutation checks: 11 of 11 breakages detected. Not run: emulator/device, WatermelonDB runtime behaviour of the batch (the atomicity relies on `database.batch`, guarded statically).
- Details: `M4_4_5B_S1_IMPLEMENTATION_REPORT.md`.
