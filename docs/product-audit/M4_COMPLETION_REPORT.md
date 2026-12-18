# M4 completion report (final, 2026-11-06)

**Status: M4 is complete for what is listed as DONE below, with the limitations and production blockers stated in sections 9 and 10.** Nothing is marked complete that was not run. No physical device was available; every mobile result is from an Android x86_64 emulator.

## 1. Android stabilisation - DONE (emulator)
- **Root cause** of "Cannot assign to read-only property 'NONE'": top-level plugins in `mobile-app/babel.config.js` (`@babel/plugin-proposal-class-properties` loose + decorators) ran on every file Metro transforms, including React Native's Flow source `Event.js`. Its type-only fields (`+NONE: 0;`) became assignments that throw against the read-only `Event.prototype.NONE`. Fix: plugins scoped to app source with `overrides`.
- Second fault fixed: `eval('require')` on Hermes silently disabled location, camera, notifications, Sentry and Bluetooth; replaced by static requires (`src/utils/optionalModules.ts`).
- Verified again this round: a cold start after clearing app data reaches Login in the debug build and in the release build.

## 2. Browser workflow results (real browser, database checked after each step)
Run on a clean migrated database (`vansales_browser`) because the old scratch DB held hundreds of test territories and warehouses that made the fulfilment page unusable (see defects). Data: fixture `server/scripts/m4-browser-fixture.js`; DB checks `scripts/m4-verify.js`, `m4-fin-check.js`.

| # | Workflow | Result | DB evidence |
|---|---|---|---|
| 1 | GRN create + post | PASS. Blank extra line is rejected inline ("Select product"); double submit created one GRN | warehouse stock 10 -> 15, one GRN, one `GRN_POSTED` |
| 2 | Van unload | PASS. Unloading 20 of 12 refused ("only 12 on the van"); 6 saleable / 2 damaged / 1 expired accepted; second click rejected (CSRF) | van 12 -> 3; warehouse SALEABLE +6, DAMAGED 2, EXPIRED 1; master counts saleable only; audited |
| 3 | Stock reconciliation approval | PASS. Approve without reason refused; **SUPERVISOR got "Insufficient permissions"**; ACCOUNTANT approved | van 3 -> 2 (the -1 variance applied to the count-time balance, the unload kept); zero drift; `RECONCILIATION_APPROVED` by the accountant |
| 4 | Opening balance create / submit / approve / post | PASS with a caveat. Unknown item code rejected; draft 2 lines AED 143; admin approved and posted | second warehouse A=7, B=9; masters +7/+9; 2 ledger rows; created/submitted/posted audited. The maker-checker refusal for a non-admin is covered by the automated test (`m3.test.js`); my UI attempt with the accountant did not reach the server because the browser pane suppresses `confirm()` dialogs |
| 5 | Warehouse transfer | PASS. A 999-unit transfer can be created and approved, then refused at dispatch ("Insufficient warehouse stock ... Available: 15"). A 3-unit transfer went create, approve, dispatch, receive | source 15 -> 12, destination 7 -> 10, master consistent, zero drift, audited |
| 6 | Load approval + issue | PASS | warehouse B 20 -> 16, van B 4, request LOADED; the Issue button disappears after loading |
| 7 | Partial fulfilment | PASS. Without "allow partial" the approval fails ("Insufficient stock to fulfil the order"); with it 10 of 14 reserved; pick, deliver | warehouse 0/0 reserved, invoice for the 10 delivered units (100 + 5 VAT = 105), integrity clean, audited |
| 8 | Credit-note application | PASS. Applying 90 against an 80 note refused (`EXCEEDS_UNAPPLIED`); 80 applied | allocation row; invoice outstanding 705 -> 625; net balance unchanged |
| 9 | Receipt reversal | PASS (new "Recent receipts" panel). No reason refused; reversal posted once even with a double click | cash receipt soft-deleted, invoice outstanding +50, one `COLLECTION_REVERSED` |
| 10 | Debit-note collection | PASS. Applying more than the receipt refused; 63 to the debit note + 37 to an invoice | allocations in `collection_allocations`; debit notes owed 63 -> 0; reconciliation clean |
| 11 | PDC deposit / realize / bounce | PASS | cheque 1 REALIZED -> receipt on the invoice (outstanding -100); cheque 2 BOUNCED -> debit note DN-25-00001 AED 105, no VAT; PDC in hand 180 -> 0; `PDC_*` audited |
| - | Multi-invoice collection | PASS (earlier in M4) | one receipt split 32 + 28 |

