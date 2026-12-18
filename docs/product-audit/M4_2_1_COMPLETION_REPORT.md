# M4.2.1 Completion report: mobile transaction reliability and data integrity

Date: 2026-11-19. M5 was **not** started. Git was **not** initialised. No production database was touched and no migration drift SQL was applied. All database work used a **scratch PostgreSQL cluster created for this milestone** (`localhost:55432`; your existing local cluster on port 5432 was not used). Backups before modification: `D:\vsNG1\backups\m421b-20261119-151314\src-before-m421b.tar` (plus the earlier `m421-20261107-004046`). Nothing below is claimed as passed unless it was executed in this session; what was not executed is stated.

Note on starting state: the working tree already contained an earlier, partly finished M4.2.1 attempt (code for Priorities 1-5, `server/m421.test.js`, `scripts/run-tests.js`, a migration). I reviewed it, found gaps (section 2), completed them, ran everything, and rebuilt and hand-tested the app.

## 1. Summary of outcome
| Priority | Result |
|---|---|
| 1. New Order customer id | **Fixed, rebuilt, and verified by hand on the emulator**: valid order from a synchronised customer reached the server with the correct customer, total and stock movement; no `CUSTOMER_NOT_FOUND`. The same defect class was found and fixed in three more places. |
| 2. Unsynced work protection | **Implemented; hand-verified on the emulator** (warning, counts and types, Cancel, queue preserved, login, sync). |
| 3. Expired session | **Implemented; hand-verified on the emulator** for 401 (message, queue preserved, no retry loop, re-sign-in resumes sync). 403 vs 401 verified at HTTP level and by automated source guards. |
| 4. Sync Center feedback | **Implemented; every state seen on the emulator**; overlap protection verified by log counts. |
| 5. Reconciliation orphan defect | **Fixed and tested** (transaction, row lock, audit entry, foreign key). Existing orphans in any real database are **not** cleaned (needs approval). |
| 6. Test isolation | **Implemented and evidenced**: isolated database per file; 116/116 in 4 quiet parallel runs. Failures under saturated CPU are characterised as Prisma 5 s transaction time-outs. |
| 7. Backup security | **Exposure confirmed** (process-list argument channel of the original script; at-rest copy of `.env` inside an old backup tar; JWT secret in test sources). Credential handling fixed; **rotation required, not performed** (needs your approval). Backup/restore repeated on scratch databases: identical. |

## 2. Priority 1 detail
- **Reviewed:** whole New Order screen and every customer reference on mobile (full table in `M4_2_1_MOBILE_REGRESSION_MATRIX.md` section 1). Rule enforced: local WatermelonDB `id` and `serverId` are never interchangeable (`customerIdentity.ts`; `requireServerCustomerId` refuses a customer that has not synced).
- **Found in this audit, fixed here (not fixed by the earlier attempt):**
  1. `PromotionEngine` customer scope used the local id against server ids.
  2. `NewCollectionScreen` customer picker sent the local id.
  3. `NewReturnScreen` customer **and product** pickers sent local ids.
- **Regression tests** (`server/m421.test.js`, all passing): identity helper (server id wins, local id never a fallback, unsynced customer refused), `getServerRef` (local record, unsynced record, plain API row), screen source guards for New Order, Collections, Returns and promotions, server refusal of an order carrying a local id and acceptance of the server id. These are source-level and pure-function tests because the project has no mobile UI-test runner; they do **not** replace the emulator run.
- **Rebuilt:** x86_64 release APK from current source, signed with the M4.1 **test** key, sha256 `1c7025abac9bd704…`, build log `D:\vsNG1\gradle_build_m421.log`. Pointed at the scratch API with the insecure-API opt-in and a temporary cleartext manifest overlay (needed because there is no HTTPS endpoint on the emulator); the overlay was removed and the release preflight passes again (19 checks, 3 warnings with an HTTPS URL). This APK must never be distributed.
- **Emulator run (hand-driven, fresh install):** customer picked from the list, 4 x water + 2 x juice, review totals 19.00 + VAT 0.95 = **19.95**, submit, sync. **Scratch database checked directly:** `orders` has `SO-25-00001` with `customer_id` = the server id of the customer, `CONFIRMED`, `VAN_SALE`, total 19.95; items 4 @1.50 and 2 @6.50 with server product ids; van stock water 48 -> 44 and juice 48 -> 46; `stock_ledger` has two `SALE` rows (4 and 2). The customer ledger and pricing requests returned 200 (they were 404 before).
- **Acceptance:** met on the emulator: a synchronised customer completed a valid order without `CUSTOMER_NOT_FOUND` or wrong pricing/customer reference.
- **Observed, unchanged:** after "Order Created" the order waits as Pending until the next sync cycle; it is not pushed immediately. Listed as a usability item.
- **Not done:** saving a Collection and a Return end-to-end (the scratch data has no invoice to select). Only the pickers were verified (they now put the server customer id and server product id in the field).

