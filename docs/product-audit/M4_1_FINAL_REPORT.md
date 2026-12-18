# M4.1 final report: commercial readiness and final stabilisation (2026-11-06)

Separated, as requested, into: 1 Implemented, 2 Automated-tested, 3 Browser-tested, 4 Emulator-tested, 5 Physical-device-tested, 6 Production-ready, 7 Remaining blockers. Detail per item follows the summary. Nothing here is claimed beyond what was run.

## 0. Summary table
| Item | Implemented | Automated | Browser | Emulator | Physical device | Production-ready |
|---|---|---|---|---|---|---|
| 1 Mobile balance / aging from the server statement | yes | yes | (web statement matches) | yes | NO | needs device test |
| 2 Reliable initial sync + status | yes | partly (scope, outstanding; paging by hand) | n/a | yes | NO | needs device test |
| 3 Production signing, HTTPS, ARM64 | yes | n/a | n/a | x86_64 release only; ARM64 crashes on the emulator (ABI) | NO | NO (no production key, no HTTPS server, no device) |
| 4 Inventory corrections | yes | yes | yes | n/a | n/a | yes for the server logic |
| 5 Request / interface reliability | yes | partly | yes | n/a | n/a | yes |
| 6 Supervisor reconciliation approval | yes | yes | yes | n/a | n/a | yes |
| 7 Bluetooth printing | proposal only | no | no | no | NO | NOT implemented |
| 8 Regression and docs | yes | 100/100 | - | - | - | - |

## 1. Implemented
**1. Mobile financial correctness**
- New `GET /api/mobile/customers/:id/statement` (server-side statement: balance, aging buckets from invoice date, open invoices, unapplied receipts and credit notes, debit notes owed, PDC in hand), scoped to the salesman's customers, covering **all** invoices of the customer, not only the salesman's own (`routes/mobile.js`, `services/receivables.js`).
- `getOutstandingByCustomer()`: bulk set-based net receivable per customer (proven identical to `getCustomerBalance`, 400 customers, 0 mismatches). The sync bootstrap now overrides `currentBalance` with this authoritative figure; the denormalised `customers.current_balance` is no longer used by the app.
- Customer Detail shows the statement (credit limit, balance, available credit, receivables breakdown, aging) with "Updated <time>" or "Offline copy <time>", and falls back to the cached statement offline. Bugs fixed on the way: the screen read `credit_limit` from the wrong property (showed 0), and it called the statement with the local database id instead of the server id.
- Cross-checked: mobile figures = web receivables screen = database (see section 4).

**2. Initial synchronisation**
- Bootstrap is keyset-paged (`limit`, `cursor`, `hasMore`; ordered by updatedAt,id) so catalogues above 1,000 rows are no longer truncated; the mobile client loops until complete.
- Sync starts automatically after login and after session restore (`AuthContext`), not only on a manual tap.
- After the paged pull it caches van stock and today's route for offline use; customers that left the salesman's scope are removed locally (`pruneNotIn`) after a complete pull.
- `SyncStatusBanner` on Dashboard and Customers: "Not synchronised yet" / "Syncing - step" / "Synced 21:34 - 2 customers, 6 products, 2 van lines" / "Sync failed: ... Retry"; status persists across restarts (`syncStatus.ts`).
- **Security fix found by testing**: the bootstrap scoped customers by a territory claim in the token, so a token without that claim returned every customer to a salesman. It now uses the same scope as the mobile endpoints (`services/customerScope.js`: beat plan, else territory read from the database; in production an unassigned salesman sees nothing, `SALESMAN_UNASSIGNED_SEES_ALL` overrides).
- Not done: price lists beyond per-customer prices (the schema only has customer pricing; the sync delivered 0 because the test data has none), incremental `since`-based pulls (every sync is a full paged pull), promotions/prices statuses in the banner.

**3. Production Android readiness** - see `ANDROID_RELEASE.md`: fail-closed production signing from environment variables or an external properties file (no secrets in the repo, `.gitignore` entries), HTTPS enforcement in the app (`apiSecurity.ts`) and `usesCleartextTraffic=false`, `allowBackup=false`, ARM64-only ABI filtering (APK 89.7 MB -> 34.5 MB).

**4. Inventory workflow corrections**
- Warehouse transfers: quantity validated at creation **and** approval against free stock minus quantity already committed to other approved transfers; cancelling a PENDING or APPROVED (undispatched) transfer now needs a reason and has a button with an in-page dialog; dispatch keeps its atomic check.
- Back-orders: a short delivery creates `order_backorders` rows (OPEN) instead of losing the quantity; a supervisor raises one follow-up office order (ORDERED) or cancels with a reason (CANCELLED); both are audited; the claim-first design makes a double click raise exactly one follow-up order.
- Fulfilment page performance: territory defaults are collapsed, paged (20) and use native selects; the warehouse override only appears on request. Previously 300 territories x 300 warehouses froze the browser.
- Stock conflict visibility: the fulfilment page shows how many offline sales wait for a supervisor with a link to the conflicts page (pending count). A navigation badge was not added.