Permission probes (API, per role) are in section 7. Validation, duplicate-submit and error handling behaved as described in the table.

## 3. Mobile screen results (debug build, emulator, real UI taps and the dev harness)
Verified by hand on the device: login (wrong layout shift on keyboard aside), Dashboard (customers 1 / products 3 match the server), Customers list (after a sync), Customer Detail, runtime location-permission prompt, More menu, the dev harness screens.
Verified with the harness through the app's real API / queue / sync code: prepare, offline order / collection / return / unload / stock count, restart with queued items, sync, retry classification (section 5).
**NOT done by hand:** product selection and order creation through the New Order screens, collections, returns, Van Unload, Stock Count and End-of-Day settlement screens, image upload, printing. Those screens were last driven through the harness, not by taps.
Value comparison against the server found these defects:
- Customer Detail showed credit limit **AED 0** (server 100,000): the screen read `credit_limit`, the local model exposes `creditLimit`. **Fixed**.
- Current balance and aging show AED 0 while the server balance is AED 638: the field is a denormalised column that receipts do not maintain, and `/api/credit/aging` only counts invoices of the logged-in salesman's own orders. **Not fixed** (production blocker candidate: balances shown to salesmen are not authoritative).
- After a fresh login the Customers list is empty until a manual sync. **Not fixed**.
- Background location (`locationBackground`) is not granted; the app logs "background tracking not started". Foreground permission works. **Not fixed**.

## 4. Physical device and release build
- **Physical device: NOT AVAILABLE. Nothing in this section is a physical-device result.**
- `gradlew assembleRelease` (x86_64 only, 89.7 MB, `app-release.apk`) succeeded after two attempts. The first failed in the Sentry source-map upload task (no auth token); built with `SENTRY_DISABLE_AUTO_UPLOAD=true`.
- **The release APK is signed with the debug keystore** (`android/app/build.gradle`, release `signingConfig signingConfigs.debug`). A temporary `src/release` manifest allowed cleartext HTTP so the emulator could reach the scratch API; **it was deleted after the test**, so the release configuration is HTTPS-only again. API URL baked at build time: `http://10.0.2.2:3001`.
- Tested on the emulator with Metro stopped and port 8081 unreachable: install, cold start to Login, login against the API, sync (3 products, 1 customer, 2 orders pulled), Customers list, **force-stop and restart with the network off** (cached profile used, data still present, no login prompt).
- Not tested: camera (no flow driven), GPS stamping on a transaction, Bluetooth printing (`react-native-bluetooth-classic` is not installed, so printing cannot work in any build), ARM builds, Play-signed bundle, ProGuard/R8 minification (disabled), a background-to-foreground cycle on the release build.

## 5. Offline synchronisation results
- 12 operations queued offline, app restarted, synced on reconnect: no duplicate orders, collections or ledger keys; integrity clean; business conflicts (duplicate payment, over-return, pending reconciliation) classified as conflicts and not retried.
- **Two devices selling the same stock** (emulator + a second client on the same account): van held 12; device 2 synced a sale of 8 first; device 1 had queued 10 offline, passing its own check. At sync device 1 was refused: "Offline sale exceeds van stock ... Available: 4, sold offline: 10. Sent to a supervisor for resolution." The van stayed at 4 (never negative); the queue item showed `conflict`.