## 3. Priority 2: logout protection
Implemented in `ProfileScreen.tsx` with `syncEngine.getUnsyncedSummary()`. Emulator, airplane mode: offline order queued; Logout showed "1 unsynced transaction - 1 orders - Logging out does NOT synchronise this work...", **Cancel** (stayed signed in) and **Log out anyway** (to the login screen). The queue is never cleared by the logout path (automated source guard asserts no queue-clearing calls). After reconnecting and signing in, the order synchronised: `SO-25-00002`, total 4.73, stock 44 -> 41. Not tested: several transaction types at once; logout during a running sync.

## 4. Priority 3: expired session
Server answers 401 (codes `AUTH_REQUIRED`, `AUTH_EXPIRED`, `AUTH_INVALID`) for missing/invalid/expired tokens and 403 only for permission errors (and CSRF failure). The mobile client treats only 401 after a failed refresh as session expiry (`notifySessionExpired`); the sync engine stops without touching the queue and does not send requests without a stored token. Emulator: API restarted with a different `JWT_SECRET`; the app returned to sign-in with "Your session has expired. Sign in again to continue. Work saved on this device is kept and will sync after you sign in."; the server saw 5 requests in total and nothing further in the next 30 s (no retry loop); after signing in, the queued order synchronised (`SO-25-00003`, 13.65, stock 46 -> 44). HTTP check: salesman on an admin endpoint **403**; no token and bad token **401**. Not tested: natural 15-minute expiry with a valid refresh token; a 403 appearing inside the app. Defect **D2** of M4.2 (403 on bootstrap after a database change) was not reproduced or root-caused here; under the new rule a 403 is shown as an ordinary sync failure and does not log the user out.

## 5. Priority 4: Sync Center
All seen on the emulator: pending counter, "Sync in progress…" (button disabled), "Sync succeeded at …", "Retry started…" / "Retry finished at …", "Sync failed: Network request failed. Pending work is kept.", and the supervisor conflict banner with the Conflict card (reason, action, Retry, Discard). A genuine conflict was produced (offline order for 5 water, then van stock zeroed in the scratch database). Three rapid taps on Sync Now = one sync; two rapid taps on Retry = one sync (log counts). Defects **D3** and **D5** of M4.2 are closed. Open cosmetic item: "1 item need review" (should be "needs").

## 6. Priority 5: reconciliation orphan defect
`deletePendingReconciliation` now runs in one transaction: row lock (`FOR UPDATE`), re-read, refuse if `APPROVED` (409 `INVALID_STATE`), delete items, delete the reconciliation, write a `RECONCILIATION_DISCARDED` audit entry; it can join an outer transaction. Migration `20261107140000_reconciliation_items_fk` adds the foreign key `ON DELETE CASCADE`, created `NOT VALID` so existing orphan rows cannot block it. Tests (all passing): pending deletion removes items and parent; no orphan rows afterwards (orphan count unchanged); approved reconciliation cannot be deleted and keeps its items; 8 concurrent deletions: exactly 1 deletes, no errors, 1 discard audit entry; creation audit history preserved; missing id is a no-op; outer-transaction rollback restores parent and items; the database rejects an item with no parent. Approved historical data is never deleted. **Not done:** the migration has not been applied to your local or any real database, and existing orphan rows (if any) have not been checked or cleaned; that read-only check on the real database needs your approval (see section 9).

## 7. Priority 6: test isolation
See `M4_2_1_TEST_ISOLATION.md`. Evidence: shared database + concurrent `m3`/`m41`: **fail 3/3**; same files shared but serial: **pass 3/3**; isolated database per file, parallel, quiet machine: **116/116 in 4 of 4 runs**; serial isolated: 116/116. A saturated host causes failures even with isolation; the captured logs attribute all of them to Prisma's 5-second interactive-transaction limit expiring (`Transaction already closed ... 5000 ms ... 15184 ms passed`). Earlier uncaptured failures (while the emulator ran) are inferred, not proven, to be the same cause.