**5. Request and interface reliability**
- CSRF: root cause of "CSRF validation failed" under concurrent writes: two concurrent first requests both called `/api/auth/csrf`, each call rotated the token and cookie, so the first request's header no longer matched. Fix: one in-flight token fetch on the client, the server reuses a well-formed token already in the cookie, and one automatic retry after a 15-minute cookie expiry.
- **Consequence discovered**: that accidental CSRF failure had been hiding real duplicate submissions (a triple click on "Post GRN" created three receipts once the race was gone). Fixed with `useSubmitGuard` (ref-based single flight plus a stable `X-Client-Request-Id` per attempt, honoured by the server's idempotency for GRN, unload and collections) on the GRN, unload and collection forms; ref guards on the fulfilment, reconciliation, PDC, transfer, opening-balance and load-request actions.
- Duplicate `middleware.js` (a stale compiled copy of `middleware.ts`) removed after a diff showed identical logic (backup in `D:\vsNG1\backups\m41-20261107`); the "Duplicate page detected" warning is gone.
- All `confirm()` / `prompt()` calls (PDC, opening balances, load requests, settlements, returns, eight delete confirmations, receivables reversal) replaced by one in-page dialog (`components/confirm-dialog.tsx`) with validated reason fields.

**6. Supervisor reconciliation approval** (`stockLedger.js`, `stockLedgerService.js`, `permissionMatrix.js`): new permission `stock:reconcile-approve` for ADMIN, ACCOUNTANT and SUPERVISOR only (supervisors still cannot adjust stock, read the receivables statement or touch other finance permissions); mandatory approval reason of at least 10 characters; maker-checker (the user who recorded the count can never approve it, admin included); the audit entry records the reason and approver role; the route forwards only `varianceReason` and `approvalReason` so a client cannot disable the policy; the end-of-day settlement keeps its own maker-checker.

**7. Bluetooth printing**: `BLUETOOTH_PRINTING_PROPOSAL.md` only. **Not implemented, not tested with a printer.**

## 2. Automated-tested (scratch test database)
- 100 tests pass (receivables, inventory, M3, VAT, M4, M4.1, stock-concurrency, security-regression, series, soft-delete, JWT middleware, storage). New in M4.1: statement covers all invoices with aging buckets; partial payments / allocations / credit notes / on-account receipts match both balance functions; supervisor approval policy (reason, self-approval, concurrent approvals); transfer validation, commitment and cancel; back-order lifecycle and double-request race; customer scope (beat plan, territory from the database, production fallback).
- Reconciliation endpoints against the reference algorithms: identical sets (96-123 drift rows, 12-17 receivable violations on the test DB); bulk outstanding vs `getCustomerBalance`: 0 mismatches.
- Web and mobile `tsc --noEmit`: clean.
- **Not automated**: keyset paging of the bootstrap beyond one page (the 10,000-product dataset was not re-run), the React screens, the Android build.

## 3. Browser-tested (real browser, database checked)
- Transfer creation refused at 999 units (message shows free and committed quantity); 8-unit transfer approved; a second 5-unit transfer refused (2 available, 8 committed); cancel through the in-page dialog (empty reason refused, then cancelled, audited); stock unchanged.
- Partial fulfilment with partial enabled: 10 of 14 delivered; the back-order card showed ordered 14 / delivered 10 / outstanding 4; "Create follow-up order" created the follow-up order (a double click first created two orders, found by the test, fixed on the server and by a ref guard, covered by an automated concurrency test).
- Supervisor reconciliation: admin got "approval reason of at least 10 characters" and then `SELF_APPROVAL`; the supervisor approved a count recorded by someone else (van 5 -> 4, audit shows the supervisor, reason and role); the second click got `INVALID_STATE`. A count for a van that already has negative stock cannot be corrected by a negative delta (`INSUFFICIENT_STOCK`), which is a known edge, not fixed.
- Fulfilment page with 302 territories and 300 warehouses: renders; opening the territory list takes about 1 second for 20 selects (it froze for over 45 seconds before).
- GRN triple click: before the fix three GRNs (CSRF race hid it earlier); after the fix exactly one GRN with the client request id recorded.
- Not browser-tested this round: the pending-conflicts banner on the fulfilment page (no conflict was pending when it was added; the code is typechecked), PDC dialogs and opening-balance dialogs (code converted and typechecked; dialog visibility verified on the transfer and back-order pages only), the Receivables reverse reason box after the dialog change.

## 4. Emulator-tested (Android x86_64, signed release build, Metro stopped)
- Release APK signed with an external **test** key (certificate checked with `apksigner`), `usesCleartextTraffic` forced on by a temporary overlay for the local http API (overlay deleted), insecure-URL flag logs `[SECURITY]` warning.
- Fresh install, login, **automatic initial sync** with no tap: banner "Synced 21:34 - 2 customers, 6 products, 2 van lines".
- Customer Detail vs web vs database for the same customer: credit limit AED 100,000; open invoices (4) AED 705; unapplied receipts AED 100; unapplied credit notes AED 80; debit notes owed AED 63; PDC in hand AED 180; aging 705 / 0 / 0 / 0; current balance AED 588 and available credit AED 99,412; all equal the receivables screen and `getCustomerStatement`. A second customer matched too (balance 643 = invoices 538 + debit note 105).
- Scope: after the fix an out-of-scope customer was removed from the device by the next complete sync (2 -> 1).
- Offline: network off, force-stop, restart: cached profile, customers and the cached statement shown as "Offline copy <time>".
- Earlier in the day, same signed-key family: the earlier x86_64 debug-signed release passed offline restart with queued data (M4).
- **Mistake found and corrected during testing**: the first "release" runs after `adb install -r` were actually still the older debug-signed APK (the install failed with `INSTALL_FAILED_UPDATE_INCOMPATIBLE` and I had not read the output). Results above are from the verified new build (`lastUpdateTime` and bundle contents checked).
- **ARM64-only APK**: installs on the emulator but crashes at start (`SoLoader: couldn't find DSO libreactnative.so`; the emulator's primary ABI is x86_64 and the package has only arm64 libraries). This says nothing about a real ARM64 phone, and it also means the ARM64 build has not been run anywhere.

## 5. Physical-device-tested
**None. No physical Android device was available, so nothing in this report is a physical-device result.** Mandatory before commercial release (checklist in `ANDROID_RELEASE.md`).

## 6. Production-ready
- Server logic: supervisor approval policy, transfer validation and cancel, back-orders, SQL reconciliations, rate limits, CSRF and double-submit fixes, customer scoping: automated tests and browser checks pass; migrations (`stock_conflicts`, `order_backorders`) are additive and applied to scratch databases only.
- **Not production-ready**: the mobile app (no physical device, no production keystore, no HTTPS endpoint, no Play signing), Bluetooth printing (not implemented), anything depending on the unapplied migration-drift SQL.

## 7. Remaining blockers
1. **Physical Android device testing** (ARM64 install, startup, login, sync, offline, GPS, camera) and a production keystore with Play signing.
2. **HTTPS API in production** (certificate, reverse proxy, HSTS, CORS) and the build-time URL; `-PallowCleartext` opt-in did not change the manifest in testing (investigate or replace by a dedicated build type).
3. **Bluetooth printing**: library choice verified on npm, native build, real printer tests, Arabic rendering (proposal only).
4. Hand-tapped mobile coverage still missing for New Order, Collections, Returns, Van Unload, Stock Count and End-of-Day screens (last exercised through the dev harness and queue code paths), plus image upload.
5. Mobile `/api/credit/aging` still counts only the salesman's own orders (no longer used by the app, but still exposed); the customers dashboard tile shows 1 where the list shows 2 (different scope queries).
6. Receivable data inconsistency risk: the sync-delivered balance is correct at sync time and the statement refreshes online, but a salesman who stays offline sees the last synced figure (marked "Offline copy" only on the detail screen).
7. Price lists and promotions delivered 0 in the test data (no data); not validated with real price lists.
8. Migration drift SQL still unapplied (needs your approval and a backup-first rollout); 6 orphan rows on the copy.
9. Per-user rate limits and CPU/memory under load not measured; no monitoring, backup or restore plan.
10. Counts for a van with negative stock cannot be approved (negative-delta edge); stock-conflict badge in the navigation is missing.

## Files
Server: `services/{receivables,customerScope,backorderService,inventoryService,fulfillmentService,stockLedgerService,permissionMatrix,settlementService}.js`, `routes/{mobile,sync,inventory,stockLedger}.js`, `index.js` (CSRF reuse), tests `m41.test.js`, `inventory.test.js`, scripts `outstanding-equivalence.js`. Schema: `OrderBackorder`, migration `20261107120000_backorders`. Web: `components/{confirm-dialog.tsx,use-submit-guard.ts}`, `lib/api.ts`, fulfilment / warehouse / reconciliation / opening-balances / PDC / load-requests / settlements / returns / GRN / unload / collections pages and eight delete pages, `middleware.js` removed. Mobile: `services/{api,apiSecurity,syncEngine,syncStatus}.ts`, `contexts/AuthContext.tsx`, `repositories/CustomerRepository.ts`, `components/SyncStatusBanner.tsx`, Dashboard / Customers / Customer Detail screens, `android/app/build.gradle`, `AndroidManifest.xml`, `android/.gitignore`. Docs: `ANDROID_RELEASE.md`, `BLUETOOTH_PRINTING_PROPOSAL.md`, this report. Databases (scratch): `vansales_test` (active), `vansales_browser`, `vansales_perf`, `vansales_driftcopy`. Test signing key and properties live in `D:\vsNG1\secrets-m41` (outside the project, test only).
