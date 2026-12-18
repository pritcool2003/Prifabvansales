# M4.2.3 Post-migration application smoke test

Date: 2026-11-19. Target: development database `vansales` (PostgreSQL 15.18, Docker `vansales-db`, host port 5433).
**Overall result: BLOCKED.** The reconciliation workflow cannot run against `vansales` at all, because the application expects columns that exist only in the six still-pending migrations. This is **not caused by the new foreign key** and the foreign key is intact. Per your instruction ("if the application workflow cannot safely create and discard test records, stop and report the blocker") I stopped before starting any service or writing any row. Nothing was created, changed or deleted in any database, no migration was applied, no `VALIDATE CONSTRAINT` was run, no Git, no M4.3.

## 1. What the application workflow is (task step 1: inspected)
| Item | Finding |
|---|---|
| Create | `POST /api/stock-ledger/reconciliations` (mounted at `server/index.js:588` behind `authenticateToken`), permission `STOCK_ADJUST`; calls `stockLedgerService.createReconciliation` |
| Read | `GET /api/stock-ledger/reconciliations`, permission `STOCK_VIEW` (`routes/stockLedger.js:113`) |
| Approve / reject | `PATCH .../:id/approve` and `/reject`, permission `STOCK_RECONCILE_APPROVE` and role ADMIN, ACCOUNTANT or SUPERVISOR |
| Validation on create | `items` must be a non-empty array; counted quantities non-negative integers; `warehouseId` required when damaged/expired are reported; 409 if the salesman already has a PENDING reconciliation or one for the same business date; count must cover every line with stock or movement unless `allowPartial` |
| Discard | **There is no public delete or discard endpoint.** The only caller of `deletePendingReconciliation` is the settlement update path (`settlementService.js:361-363`, when an end-of-day settlement is re-counted). It deletes the items explicitly, then the parent, in one transaction, and refuses approved reconciliations (409) |
Consequence for this test: a discard through "the supported application workflow" means creating an end-of-day settlement that owns a pending reconciliation and then updating it. And because the service deletes the items itself before the parent, **the application never exercises the foreign key's cascade**; cascade can only be shown by deleting the parent directly in SQL (done on the restored copy, M4.2.2 section 5).

## 2. Why it is blocked (measured, read-only)
Method: the application's own generated Prisma client, connected as the read-only role `vansales_audit_ro` (cannot write), ran the same queries the workflow runs. No server was started.
| Query (used by) | Result | Missing column |
|---|---|---|
| `user.count` (login path) | OK, 7 users | - |
| `vanStock.findMany` (create) | OK | - |
| `stockReconciliation.findMany` (GET list, create pre-checks) | **FAIL `P2022`** | `stock_reconciliations.period_start` |
| `stockReconciliation.findFirst ... orderBy periodEndSeq` (create) | **FAIL `P2022`** | `stock_reconciliations.period_start` |
| `stockReconciliationItem.findMany` | **FAIL `P2022`** | `stock_reconciliation_items.transfers_in` |
| `stockLedger.aggregate _max seq` (first step of create) | **FAIL `P2022`** | `stock_ledger.seq` |
The Prisma schema diff of `vansales` (`prisma migrate diff`, read-only) lists the gap: new columns on `stock_ledger` (`from_location`, `seq`), `stock_reconciliations` (`period_*`, `warehouse_id`, `adjustment_posted_at`), `stock_reconciliation_items` (transfers, adjustments, damaged/expired), `end_of_day_settlements.stock_reconciliation_id`, plus `orders`, `load_requests`, `warehouse_stocks`, `pdcs`, `collections` and others, and 11 missing tables. All of them belong to the six pending migrations (`receivables_pdc_lifecycle`, `inventory_integrity`, `ledger_sequence`, `m3_fulfillment_openings_finance`, `stock_conflicts`, `backorders`).
**The failure predates and is independent of the foreign key:** the missing columns were already in the schema diff before the FK migration ran, and the FK migration touches none of them. The database was therefore already unable to serve this workflow; only a test could show it.
Why not work around it: substituting raw SQL inserts and deletes for the application would test nothing about the application, and applying the six migrations is outside this test's boundaries.

