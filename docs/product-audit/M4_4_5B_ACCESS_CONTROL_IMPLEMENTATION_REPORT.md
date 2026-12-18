# M4.4.5B Access-Control Correction: implementation report

Date: 2026-11-20. Scope: salesman-facing statement and ledger disclosure, mobile statement cache, queue ownership containment. No schema or migration change, no change to collection creation, idempotency, receipt numbering or posting. Stopped after this report; M4.4.5C, D and M5 not started.

## 0. State on resumption (disclosure)
This session resumed after a file restore. On disk I found the server and mobile edits of this correction already present (`receivables.js`, `mobile.js`, `api.ts`, `AuthContext.tsx`, `syncEngine.ts`, `CustomerDetailScreen.tsx`) but **three pieces missing**: the modules they import (`statementCache.ts`, `queueOwnership.ts`) and the new tests. I kept the existing edits, reviewed them against your decisions, created the two missing modules to match their call sites, and rebuilt the tests. The earlier failing-first log from before the restore is preserved at `D:\vsNG1\backups\m445b-access-20261120\evidence\failing-first\` (7 of 12 failed on the original code in that earlier test version); the evidence for the rebuilt tests is under `...\failing-first-new\`. One of my commands in this session included a `git status` call that the permission system blocked; it did not run, and no Git operation took place.

## 1. Files and backups
Backups of the pre-correction originals: `D:\vsNG1\backups\m445b-access-20261120\before\` (`receivables.js`, `mobile.js`, `api.ts`, `AuthContext.tsx`, `syncEngine.ts`, `CustomerDetailScreen.tsx`, the two M4.4.5B test files, `m445a-mobile-collection-guards.test.js`, three docs). Snapshot of the finished implementation with hashes: `...\impl-snapshot\`, `...\evidence\impl-snapshot-hashes.txt`.
| File | Change |
|---|---|
| `server/services/receivables.js` | `getCustomerStatement(..., opts)`: with `opts.ownerSalesmanId` only own invoices and own receipts are listed, other salesmen's open invoices become `otherOpenInvoices {count, outstanding}`, customer-level note lists withheld; `balance` and `aging` unchanged. No opts = unchanged (office routes, M4.1 tests) |
| `server/routes/mobile.js` | statement and ledger: customer must also be in the salesman's territory (`salesmanMayCollectFrom`, the collection rule); ledger limited to own invoices and own collections, collections as a whitelist |
| `mobile-app/src/services/statementCache.ts` (new) | account-scoped cache, never served after 401/403/404, clearing |
| `mobile-app/src/services/queueOwnership.ts` (new) | per-request owner stamps and ownership resolution |
| `mobile-app/src/services/api.ts`, `contexts/AuthContext.tsx` | `getStatement` uses the scoped cache; login activates the account, logout deactivates |
| `mobile-app/src/services/syncEngine.ts` | stamps owner before queueing (fails closed without an account); only own items processed, listed, retried, changed, discarded |
| `mobile-app/src/screens/customers/CustomerDetailScreen.tsx` | invoice count from `balance.openInvoiceCount` (customer-wide) |
| `server/m445b-access-scope.test.js` (new, 12), `server/m445b-access-mobile.test.js` (new, 13) | regression coverage |
| `server/m445b-collection-entry-safety.test.js` | E4 updated (section 7) |
| docs | `TESTING_STRATEGY.md`, `DEVELOPMENT_CHANGELOG.md` appended |

## 2. Endpoint-level authorization (VERIFIED by tests)
| Role | `/api/mobile/customers/:id/statement` and `/ledger` |
|---|---|
| SALESMAN | customer must be in the beat-plan/territory scope **and** in the salesman's own territory (404 otherwise, also without a territory); own detail only (below) |
| ADMIN, ACCOUNTANT | unchanged: any customer, every invoice and receipt |
| SUPERVISOR, AUDITOR, WAREHOUSE | 403 (unchanged); unauthenticated refused |

## 3. Response changes for a SALESMAN
- **Statement**: `openInvoices` = own invoices only; **new** `otherOpenInvoices` with exactly `count` and `outstanding` (no id, number, owner or list); `recentReceipts` and `unappliedReceipts` = receipts the salesman collected; `unappliedCredits` and `openDebits` lists empty (customer-level notes; their totals remain in `balance`); `balance` and `aging` identical to the office view; the body contains no colleague invoice number, id, order id, receipt number or salesman id (checked by string search); no key from `receivedById, clientRequestId, pdcId, salesmanId, appliedById, userId, order, deletedAt, allocations, updatedAt` at any nesting depth.
- **Ledger**: own invoices (`id, invoiceNumber, invoiceDate, status, grandTotal, paid, outstanding`) and own collections as `id, receiptNo, method, amount, refNo, invoiceId, collectedAt, createdAt`; `totalOutstanding` now sums own invoices only. The mobile app reads only the customer credit figures from it.
- ADMIN and ACCOUNTANT responses are unchanged (no `otherOpenInvoices`, raw collection rows).
- The aggregate cannot authorize anything: it carries no identifier, and collection against a colleague's invoice still gives 404 `INVOICE_NOT_FOUND`.

## 4. Beat plan versus territory (stricter rule, discrepancy kept)
Reading scope (beat plan first, else territory) and collection scope (territory only) still differ. Rule applied: **both must allow it**. A beat-plan customer outside the territory is refused, and a territory customer not on an existing active beat plan is refused (P10). Unresolved: whether a beat plan should be able to grant collection rights outside the territory is a business decision, not changed.

## 5. Cache behaviour (executed tests K1 to K9)
Key `customerStatement:v2:<accountId>:<customerId>`. Network failures and 5xx serve the same account's own copy (labelled cached with its time); 401, 403 and 404 surface the error and remove the entry; other client errors and a missing account id never use the cache. Logout removes every statement and ledger entry of every account and the legacy account-less keys; signing in as a different account clears first, the same account keeps its cache. Sequence account A, logout, account B tested with network failure, 404, 403 and 500; a device whose cache was never cleared (older app version) is cleaned at B's activation. Original code, same sequence (`failing-first-new\original-cache-demo.txt`): B was served A's statement (including the other salesman's invoice number) after 404, after 403 and offline.

## 6. Queue ownership and containment
Inspection: the sync queue table has no owner column, only `sync_queue` is created in `syncEngine.queueSync`, a sync run pushed every pending item under whichever token was active, and nothing cleared the queue or local data at logout. A local owner column needs a schema change, so containment uses a side store: `queueOwner:v1:<requestId>` = account id, written **before** the queue row exists; `queueSync` refuses to queue when the account is unknown (fails closed). A run sends only items stamped with the signed-in account; others are not sent, not changed, not deleted, not reassigned; they are counted in the sync message ("kept until that account signs in"). Own-item checks guard list, retry, update, amend and discard. Tests Q1 to Q4 (executed ownership logic plus static wiring) show account A's items are not processable for account B and return to A on A's next sign-in; schema unchanged; logout deletes nothing.
**Blockers and limits (not fixed, reported)**: (1) items queued **before** this change have no stamp and are held back for every account until a decision on adoption; this can pause an offline salesman's old work after the update. (2) The local WatermelonDB records (customers, orders, collections lists) are not partitioned per account; B can still see A's local customer list on a shared device. Both need a separate, approved local-schema or partitioning milestone (proposed, not implemented). (3) Stamps are never removed (small, grow slowly).

## 7. Tests and evidence
Failing-first on the original server code (`failing-first-new\`): 9 of 12 database tests failed (P3, P7, P8 pass because balance, aging, office access and denials were already correct); static mobile wiring tests K8, K9, Q3 failed on the original files.
M4.4.5A/B updates: only `m445b-collection-entry-safety` **E4** changed. Old: the statement lists a colleague's invoice and the form must explain the 404 (documented limitation). New: the invoice is not offered, its number is absent from the body, it is only counted (`otherOpenInvoices` 1 and 70), and the server still returns 404 `INVOICE_NOT_FOUND` with nothing changed (the original refusal assertion is kept). No other earlier test was edited.
Requirement coverage: 1 P1; 2 P2; 3 P3; 4 P4; 5 P5; 6 P6; 7 P7; 8 P8; 9 P9; 10 P10; 11 P11; 12 K1, K6, K7; 13 K2, K3, K4; 14 K5 to K8; 15 Q1 to Q3; 16 the unchanged `m445a` (31), `m445b` entry guards (20) and entry safety (7), `m442`, `m441-collection-put`, `m441-pdc`, `receivables`, `m41`.

## 8. Reliability and isolation (`evidence\reliability\`)
| Gate | Result |
|---|---|
| Runner self-check | each of 11 files OK, all together 145; negative control detected a wrong count |
| Affected files (11 files, 145 tests) | **10 of 10** consecutive passes, `tests=145 pass=145 fail=0`, exit 0 (22:33 to 22:46) |
| Full isolated suite (39 files, 383 tests) | **5 of 5** consecutive passes, `tests=383 pass=383 fail=0`, exit 0 (22:46 to 23:09); file count gated at 39 |
| Mobile, server, web typecheck | exit 0, 0, 0 |
| Lint (`npm run lint`, web only) | exit 0, pre-existing warnings only; `tsconfig.json` sha unchanged `29ca81d6fb83a312` |
| Frozen files after the loop | 0 differences (23 files) |
No failed loop run occurred. Earlier failing runs are the intended failing-first evidence only.
**Isolation**: the preflight probe (run through `scripts/run-tests.js` before the loop, at its start and end) reported `host=127.0.0.1 port=55436 database=vansales_t_<id>` equal to `current_database()`, `DIRECT_URL=DATABASE_URL`, `system_identifier=7709887643912527906`; parent `DATABASE_URL`/`DIRECT_URL` removed. Each database test also asserts its database name. After the runs the scratch cluster holds `postgres`, `vansales_deploycheck`, `vansales_rehearsal` (pre-existing) and the template; no `vansales_t_*` leftovers. Every database-capable file ran through the runner; direct `node --test` was used only for `m445b-access-mobile.test.js` and the static guard files, whose imports are `fs, path, vm, node:test, assert, typescript` only. The failing-first swap temporarily put the original server and mobile files in place and restored them; hashes matched afterwards.

## 9. Confirmations
Real `vansale` database, production and the M4.4.1 scratch database not accessed; the earlier unconfirmed incident not investigated; `.env` untouched; no migration or schema change; no Git operation; no M4.4.5C, D or M5 work.

## 10. Work needing a separate milestone
(a) Local database and queue partitioning per account, with an owner column and migration, and an adoption or recovery rule for pre-change queue items. (b) Decision on beat plan versus territory collection rights. (c) Server-side repair of stuck `IN_PROGRESS` idempotency keys (from M4.4.5B). (d) Removing stamps for finished items.

## 11. Not run
Emulator, device, browser and production testing: **NOT RUN**. The mobile screens and wiring are guarded and their logic executed in tests, never rendered. Suggested manual checks (none executed): account A online, logout, account B offline on the same customer shows no statement; B receives 404 for a customer outside the territory; A's queued item is not sent while B is signed in and is sent after A signs in again.

## 12. Stop
Awaiting your review. Do not start C, D or M5 without separate approval.