## 6. Inventory conflict policy - DONE
- **Device**: a van sale cannot exceed the last van-stock snapshot minus sales already queued (`ordersAPI.create`, error `INSUFFICIENT_LOCAL_STOCK`). Emulator: an order for 62 units against 12 was refused and the queue stayed empty.
- **Server**: an offline sale the van cannot cover now raises `STOCK_CONFLICT` (HTTP 409) instead of going negative (pre-flight shortfall check plus the race-safe conditional decrement). The order rolls back and the payload is parked in the new `stock_conflicts` table (migration `20261107100000_stock_conflicts`, additive, applied to scratch databases only).
- **Supervisor resolution**: `/dashboard/inventory/stock-conflicts` (API `GET /api/inventory/stock-conflicts`, `POST .../:id/override|reject`, roles ADMIN / ACCOUNTANT / SUPERVISOR). Override and reject both require a reason of at least 10 characters. Override posts the sale as the salesman, flags `supervisorOverride`, `overrideReason`, `overrideById` and the negative balance in the ledger metadata and writes `STOCK_OVERRIDE_APPROVED`; reject writes `STOCK_CONFLICT_REJECTED`; the raise itself writes `STOCK_CONFLICT_RAISED`. Browser run: a 2-character reason refused, a double click refused the second call (`INVALID_STATE`), the override posted: van -6 (4 from stock + 6 flagged), one order, audited as the admin.
- Automated tests (`m4.test.js`, 4 tests, plus the updated `stock-concurrency.test.js`): two devices, idempotent parking, reason validation, double resolution, reject, concurrent last-units race.

## 7. Rate limiting - DONE
- Login: per account (email) failed attempts, default 10 / 15 min, plus a per-IP failed-attempt backstop, default 200 / 15 min. Successful logins are never counted, so a depot behind one address is not locked out. Tested on a throwaway instance: one account locked after 3 failures while another account on the same IP still logged in.
- Writes (`/api/orders`, `/api/collections`, `/api/returns`, `/api/settlements`, approvals, integrations): per signed-in user, default 300 / 15 min, plus a per-IP ceiling, default 3000 / 15 min. Reads are not counted. The user key comes from the token subject only for bucketing (authentication is unchanged); an attacker who forges a subject only evades the per-user bucket, not the IP ceiling.
- Configurable: `RATE_LIMIT_WINDOW_MS`, `AUTH_ACCOUNT_RATE_LIMIT_MAX`, `AUTH_IP_RATE_LIMIT_MAX`, `WRITE_USER_RATE_LIMIT_MAX` (falls back to `WRITE_RATE_LIMIT_MAX`), `WRITE_IP_RATE_LIMIT_MAX`.
- Known trade-off: an attacker can lock a known account by failing logins for it (inherent to per-account lockout); the window is 15 minutes.
- Role probe (API): salesman and warehouse are denied statement / reverse / credit-note apply / conflicts; supervisor can list conflicts but cannot approve reconciliations or read the receivables statement; accountant can; anonymous gets 401.

## 8. Final technical verification
- Automated suites on the scratch test DB: receivables, inventory, M3, VAT, M4, stock-concurrency, security-regression, series-concurrency, soft-delete, middleware-jwt = **88/88**; series-continuity + storage = **5/5**.
- Web `tsc --noEmit`: clean. Mobile `tsc --noEmit`: clean.
- Reconciliation endpoints against the reference algorithms: identical violation / drift sets on the test DB (96 drift rows, 12 receivable violations) and the perf DB (drift 43,826 identical; 13,672 invoice violations matched in count with the SQL page a subset). Benchmarks: integrity 3.5-3.7 s -> 181 ms, receivables reconciliation 3-7.6 s -> 78 ms.
- Database integrity: clean browser database (`vansales_browser`): inventory integrity ok, zero drift; receivables reconciliation ok, zero violations. The old scratch DB still shows drift from legacy seed data (not from product code).
- Audit coverage of the new financial and inventory operations (verified in the audit log during the browser runs): GRN_POSTED, VAN_UNLOADED, RECONCILIATION_CREATED / APPROVED, OPENING_BALANCE_CREATED / SUBMITTED / POSTED, WH_TRANSFER_* (created, approved, dispatched, received), LOAD_REQUESTED / APPROVED, VAN_LOADED, ORDER_APPROVED, WAREHOUSE_ALLOCATED, ORDER_PICKED / DELIVERED, CREDIT_NOTE_APPLIED, ON_ACCOUNT_APPLIED, COLLECTION_REVERSED, RECEIPT_POSTED, PDC_RECEIVED / DEPOSITED / REALIZED / BOUNCED, DEBIT_NOTE_CREATED_FOR_BOUNCE, STOCK_CONFLICT_RAISED / REJECTED, STOCK_OVERRIDE_APPROVED, SETTING_CHANGED. The statement endpoint is read-only and not audited.
- Migration drift SQL (`docs/product-audit/migration-drift/`) remains **unapplied** to any real database; it was exercised only on the disposable `vansales_driftcopy`.
- Backups: `D:\vsNG1\backups\m4b-20261106\m4b-changed.tar` (changed sources, migrations, docs); earlier backups unchanged. No Git.