## 3. Results per check
Legend: PASS, FAIL, BLOCKED, NOT TESTED.
| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Inspect reconciliation API, service, validation, authorization | **PASS** | section 1 |
| 2 | Review current database state | **PASS** | 0 reconciliations, 0 items, 25 foreign keys, 12 finished migrations, 77 tables, 7 users, 2 products, 0 orders |
| 2b | Backup before writes | **NOT TESTED** (not needed: no writes were made). The pre-migration backup and its manifest remain in `D:\vsNG1\backups\m422-vansales-20261119` |
| 3 | Start the minimum local services | **NOT TESTED** (deliberately not started: the blocker is independent of services). Ports 3000 and 3001 were already served by node processes (PID 31220, 30488) that I did not start and did not touch; whether they point at `vansales` was not checked |
| 4a | Create a pending reconciliation through the API | **BLOCKED** | `stock_ledger.seq` missing (first statement of create) |
| 4b | Create its items | **BLOCKED** | `stock_reconciliation_items.transfers_in` etc. missing |
| 4c | Retrieve reconciliation and items | **BLOCKED** | list query fails with P2022 |
| 4d | Discard the pending reconciliation through the supported workflow | **BLOCKED** | needs the settlement flow, which also needs `end_of_day_settlements.stock_reconciliation_id` (pending) |
| 4e | Confirm items are removed on discard | **BLOCKED** | depends on 4d |
| 4f | Query-level probes against the app's Prisma client (4 of 6 queries) | **FAIL** | P2022 as in section 2; cause is the pending migrations, not the FK |
| 5 | Foreign key present with intended cascade | **PASS** | `stock_reconciliation_items_reconciliation_id_fkey`, `ON DELETE CASCADE ON UPDATE CASCADE NOT VALID`, `convalidated = false` (catalog read on `vansales`) |
| 5b | Cascade behaviour exercised on `vansales` | **NOT TESTED** (no rows; and the app never uses the cascade). Proven earlier on the restored copy only |
| 6 | No leftover test reconciliation records or items | **PASS** (trivially: none were created; 0 and 0) |
| 7 | Six migrations still pending, history unchanged | **PASS** | 12 finished rows, same as after the approved apply; the six names are the ones in `prisma migrate status` after that apply |
| 7b | `VALIDATE CONSTRAINT` not run | **PASS** | `convalidated = false` |
| 8 | Stop only services started for this test | **PASS / not applicable** (none started) |
| 9 | Login, approval, rejection, settlement and mobile sync flows against `vansales` | **NOT TESTED** |

## 4. Does this change the verdict on the migration?
No. The migration itself remains correct and reversible, and nothing here shows any harm from it. What this test adds: **`vansales` is a development database that is behind the application's schema, so it cannot run the application's inventory, reconciliation, settlement, PDC and fulfilment features at all**, with or without the foreign key. Applying the FK migration first did not make that better or worse. It also means the earlier statement "app smoke test pending" cannot be satisfied on this database until the schema catches up.

## 5. Options (nothing below has been started; each needs your approval)
| Option | What it means | Boundary it needs lifted |
|---|---|---|
| **A. Rehearse the six pending migrations on a disposable restored copy, then smoke-test the app against that copy** (create, read, discard through settlement, cascade, no leftovers) | Gives the full application evidence without risk to `vansales`. Also tests, for the first time, that the six apply cleanly after the FK exists | Use a database other than `vansales`; apply the six migrations to the copy (not to `vansales`) |
| **B. Apply the six migrations to `vansales` in sequence, then run this smoke test as written** | Brings the dev database to the application's schema. Each migration needs its own review; a fresh backup and rollback plan first | Lift "do not apply the six pending migrations" |
| **C. Run the repository's automated reconciliation tests** (`server/m421.test.js` etc.) | These build isolated databases from all migrations and already exercised create, discard, and the FK path | Touches scratch databases on the PostgreSQL 18 cluster, not `vansales` |
**Recommendation: A first, then B.** A needs no change to `vansales`, answers this task's question completely, and tells you whether B is safe. Do not run B before A.

## 6. Operational findings
- `vansales` is 6 migrations behind the application; the reconciliation, settlement, ledger and several other features raise `P2022` against it (recorded in `DATA_OPERATIONS.md`).
- The application never exercises `ON DELETE CASCADE`; that safeguard protects only manual or future deletes.
- Pre-existing node processes occupy ports 3000 and 3001; any later test must either use them knowingly or pick other ports.
