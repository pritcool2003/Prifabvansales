# Development Changelog

- 2026-11-06: Stages 1-4 (discovery, research, assessment, roadmap) performed. No source code modified. Added docs/product-audit/*.

## Milestone M1 - Receivables, PDC lifecycle, audit foundation (2026-11-06)
Backups: full pre-change source `D:\vsNG1\backups\baseline-20261106\project-src.tar`; modified files copied to `D:\vsNG1\backups\m1-20261106\`. No git (per instruction).
Test environment: throwaway Postgres 18 instance (own data dir, port 55432, DB `vansales_test`) from the installed binaries. The user's local Postgres (5432) and the docker DB were NOT touched (the `.env` credentials did not authenticate there; no further attempts made).

### Implemented
- `server/services/auditService.js` (new): awaited, transaction-aware audit writer with correct `userId`.
- `server/services/receivables.js` (new): integer-fils money math, FIFO/explicit allocation planner, invoice paid/outstanding including on-account allocations, status refresh, customer balance (invoices - on-account credit - approved credit notes + approved debit notes; PDC in hand reported separately).
- `server/services/collectionService.js` (rewritten, same `createCollection` contract): multi-invoice allocation, partial payments, on-account receipts, `applyOnAccount`, `reverseCollection`; row-level `FOR UPDATE` locks on invoices (old code computed outstanding outside the transaction, so concurrent payments could overpay); BANK_TRANSFER no longer coerced to UPI; post-dated cheques refused as immediate collections (`PDC_REQUIRED`).
- `server/services/pdcService.js` (new): PENDING -> DEPOSITED -> REALIZED / BOUNCED / CANCELLED with enforced transitions, no deposit before due date, duplicate-cheque guard; realization posts CHEQUE receipts clipped to current outstanding (remainder on account); bounce after realization reverses receipts and reopens invoices (blocked if already in a settled EOD session).
- `server/routes/receivables.js` (new): `/api/pdcs` (+ `/:id/deposit|realize|bounce|cancel`), `/api/receivables/collections/:id/apply|reverse`, `/api/receivables/customers/:id/balance`.
- `server/index.js`: routers mounted; duplicate unreachable `POST /api/collections` handler removed; `PUT /api/collections/:id` can no longer change amount/method (409) and edits are audited; legacy `PATCH /api/collections/pdc/:id/clear` stub returns 410; legacy `POST /api/credit/pdc` now permission-checked and routed through `pdcService` (was open to any authenticated role); aging report allocation-aware.
- Allocation-aware outstanding also in `operationalReportService`, `syncConflictService`, `routes/mobile.js`; `integrationService` gained COLLECTION_REVERSED and PDC_STATUS_CHANGED event types.
- `permissionMatrix.js`: ACCOUNTANT granted `collection:create` (back-office cashiers could not record receipts/PDCs).
- Web: PDC tracker rebuilt on the lifecycle; collection form sends future-dated cheques to `/api/pdcs`, shows server error text, fixed `totalAmount` (undefined) to `grandTotal` prefill.
- `package.json`: `test:receivables`.

### Database changes (additive migration `20261106100000_receivables_pdc_lifecycle`)
`CollectionMethod += BANK_TRANSFER`; `collections.invoice_id` NOT NULL removed; `collections.pdc_id` (+FK, index); `pdcs` +12 columns + unique/indexes; new table `collection_allocations` (amount > 0 CHECK). No data dropped or rewritten. **Applied to the scratch DB only.** Real DBs need `pg_dump` then `prisma migrate deploy` after your approval.

### Tests executed (scratch DB)
- New `server/receivables.test.js`: 14/14 pass (allocation math, partial/full pay, overpay, 3-way concurrent pay, PDC_REQUIRED, FIFO + on-account + apply, reversal + audit attribution, PDC lifecycle, bounce reversal, clipped realization, cancel).
- Existing node tests: security-regression 12, middleware-jwt 2, stock-concurrency 1, series-concurrency 4, series-continuity 1, soft-delete 1: all pass (no regressions).
- Smoke scripts phase1, phase1-field, phase5, phase6, phase7: pass (mostly static contract checks).
- `tsc --noEmit` (web) and `next lint` on changed pages: clean.
- Live HTTP check against a running server: 17/17 (401/403 matrix by role, idempotent replay, immutability, balance endpoint, PDC end to end, audit attribution). The first run exposed the ACCOUNTANT permission gap, fixed and re-run.
- NOT run: mobile typecheck/tests, browser test of the new PDC page, `next build`.

### Outstanding
- Audit coverage still missing for orders, invoices, returns, stock ledger, transfers, settlements, credit/debit notes.
- Cheque no./transfer reference not enforced (mobile does not capture it).
- Web collection form is still single-invoice; no UI yet for on-account application, reversal, customer balance (API ready). Mobile unchanged and still works via the legacy contract.
- Per-invoice credit-note application and cheque-bounce credit hold not implemented; bounce charges recorded but not invoiced.
- `GET /api/collections` for salesmen filters via invoice, so on-account receipts are invisible to them.
- Migration drift DB-10 unresolved (needs approval).

## Milestone M2 - Inventory and stock integrity (2026-11-06)
Details: see INVENTORY_AUDIT.md. Backups: `D:\vsNG1\backups\m2-20261106\` (server before M2, schema, mobile files, original web warehouse and return-detail pages; the original warehouse page was recovered from the baseline tar because it was overwritten before being copied).
Test environment: the same throwaway Postgres on port 55432. The user's own databases were not touched.

### Implemented
- `services/stockLedgerService.js` rewritten (same exports plus new ones): atomic conditional decrements for product master / warehouse / van, per-movement idempotency key (unique), canonical from/to locations, FEFO issue that never issues expired batches, race-safe reversal (claim + no reversing sales), `postAdjustment`, `unloadVanStock`, `reverseOrderSale`, ledger-derived reconciliation (create/approve/reject), `verifyInventoryIntegrity`.
- `services/inventoryService.js` (new): GRN, warehouse/van adjustments, load request request->approve->issue, warehouse transfer create/approve/dispatch/receive/resolve, van transfer create/decide/complete, van unload, sales-return approve (credit note) and inspect (restock by bucket).
- `routes/inventory.js` (new, `/api/inventory`), `routes/warehouse.js` (authz + lifecycle mapping), `routes/vanTransfers.js` (authz, approval required, single completion, response fix), `routes/purchaseOrders.js` (authz), `routes/stockLedger.js` (error codes, reject endpoint).
- `index.js`: legacy load-request endpoints, `POST /api/van-stock`, return status endpoints and `PUT /api/orders/:id` now go through the services; `PUT /api/load-requests/:id/status` restricted by role and state.
- `orderService`: `cancelOrder` (restores van stock, blocked when invoiced), `confirmOrder` row lock.
- `returnService`: fixed broken create (`salePrice`, `invoiceNumber`, `order.items`), invoice/customer validation, over-return cap, RT numbering. `routes/sync.js`: returns no longer consume credit-note numbers.
- Web: Warehouse page rebuilt (working URLs, batch/expiry/status columns, add warehouse, receive stock via GRN, create/approve/dispatch/receive transfers, AED); return detail page gained the inspection panel.
- Mobile: Load Planning now posts to `/inventory/load-requests`; Returns screen no longer offers a "Process" button that the server refuses.

### Database changes (scratch DB only; real DBs need pg_dump + approval)
Migration `20261106140000_inventory_integrity`: ledger `idempotency_key` (unique), `from_location`, `to_location` (+indexes); `warehouse_stocks` + `batch_key`, `batch_number`, `expiry_date`, `stock_status`, unique index replaced by `(warehouse, product, batch_key, stock_status)`; `NOT VALID` non-negative CHECKs on `warehouse_stocks.quantity` and `products.stock_quantity`; `stock_transfers`/`items` lifecycle columns; `purchase_order_items.received_qty`; `load_requests`/items approval+issue columns; `sales_returns`/`return_items` inspection columns; `stock_reconciliation(_items)` flow columns; new tables `grns`, `grn_items`.
Migration `20261106150000_ledger_sequence`: `stock_ledger.seq SERIAL` (rewrites the table; numbers existing rows) + `stock_reconciliations.period_end_seq`.
Nothing dropped. The only structural replacement is the unique index on `warehouse_stocks` (data untouched).

### Tests executed (scratch DB)
- New `server/inventory.test.js`: 23/23 pass, 3 consecutive runs (GRN and PO receiving, duplicate movement, atomic rollback, concurrent deductions, FEFO/expired, load-request lifecycle and concurrent issue, warehouse transfer full/partial/write-off/rollback/concurrency, van transfer, sales idempotency + concurrent confirm + cancel, returns approve/inspect, unload, adjustments, reversal, manual-movement guards, reconciliation incl. identity and no double approval, completeness check, integrity detector).
- Regression: receivables 14, security-regression 12, middleware-jwt 2, stock-concurrency 1, series-concurrency 4, series-continuity 1, soft-delete 1: all pass. Smoke scripts (5): pass. Web `tsc` clean; mobile `tsc` clean; `next lint` clean on changed pages (one pre-existing hook warning on the return page).
- Live HTTP check: 41/41 (role matrix, GRN replay, load request flow incl. legacy endpoints, warehouse transfer partial receipt + resolve, order sale/cancel, unload, reconciliation approve, integrity).
- Defects found by the tests themselves and fixed: first-reconciliation opening balance, NULL-unsafe `NOT` filter, clock-based windows replaced by a ledger sequence, un-batched unload.
- NOT run: mobile app on device/emulator, offline-sync soak, browser test of the new web screens, `next build`, volume/performance tests.

### Outstanding
See INVENTORY_AUDIT.md section 5.

## Milestone M3 - Financial completion, reconciliation, operational integration (2026-11-06)
Backups: `D:\vsNG1\backups\m3-20261106\` (server before M3, schema, web `app/`, mobile `src/`, and the individual files changed in place). Test DB: the throwaway Postgres on port 55432 only.

### Implemented
- **M3.1 warehouse allocation and fulfilment.** `settingsService` (strategy TERRITORY_DEFAULT / MOST_STOCK / PRIORITY_LIST / MANUAL, split, partial, auto-allocate, invoice-at-delivery, override roles; admin-only to change, audited). `fulfillmentService`: approve -> allocate (reservation, `reserved_qty`) -> pick -> deliver (stock leaves exactly once by consuming the reservation) -> invoice; release/cancel; dispatcher override needs an authorised role and a reason; overrides and allocations audited with the strategy default. Orders carry `order_type` (VAN_SALE / PRE_SALE / OFFICE): van sales still use van stock at confirmation; office and pre-sales never deduct before delivery. Reservations are respected by van loads, transfers and adjustments.
- **M3.2 end-of-day settlement.** Expected cash and collection totals come from the receipts table (client overrides ignored; on-account receipts now included via `collections.received_by_id`; BANK_TRANSFER counted as digital). Stock: the device reports only the physical count (good / damaged / expired per product and batch); opening, loaded, sold, returned, transfers, unloads, expected closing, variance, missing and excess are derived from the ledger through a linked PENDING reconciliation. Supervisor / accountant / admin approval (not your own) posts the adjustments and moves damaged / expired units to the warehouse buckets, in one transaction, under a row lock: a settlement completes once. Re-count after rejection replaces the pending reconciliation. All steps audited.
- **M3.3 opening balances.** `openingBalanceService`: warehouse or van documents with product, batch, expiry, status (saleable / damaged / expired), unit cost and total value, mandatory reference, CSV import with line-level validation, maker-checker approval, NEW_ONLY (location must be empty) or ALIGN (admin, posts the difference), identifiable `OPENING_BALANCE` ledger entries keyed `OPENING:<doc>:<line>`; idempotent. Template: `GET /api/inventory/opening-balances/template` and `docs/templates/opening_balance_template.csv`.
- **M3.4 financial.** `vatService`: exact half-up rounding, invoice-level discount shared pro rata before VAT (largest remainder, sums exactly), inclusive and exclusive, per-line VAT. `invoiceService`: one discount-aware invoice per order for delivered quantities (the old creation ignored item discounts). `noteLifecycleService`: credit/debit note state machine; approving a credit note settles the original invoice automatically (capped at its balance), the rest stays as customer credit and can be applied to other invoices; cancelling an applied note is refused. Debit notes are receivables collectable by applying on-account receipts. Bounced cheque charges create an approved debit note (no VAT: disbursement recovery) linked to the PDC. `receivables.getCustomerBalance` and `reconcileCustomers` (invoice status vs settlement, over-applied receipts and notes). Sales return -> credit note -> approval -> inspection keeps AR and stock consistent (tested).
- **M3.5 mobile.** Offline stock operations: `stockOps` service, Van Unload and Stock Count screens, End Day now uses a structured count list instead of the free-text productId box, queue entities `van_unloads` and `van_stock_counts` (server entities `vanUnloads`, `stockCounts`, `transferReceipts`, all idempotent). See the mobile result below.
- **M3.6 web.** New screens: Order Fulfilment (with allocation rules, territory warehouse), Goods Receipts, Van Unload, Stock Reconciliation, Opening Balances, Stock Ledger (with integrity check); Load Requests rebuilt (approve with editable approved quantity, then issue from a warehouse); Warehouse page from M2. API client now keeps `code` and `details` of server errors so forms can show line-level problems. AED used on the new screens only; no global currency change.
- **Sync / API**: new `/api/inventory` endpoints (settings, territories, order approve/allocate/pick/deliver/release, fulfilments queue, opening balances), `/api/receivables/credit-notes/:id/apply`, `/api/receivables/reconciliation`.
- **Other fixes**: `collection_allocations` may target debit notes; settlements visible to supervisors; `warehouse` split/most-stock scoring now one query instead of one per warehouse.

### Database changes (scratch DB only; migration `20261106170000_m3_fulfillment_openings_finance`)
New: `system_settings`, `order_fulfillments`, `order_fulfillment_lines`, `credit_note_allocations`, `opening_balances`, `opening_balance_lines`. Added columns: `territories.default_warehouse_id`, `warehouse_stocks.reserved_qty` (+ NOT VALID CHECK 0 <= reserved <= quantity), `orders.order_type / warehouse_id / invoice_discount` (default `VAN_SALE`, so existing orders and mobile behaviour are unchanged), `collections.received_by_id`, `collection_allocations.debit_note_id` (+ `invoice_id` nullable, CHECK one target present), `pdcs.bounce_debit_note_id`, `stock_reconciliations.warehouse_id`, `stock_reconciliation_items.damaged_count / expired_count`, `end_of_day_settlements.stock_reconciliation_id`, `settlement_inventory_items.damaged_count / expired_count / missing_qty / excess_qty`. Nothing dropped. Behaviour change to note: orders created by an admin without a salesman are now OFFICE orders (warehouse fulfilment); salesman-created orders stay VAN_SALE unless the app sends `order_type: PRE_SALE`.

### Tests (scratch DB)
- New `server/m3.test.js`: 21/21, run three times (office/pre-sales/van fulfilment, override, strategies, split, partial, concurrent allocation and delivery, cancel/release, invoice-first short delivery, settlement incl. ignoring client numbers and double approval, re-count, opening balances, VAT and discounts, invoice from order, credit note allocation, return -> credit note -> inspection, bounce charges and debit notes, reconciliation detector).
- All node suites: 79 tests (security 12, JWT 2, stock concurrency 1, series 4+1, soft-delete 1, receivables 14, inventory 23, M3 21): pass. Smoke scripts (5): pass. Web and mobile `tsc` clean; `next lint` clean on new pages.
- Two transient failures appeared once under heavy machine load (the Gradle build and emulator were running): `series-concurrency` and one M3 test hit Prisma's 5 s transaction timeout; both passed on re-run, and the M3 one led to the one-query optimisation above.
- Live HTTP check: 37 checks, all pass (settings/roles, office order lifecycle incl. 5 AED invoice discount -> 95.00 + 4.75 VAT = 99.75, opening balance flow, credit note over the legacy status route, reconciliation endpoint, offline sync push of unload and stock count with replay, integrity). One of the 37 is weak by construction (settlement accepts 201 or 409); settlement is covered by the integration test instead.
- **Web UI (real browser, scratch backend):** logged in, ran the Order Fulfilment workflow through the buttons (approve and reserve -> picked -> confirm delivery) and verified the database (order and fulfilment DELIVERED, invoice AED 504.00, stock 160 with 0 reserved); opened Stock Ledger (rows and the integrity check, which correctly flagged rows that earlier tests tampered with on purpose), Opening Balances (form validation messages), GRN, Reconciliation, Van Unload and Load Requests (approve button). Not exercised in the browser: GRN posting, unload, reconciliation create/approve, opening-balance create/approve (API-tested only); Radix select dropdowns were not driven.
- **Mobile (Android emulator, WHPX-accelerated):** native debug build succeeded (34 min) and the APK installed and launched; Metro bundled 1668 modules. The app then showed an uncaught JavaScript error at startup ("Cannot assign to read-only property 'NONE'", from React Native's Event constants under Hermes, which the project's `patch-react-native-event.js` targets) and the emulator became unresponsive (launcher ANR), so **no screen could be driven: the new Unload / Stock Count screens and the offline queue were NOT exercised on a device.** Mobile status is therefore: typecheck clean + server-side sync entities tested over HTTP (including replay), device validation pending.

### Outstanding
See PRODUCT_GAP_ANALYSIS.md update and MIGRATION_DRIFT_REPORT.md.

## M4 (2026-11-06) - mobile stabilisation, finance UIs, VAT, performance, drift
- Android startup crash fixed (babel plugin scope); static optional-module loading; offline session persistence; sync conflict classification; /api/mobile/depot.
- Receivables workbench and multi-invoice collection UI; GET /api/receivables/customers/:id/statement.
- VAT policy documented; cumulative proportional credit for partial returns.
- Product/customer search; warehouse stock paging; write limiter ignores reads (WRITE_RATE_LIMIT_MAX).
- Integrity and receivables reconciliation rewritten as SQL aggregates (equivalence-tested).
- Migration drift validated on an isolated copy; rollback script. See M4_COMPLETION_REPORT.md.

## M4.1 (2026-11-06) - commercial readiness and stabilisation
- Mobile balance/aging from the server statement; bulk authoritative outstanding in the sync; paged bootstrap, automatic initial sync, visible sync status, customer scope fix.
- Inventory: transfer validation + cancel, back-orders, fulfilment page performance, supervisor reconciliation approval (maker-checker, reason, audit).
- Reliability: CSRF race fixed, double-submit guards with idempotency ids, in-page dialogs, duplicate middleware removed.
- Android: fail-closed production signing, HTTPS enforcement, ARM64-only packaging. Details: M4_1_FINAL_REPORT.md, ANDROID_RELEASE.md, BLUETOOTH_PRINTING_PROPOSAL.md.

## M4.2 (2026-11-07) release validation
Mobile: HTTPS-only release URL handling, cleartext off in app.json, no LAN URL in eas.json, release preflight and `release-android.js`, order screen now sends the server customer id (D1). Server: `TRUST_PROXY`, GRN duplicate-race fix, transfer-approval row lock, 90-day first-sync order window, concurrency suite. Ops: hardened backup, new restore/verify/upload-backup scripts. Reports: `M4_2_*` documents. Not started: M5.

## M4.2.1 (2026-11-19)
- Mobile: customer/product references that leave the device now use server ids everywhere (New Order, ledger, pricing, promotions, Collections and Returns pickers); safe logout with unsynced-work warning; 401 vs 403 handling and sign-in-required state; Sync Center feedback and no overlapping syncs.
- Server: `deletePendingReconciliation` is one transaction with row lock, item deletion and audit entry; migration `20261107140000_reconciliation_items_fk` (foreign key, NOT VALID).
- Tests/ops: isolated database per test file (`scripts/run-tests.js`), `server/test-env.js` (no JWT secret in tests), hardened backup script permissions, backup security review.
- Docs: `M4_2_1_COMPLETION_REPORT.md`, `M4_2_1_MOBILE_REGRESSION_MATRIX.md`, `M4_2_1_TEST_ISOLATION.md`, `M4_2_1_BACKUP_SECURITY.md`.

## M4.3C (2026-11-19) - server launch safety
- Problem (found in M4.3A): `node server/index.js` from the repository root made ts-node pick up the Next.js root `tsconfig.json` (target es5, allowJs), silently recompiling the server to ES5, so `for...of`/spread over a Map/Set iterated nothing and reconciliations and settlements were stored without their items (19 server files affected).
- `server/index.js`: ts-node is registered with an explicit `project` (`server/tsconfig.json`) and its service object is passed to the new startup guard (+9 lines).
- `server/launchGuard.js` (new): refuses to start (exit 1, clear message) unless the effective compiler configuration is the server's (file, target >= ES2015, allowJs off) and a Map/Set iteration canary behaves; prints a `[launch-guard]` line on success.
- `server/launch-safety.test.js` (new, 6 tests): guard and canary unit tests, plus real servers started from the root, from `server/`, in the production (Docker) layout and with a forced wrong configuration; verified to FAIL on the pre-fix launcher (0 of 2 items stored) and PASS on the fixed one.
- `scripts/with-secrets.ps1`: example now uses `npm run server`.
- Not changed: root `tsconfig.json`, Next.js configuration, `server/tsconfig.json`, `package.json`, Dockerfile, migrations, data. Documented a pre-existing intermittent failure of `server/m3.test.js` (startup series-seeding race), not fixed.
- Docs: `M4_3C_SERVER_LAUNCH_SAFETY_REPORT.md`, `DATA_OPERATIONS.md`.

## M4.3D (2026-11-19) - database initialization and the M3 test race
- Problem (found in M4.3C): `database.js` ran `initializeData()` from the constructor, not awaited, with `upsert(update: {})` (SELECT then INSERT); concurrent seeding of the default document series collided on `(type, branch, active)` (`P2002`), failing `m3.test.js` about half of the runs; the API listened and logged "ready" before initialization and a failure was only logged.
- `server/database.js`: `initializeData()` is memoized, awaitable and retryable; seeding is `INSERT ... ON CONFLICT DO NOTHING` (insert-if-missing, existing series and company settings never modified); `isInitialized()`, `initError`, `{ autoInitialize: false }`; class and default series exported for tests.
- `server/index.js`: `/ready` is 503 until initialization succeeded; the API starts listening only after it succeeded; on failure it logs `FATAL: database initialization failed...` and exits 1; signals before the listener exists exit cleanly.
- Tests: `db-init.test.js` (new, 12 tests: repeated, concurrent (25 rounds x 6 starters), racing, preservation of existing counters/formats/branches/active flags, creation of missing defaults, failure visibility and retry, API readiness with a healthy and an empty database); seven seeding tests now `await db.initializeData()` first.
- Results: `m3` 10 of 10 consecutive passes (before: 3 of 6 failed); full suite 5 of 5 consecutive green runs (134 tests); simultaneous starters 0 of 150 failed (old algorithm: 119 of 150 with `P2002`).
- Not changed: migrations, schema, launch guard, package.json, Dockerfile, data. Known remaining: `inventoryService.nextNumber()` first-use provisioning has the same unsafe upsert pattern.
- Docs: `M4_3D_DATABASE_INITIALIZATION_RACE_REPORT.md`, `DATA_OPERATIONS.md`.

## M4.3E (2026-11-19) - inventory document-series first-use concurrency
- Problem (noted in M4.3D): `inventoryService.nextNumber()` provisioned non-default series (GRN, LR, WT, OB, RT; DN default exists) with `upsert(update: {})` (SELECT then INSERT); simultaneous first uses collided on `(type, branch, active)` and the loser's whole document failed with `P2002` / HTTP 500 (measured: 120 of 300 transactions with 20 simultaneous first uses; no duplicate numbers ever).
- `server/services/inventoryService.js` `nextNumber` (+9 lines): look up the active MAIN series; if missing create it with `createMany({ skipDuplicates: true })` (`INSERT ... ON CONFLICT DO NOTHING`); then the unchanged atomic reservation. Existing series never rewritten; other errors propagate; formats and contracts unchanged.
- Tests: `server/series-first-use.test.js` (new, 12 tests: first creation, repeats, 30 simultaneous first uses x 10 rounds, concurrent reservations, customised-series preservation, retired series, 50-way mixed types and branches, rollback including under concurrency, errors not swallowed, real GRN/load-request documents, HTTP with 40 simultaneous requests); verified to FAIL 7 of 12 on the original code.
- Results: affected file 10 of 10 consecutive runs; full isolated suite 5 of 5 consecutive runs (17 files, 146 tests); web, mobile and server typechecks pass.
- Not changed: schema, migrations, `routes/series.js`, `seedDocumentSeries.js`, `returnService` (reserves outside a transaction), data. Docs: `M4_3E_INVENTORY_SERIES_CONCURRENCY_REPORT.md`, `DATA_OPERATIONS.md`.

## M4.3F (2026-11-19) - document numbering completion and operational hardening
- New end-to-end suites (28 tests, scratch PostgreSQL, real API process via the shared `server/test-api.js`): `wt-numbering` (5), `ob-numbering` (8), `return-numbering` (9), `seed-series` (6).
- Defects found by them and fixed: (1) `openingBalanceService.approve` now takes a per-warehouse/van advisory lock, so two different NEW_ONLY opening balances approved simultaneously can no longer both post; (2) `idempotencyService` handles the `P2002` race on record creation (re-read, then replay or 409 `IDEMPOTENCY_IN_PROGRESS`) instead of leaking it as HTTP 500; (3) `GET /api/customers/generate-code` moved above `/api/customers/:id` (it always returned 404); (4) the "series not configured" error names the remedy.
- Decisions: return numbering stays outside the return's transaction (gap on failure, never a duplicate; documented); `seedDocumentSeries.js`, `routes/series.js`, `Dockerfile.backend`, `package.json` unchanged.
- Docker: real image build and run verified (577 MB; production start, initialization, first-use series provisioning under 20 simultaneous requests, refusal to start on an empty database).
- Results: full isolated suite 5 of 5 (21 files, 174 tests); affected files 9 of 10 then 20 of 20 (one unexplained failure during a machine stall); web, mobile and server typechecks pass. `vansales` only read; it still lacks `ST` and `CUST` series (run the seed script after approval).
- Docs: `M4_3F_DOCUMENT_NUMBERING_COMPLETION_REPORT.md`, `DATA_OPERATIONS.md`.

## M4.3G (2026-11-19) - final numbering and migration closure audit
- Read-only audit of `vansales` (18/18 migrations, 11 series, ST/CUST one active MAIN series each, nothing else changed since M4.3F: row-level proof over 88 tables).
- New `server/numbering-closure.test.js` (10 tests): generate-code reachability, customer codes (single and 20 simultaneous), rollback and manual-code collision with the supported PATCH remedy, duplicate-request characterisation, van transfers on the ST series (20 simultaneous, rejected requests, rollback under concurrency, lifecycle with exactly-once completion), and a route-shadowing guard over every registered route (proven to fail on the pre-M4.3F route order).
- Smoke tests on disposable restored copies of `vansales`: first customer `CUST-0001`, first van transfer `ST-00001`, unique numbers, stock moved once, replay refused; the focused file passes 10 of 10 against a restored copy.
- Final regression: focused file 10 of 10; full suite 5 of 5 (22 files, 184 tests); web, mobile and server typechecks pass.
- Findings reviewed and classified (closure report): no item blocks M4.4; production-gating items kept explicit (Node 18 image, PgBouncer/Compose untested, uncovered stock flows, 84 missing FKs and unvalidated FK, one unexplained test failure still open). New findings: manual code collision blocks automatic customer codes (runbook added), customers and van transfers are not idempotent.
- No existing source changed; no migration, schema change, FK validation or data change. Docs: `M4_3G_FINAL_CLOSURE_REPORT.md`, `DATA_OPERATIONS.md`.

## M4.4.1 (2026-11-20) - server contract tests and financial/inventory integrity
- Added 6 test files / 62 tests (returns -> credit note -> application -> balance (D5), partial/cumulative warehouse receipts and shortage resolution, opening-balance ALIGN, PDC lifecycle, credit/debit note contracts, `PUT /api/collections/:id`) and `server/m441-helpers.js`. Suite: 28 files / 246 tests.
- Fixed three defects (each shown failing on the original code first): `receiveWarehouseTransfer` rejects unknown item ids (400 `UNKNOWN_ITEM`); `noteService.createNote` rejects empty, zero, negative and non-numeric notes (400); `PUT /api/collections/:id` rejects `status`/`depositReference` (409 `COLLECTION_STATE_NOT_SUPPORTED`, the reference is no longer overwritten) and invalid dates (400 `INVALID_DATE`). Files: `server/services/inventoryService.js`, `server/services/noteService.js`, `server/index.js`. Backups in `D:\vsNG1\backups\m441-20261119`.
- Interim effect: the mobile Verify/Deposit buttons now get a 409 (screen unchanged until M4.4.2, decision D1).
- Verification: each new file 10 of 10; full suite 5 of 5 (246/246); seven mutation checks detected; server, web and mobile typechecks and lint pass. Not run: smoke scripts, browser, emulator, device.
- `vansales` untouched; no migration, no Git. M4.3 production-gating list unchanged. Report: `M4_4_1_SERVER_CONTRACT_TEST_REPORT.md`.

## M4.4.2 (2026-11-20) - mobile collections: Verify and Deposit removed (D1)
- `mobile-app/src/screens/collections/CollectionsScreen.tsx`: removed the Verify and Deposit buttons, both handlers, the deposit prompt and the unused action styles; each card now says verification and deposit are handled by the back office. No `status` or `depositReference` request can be issued by the mobile code; the screen's only API call is the list read. Backup: `D:\vsNG1\backups\m442-20261120`.
- No server, web, schema or migration change; the M4.4.1 server guard is untouched. No new deposit or PDC workflow.
- Added `server/m442-mobile-collections.test.js` (9 tests: static source guards + real-API checks); guards shown failing on the original screen (3 of 9). Verification: new file + `m441-collection-put` 10 of 10; full suite 5 of 5 (29 files, 255 tests); mobile and server typechecks pass. Not run: web typecheck (untouched), emulator, device.
- Docs: `M4_4_2_MOBILE_COLLECTIONS_REPORT.md`, `M4_2_1_MOBILE_REGRESSION_MATRIX.md` section 6 (emulator checklist, not executed).

## M4.4.3 (2026-11-20) - return-to-credit-note workflow and web UI
- Server (read model only): returns list/detail include the linked credit note (S1); credit-note list/detail expose `sales_return_id`, `sales_return_number`, `applied_amount`, `unapplied_amount` and integer fils twins, computed on the server with the receivables definition (S2); `GET /api/invoices` honours `customerId` and returns invoice lines when it is given (S3). Files: `server/index.js`, `server/services/noteService.js`, `server/routes/creditNotes.js`. No change to approval, inspection, allocation, VAT, numbering, permissions or stock posting.
- Web: return detail (credit-note card and link, Pending Approval explanation, rejected/cancelled warning, role-aware actions, server errors, double-click guard), return list (invoiceNo, COMPLETED filter, credit-note badge), Create Return (repaired invoice list, required invoice), credit-note list rewritten (real statuses, real Approve/Reject/Cancel, links, applied/unapplied amounts; fake toast actions and dead links removed), new credit-note detail page, shared `components/credit-note-actions.tsx`, `lib/workflow-permissions.ts`, API client methods.
- Tests: `m443-return-credit-web-contract` (7), `m443-web-guards` (8, static), Playwright `e2e/returns-credit-notes.spec.js` (8, real Chromium). Suite 31 files / 270 tests. `@playwright/test` 1.65.1 and Chromium 159.0.8154.6 installed; `next.config.js` gained `distDir` override for the test web server.
- Verification: affected 10 of 10, full 5 of 5, browser 10 of 10 (8/8), typechecks (web, server, mobile) and lint pass. Earlier failed runs (a test syntax error found by the first loop, harness JWT/rate-limit/click problems, a wrong dialog assumption) are documented in the report; a runner label bug mislabelled the full runs and was re-verified from raw logs.
- Deviations: `lib/api.ts` backup reconstructed; Next.js added a line to `tsconfig.json` (reverted). Not run: manual browser, emulator, device, smoke/audit scripts. `vansales` untouched; no migration; no Git. Report: `M4_4_3_IMPLEMENTATION_REPORT.md`; evidence: `D:\vsNG1\backups\m443-20261120\evidence`.

## M4.4.3 harness hardening (2026-11-20)
- Playwright harness now restores the root `tsconfig.json` after every browser run: new `e2e/harness/tsconfig-guard.js` (snapshot before Next starts, restore at the end of teardown; restores only the Next-added `.next-e2e/types/**/*.ts` include entry, refuses to start on a polluted file and fails visibly without overwriting on any other difference); `global-setup.js` and `global-teardown.js` call it. No application, spec, seed or config change.
- Verified: guard check on temporary copies 6 of 6; browser suite 2 of 2 (8/8) with `tsconfig.json` sha unchanged before and after each run; sentinel process and sentinel databases survived teardown; web typecheck exit 0. A first verification pass with blank hashes (PowerShell `H` alias) is recorded as invalid and was repeated. Report: `M4_4_3_HARNESS_HARDENING_REPORT.md`; evidence: `D:\vsNG1\backups\m443-hardening-20261120`.

## M4.4.4 warehouse transfer receipt and shortage resolution UI (2026-11-20)
- Server (read model only): `GET /api/inventory/warehouse-transfers/:id`; list and detail now include item product, warehouse names and a server-computed `outstandingQty`. Receive, resolve, dispatch and posting code unchanged; no schema change, no permission change.
- Web: new transfer detail page (per-line table, cumulative receipt inputs with validation, Record receipt / Receive all remaining / Nothing arrived behind a destructive confirmation, shortage banner, resolve panel with required reason, stock-ledger history). The list page no longer posts an empty receive; it links to the detail page. Role-aware buttons, all eight statuses labelled.
- Tests: 9 server contract (5 failed on the original server), 10 static guards, 10 browser specs with database assertions. Verification: affected 10/10 (68), full 5/5 (289), browser 10/10 (18/18); a first loop failed on a strict-mode double-load race, was fixed and restarted. Report: `M4_4_4_IMPLEMENTATION_REPORT.md`.
- Not run: manual browser, emulator, device, production. `vansales` untouched; no migration; no Git; no mobile change.

## M4.4.5A contract and offline-safety tests for mobile collections (2026-11-20)
- Tests only: 2 new files (42 tests). No application, schema, mobile or sync-engine change. Findings: D-A1 (mobile treats `IDEMPOTENCY_IN_PROGRESS` as a terminal conflict, fixed in B), D-A2 (same key from another user gives 500 P2002, nothing duplicated), D-A3 (server never clears an IN_PROGRESS key), plus contract facts for B/C (replay types differ, server rounds 3 decimals, multi-line response describes the first line).
- Verification: affected 10/10, full suite 5/5 (331 tests), typechecks pass. Scratch databases only. Report: `M4_4_5A_TEST_REPORT.md`. M4.4.5B not started.

## M4.4.5B safe single-invoice entry and sync safety (2026-11-20)
- Mobile: the New Collection form now chooses the customer and one open invoice from the server statement (offline copy labelled), shows outstanding balances, excludes PAID/zero invoices, rejects amounts above outstanding or with more than 2 decimals (never rounds), and no longer accepts free-text ids; honest "saved on this device" wording. Sync engine: exact `IDEMPOTENCY_IN_PROGRESS` is transient and retried with bounded backoff (same request id and payload); every other 409 stays terminal; specific messages for allocation and collection errors including `DUPLICATE_PAYMENT`.
- No server, schema, migration or web change. Tests: 27 new, two M4.4.5A baselines updated. Affected 10/10, full suite 5/5 (358 tests). Incident: a database-capable test file was once run directly (UNCONFIRMED IMPACT, see the report). Limitation: a server key stuck IN_PROGRESS is not repaired by retries. Report: `M4_4_5B_IMPLEMENTATION_REPORT.md`.

## M4.4.5B access-control correction (2026-11-20)
- Server: for a SALESMAN the mobile customer statement lists only the salesman's own open invoices and own receipts, adds an anonymous `otherOpenInvoices` count and amount, withholds customer-level note lists (their totals stay in `balance`), keeps customer-wide `balance` and `aging`; the ledger is scoped the same way with whitelisted rows; both routes require the customer to be in the salesman's territory as well as in the beat-plan or territory scope (stricter rule). ADMIN and ACCOUNTANT unchanged; SUPERVISOR and AUDITOR still denied.
- Mobile: statement cache keyed by account and customer, never served after 401/403/404, cleared at logout and account switch; queued operations are stamped with the creating account and only that account's items are sent, listed, retried or discarded (others are kept untouched; older unstamped items are held back).
- No schema or migration change. Limitations and follow-ups in `M4_4_5B_ACCESS_CONTROL_IMPLEMENTATION_REPORT.md`.

## M4.4.5B-S1 sync lifecycle hardening (2026-11-21)
- Mobile only: a sync run is bound to the account it starts with; the account, run and item stamp are verified before EVERY submission; requests are account-bound at the API client (the session identity is invalidated before tokens change; checked again immediately before fetch); the pull stage re-checks before it writes; logout waits 10 s for the running sync, then stops it at the next item boundary and clears credentials only after the in-flight request settled; login waits for an unfinished logout; local records and their queue row are saved in one database batch (no orphans; unknown account saves nothing); queue status and summaries are scoped to the signed-in account.
- No server, schema or migration change; request ids, payloads and retry policy unchanged. Limitations in `M4_4_5B_S1_IMPLEMENTATION_REPORT.md`.