## 9. Performance results
See `PERFORMANCE_REPORT.md` and its addendum (warehouse stock 3.2 s -> 66 ms, SQL reconciliations, 20-user load p50/p95/p99, 0 errors). Not measured: CPU/memory, many-device sync, sustained multi-minute load.

## 10. Known defects
1. Fulfilment page: with hundreds of territories and warehouses it renders territories x warehouses hidden `<select>` options and freezes the browser (found on the old scratch DB; a realistic customer has few of each, but the page should virtualise or paginate).
2. Warehouse transfer creation accepts any quantity; the shortage is only reported at dispatch, and there is no cancel for an approved transfer (the 999-unit test transfer stays APPROVED).
3. Partial fulfilment delivers 10 of 14 and marks the order DELIVERED; the 4-unit shortfall is not tracked as a back-order.
4. A double click on write buttons sends two requests; the second fails with "CSRF validation failed" (the CSRF token rotates per write). No duplicate is created, but the toast is confusing and concurrent writes from one page can fail.
5. The Collections list has no per-row reverse action; reversal is on the Receivables screen.
6. Supervisors cannot approve stock reconciliations or read the receivables statement (existing RBAC; the original code states "only admin/accountant"). Whether that is intended for the business needs a decision.
7. Mobile: stale `current_balance`, credit-limit binding (fixed), aging limited to the salesman's own orders, empty Customers list until manual sync, no background location grant.
8. `pages/middleware.ts` and `pages/middleware.js` both exist and Next logs "Duplicate page detected" on every rebuild.
9. The Next dev server must be started with the same `JWT_SECRET` as the API, otherwise login loops between /login and /dashboard.
10. Five seeded M3 invoices on the old scratch DB have inconsistent statuses (direct SQL seeding).
11. The browser pane suppresses `confirm()` / `prompt()`; flows that use them (opening-balance approve, PDC bounce, load approve) need script overrides in automated browser tests and should be replaced by in-page dialogs.

## 11. Remaining production blockers
1. **Release signing**: the release build is signed with the debug keystore; a production keystore, Play signing and HTTPS-only API URL are required. No physical-device or ARM test has been done.
2. **Bluetooth printing** is not installed (native module + rebuild + real printer test).
3. **Mobile hand-tapped coverage**: New Order, Collections, Returns, Unload, Stock Count and End-of-Day screens were not driven by taps this round; image upload, camera and GPS-on-transaction are untested.
4. **Authoritative balances on mobile** (current balance, aging, first-sync behaviour) are wrong or empty as described.
5. **Migration drift** (85 missing foreign keys, 6 orphan rows found on the copy, destructive items) is not applied to any real database and needs a backup-first rollout and your approval.
6. Per-user write limits and account lockout should be reviewed against real depot sizes; CPU/memory and multi-device sync load were not measured; there is no external uptime, backup or restore plan in the repo.
7. Multi-company and the other roadmap items were not started, as instructed.

## Files changed in this round
Server: `index.js` (rate limits, search), `services/{stockLedgerService,receivables,stockConflictService}.js`, `routes/{inventory,sync,receivables}.js`, tests `m4.test.js`, `stock-concurrency.test.js`, scripts `scripts/{m4-browser-fixture,m4-verify,m4-fin-check,m4-rec-check,perf-load}.js`. Schema: `StockConflict` + migration `20261107100000_stock_conflicts`. Web: `app/dashboard/inventory/stock-conflicts/page.tsx`, `app/dashboard/receivables/page.tsx` (recent receipts / reversal), `app/dashboard/collections/add/page.tsx`, `app/dashboard/layout.tsx`. Mobile: `src/services/{api,syncEngine}.ts` (local stock guard), `src/screens/customers/CustomerDetailScreen.tsx`, dev harness screen. Databases on the scratch cluster: `vansales_test` (active, API connected), `vansales_browser` (clean browser-test DB), `vansales_perf` (preserved), `vansales_driftcopy` (disposable).