## 8. Priority 7: backup security
See `M4_2_1_BACKUP_SECURITY.md`. Confirmed exposure channels: original script put the password in the `pg_dump` argument list (demonstrated); the project `.env` (with the DB password and JWT secret) is inside `backups\baseline-20261106\project-src.tar`; the JWT secret was a literal in three tests and a scratch script (now removed from source) and was partly printed in this session. Not found in logs, dumps, manifests, documents or the PowerShell history. **Rotation of the JWT secret (before any pilot) and of the database password (if it protects anything beyond this local database) is required; nothing was rotated.** Backup and restore repeated on scratch databases: backup OK, restore checksum verified, 88/88 tables, 18/18 migrations, 48/48 foreign keys, 313/313 indexes identical; refusal of a non-isolated target name confirmed; password-file mode confirmed.

## 9. Verification run in this session
| Check | Result |
|---|---|
| Server tests, isolated database per file, 4 parallel (final run) | **116 / 116 pass** (14 files, 82 s) |
| Same, 3 further quiet runs and 1 serial run | 116 / 116 each |
| Web TypeScript check | clean |
| Mobile TypeScript check | clean |
| Mobile release preflight (HTTPS URL, no overlay) | passed, 19 checks, 3 warnings |
| Emulator workflows | New Order, logout protection, offline order + logout + login + sync, expired session, Sync Center states, Collections and Returns pickers (section 2-5) |
| Physical device | **none; not tested** |

## 10. Outstanding pilot blockers and approval requirements
**Blockers (the pilot must not start until closed):**
1. **Physical ARM64 device validation** on at least two devices (checklist in `M4_2_ANDROID_TEST_MATRIX.md` section 2). Nothing in M4.2.1 was run on a phone.
2. **Hand tests still missing** on the emulator and devices: Collections save, Returns save, Van Unload, Stock Count, End-of-Day, image upload, Orders history screen, natural token refresh, logout with mixed transaction types. The D1 lesson stands: API tests do not catch screen-level mistakes.
3. **Production HTTPS API, signing key and Play enrolment**: not created (needs your approval and infrastructure). The only APK built is a test-key, insecure-API emulator build.
4. **Credential rotation** (JWT secret; database password if shared) and removal/protection of the old backup tar that contains `.env`.
5. **Database safety**: scheduled backups, off-site copy, restore drill at production size, PITR decision. Only scratch-size drills were done.
6. **Reconciliation orphans**: apply migration `20261107140000` and run the read-only orphan check on the real database (approval required); the migration drift plan of `M4_2_MIGRATION_DRIFT_ASSESSMENT.md` is still awaiting your approval.
7. **Bluetooth printing**: not implemented.

**Non-blocking, open:** order is pushed on the next sync cycle rather than immediately after "Order Created"; "1 item need review" wording; D2 not root-caused; CI wiring for the isolated test runner; the test-suite saturation limitation.

**Approvals I need from you:** (a) rotating the JWT secret and database password, and deleting or locking down `backups\baseline-20261106`; (b) applying the reconciliation foreign-key migration and running the read-only orphan check on the real database; (c) a physical device (or a testing partner) and printer models; (d) infrastructure (domain, TLS, signing key); (e) the migration drift plan.

## 11. Files changed or added in M4.2.1 (this session on top of the earlier attempt)
Mobile: `services/customerIdentity.ts` (`getServerRef`), `screens/collections/NewCollectionScreen.tsx`, `screens/returns/NewReturnScreen.tsx`, `screens/orders/CreateOrderScreen.tsx` (promotion scope). Server: `server/test-env.js`, `soft-delete.test.js`, `storage.test.js`, `middleware-jwt.test.js` (no secret literal), `m421.test.js` (+3 tests). Scripts: `scripts/run-tests.js` (full failure logs), `scripts/backup-postgres.js` (file mode 0600), `package.json` (`test:server`, `test:server:serial`, `test:m421`), `scratch/test_edge_jwt.js`. Docs: this report, the regression matrix, `M4_2_1_TEST_ISOLATION.md`, `M4_2_1_BACKUP_SECURITY.md`, `DATA_OPERATIONS.md`, `TESTING_STRATEGY.md`, `DEVELOPMENT_CHANGELOG.md`. Outside the project: `D:\vsNG1\scratch-pg` (scratch cluster), `D:\vsNG1\secrets-m421` (throw-away scratch passwords, not for reuse), `D:\vsNG1\backups\m421-drill`, build and test logs in `D:\vsNG1`.
