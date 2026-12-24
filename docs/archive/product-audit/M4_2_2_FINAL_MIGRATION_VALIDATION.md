# M4.2.2 Final migration validation: `20261107140000_reconciliation_items_fk`

Date: 2026-11-19. Target: database `vansales`, PostgreSQL 15.18, Docker container `vansales-db`, host port 5433.
**Nothing was applied to `vansales`.** Everything below was done on a restored copy in an isolated PostgreSQL 15.18 container. No `prisma migrate deploy` was run anywhere, and none of the other six pending migrations was applied anywhere.

## Conclusion
**Safe to apply independently.** Section 3 gives the evidence; section 9 lists what is not proven. I am requesting your approval only after this document (section 10).

## 1. The 18 migrations and the exact seven pending
Source of truth: the `prisma/migrations` folder (18 directories) against `_prisma_migrations` in `vansales` (read with the read-only role).

| # | Migration | State in `vansales` |
|---|---|---|
| 1 | `20251114072105_init` | applied |
| 2 | `20260426191400_add_missing_schema_for_indexes` | applied |
| 3 | `20260426193000_phase1_finance_foundation` | applied |
| 4 | `20260426194500_phase0_route_model_alignment` | applied |
| 5 | `20260426203000_phase2_stock_ledger_foundation` | applied |
| 6 | `20260426224500_phase3_offline_first_foundation` | applied |
| 7 | `20260426230000_phase3_purchase_order_series` | applied |
| 8 | `20260426233000_phase4_uae_compliance_foundation` | applied |
| 9 | `20260426234500_phase5_end_of_day_settlement` | applied |
| 10 | `20260427001500_phase6_backoffice_controls` | applied |
| 11 | `20260427003000_phase7_integration_readiness` | applied |
| 12 | `20261106100000_receivables_pdc_lifecycle` | **pending** |
| 13 | `20261106140000_inventory_integrity` | **pending** |
| 14 | `20261106150000_ledger_sequence` | **pending** |
| 15 | `20261106170000_m3_fulfillment_openings_finance` | **pending** |
| 16 | `20261107100000_stock_conflicts` | **pending** |
| 17 | `20261107120000_backorders` | **pending** |
| 18 | `20261107140000_reconciliation_items_fk` | **pending (the one under review)** |
All 11 applied rows are finished; none is in the database but missing from the folder. So seven are pending: rows 12-18, of which row 18 is this migration and rows 12-17 are the "other six".

## 2. Dependency matrix (from reading every migration's SQL)
Question for each: does it need this FK migration, and what does it need from earlier ones?
| Migration | Touches | Needs earlier schema | Needs the FK migration? | Does the FK migration need it? |
|---|---|---|---|---|
| `191400_add_missing_schema_for_indexes` (applied) | creates `stock_reconciliations` and `stock_reconciliation_items` **without** foreign keys | init | no | **yes: provides both tables and the `reconciliation_id` / `id` columns** |
| `203000_phase2_stock_ledger_foundation` (applied) | defines the same FK inside `CREATE TABLE IF NOT EXISTS`, which was skipped because 191400 had already created the table | 191400 | no | no (this is the root cause of the missing FK) |
| `100000_receivables_pdc_lifecycle` | collections, pdcs, collection_allocations | earlier finance tables | no | no |
| `140000_inventory_integrity` | many inventory tables; **ADD COLUMN** on both reconciliation tables (period_start/end, adjustment_posted_at; transfers_in/out, unloaded, adjustments_net, system_closing_stock); one `DROP INDEX IF EXISTS` on `warehouse_stocks` | earlier stock tables | no (never references the constraint) | no |
| `150000_ledger_sequence` | `stock_ledger` sequence column; ADD COLUMN `period_end_seq` on `stock_reconciliations` | stock_ledger | no | no |
| `170000_m3_fulfillment_openings_finance` | new tables; ADD COLUMN on both reconciliation tables; adds `end_of_day_settlements.stock_reconciliation_id` plus a **different** FK to `stock_reconciliations` (`ON DELETE SET NULL`) | stock_reconciliations (exists) | no | no |
| `100000_stock_conflicts` (11-07) | new table `stock_conflicts` | none | no | no |
| `120000_backorders` | new table `order_backorders` (FKs to orders, products) | orders, products | no | no |
| **`140000_reconciliation_items_fk` (11-07)** | one `ADD CONSTRAINT` on the items table | **only 191400** | n/a | n/a |
Findings:
- **Nothing depends on the FK migration.** None of the six pending migrations references the constraint name, inserts or deletes reconciliation rows, or relies on the constraint being present. The only SQL that mentions it is the migration itself and the already-applied phase2 migration.
- **The FK migration depends only on already-applied schema** (the two tables and two columns), which I verified exist in `vansales`.
- Data statements in the six pending migrations: none that write rows (one `DROP INDEX IF EXISTS` only). Nothing in them can create an orphan or be blocked by the new FK.
- The six migrations only `ADD COLUMN` on the two reconciliation tables. That does not interact with a foreign key on `reconciliation_id`.

## 3. Is applying it independently safe?
Yes, for these reasons: (a) no dependency in either direction (section 2); (b) `vansales` holds 0 rows in both tables, so nothing can be orphaned, cascaded or blocked; (c) the SQL is one idempotent `NOT VALID` statement; (d) every behaviour was rehearsed on a restored copy (section 5); (e) Prisma accepts the out-of-order history (section 6); (f) it is fully reversible (section 8).
Ordering note: applying it first means the history lists it as applied while six *earlier-named* migrations are pending. Prisma handled this without error on the copy (section 6). If the team prefers the strict order, the alternative is the full sequence, which was **not** tested and needs its own review.

## 4. Isolated PostgreSQL 15.18 restore
- Container `vansales-m422-pg15-restore` (image `postgres:15-alpine`, the same image digest as `vansales-db`, `sha256:3d0f7584...56461f`), server version 15.18, bound to `127.0.0.1:55435`, random password, separate from the source container and its volume.
- Dump used: a **fresh PostgreSQL 15 native dump** `D:\vsNG1\backups\m422-vansales-20261119\vansales-pg15native-2026-11-19T13-37-31-805Z.dump` (202,435 bytes, SHA-256 `8ed744c2950b9d4a3406f7b7e4cf0b2d73369dea2818d9072052fb0b4de20292`; recomputed inside the container, matches its manifest), taken with the server's own `pg_dump` as the read-only role. The earlier dump (`...12-59-47-034Z.dump`, PostgreSQL 18 client) is kept.
- **Finding: the earlier dump cannot be restored into PostgreSQL 15.** A dump made with the PostgreSQL 18 client restores only with a PostgreSQL 18 `pg_restore`, which writes `SET transaction_timeout`, a setting that PostgreSQL 15 rejects (`unrecognized configuration parameter`). The repo's `backup-postgres.js` and `restore-postgres.js` use whatever `pg_dump`/`pg_restore` is on PATH. Use clients of the **same major version as the server** (PostgreSQL 15 here), or restore on 18. I did not change the scripts; this is documented in `DATA_OPERATIONS.md`. The first restore attempts failed on this before the working run.
- Restore (PG15 `pg_restore --no-owner --exit-on-error`, exit 0) then `scripts/verify-restore.js` against `vansales`: **77/77 tables, 48 rows, 0 mismatching tables; migrations 11/11 identical; foreign keys 24/24; indexes 267/267; sequences 4.** `VERIFY OK`.

## 5. Rehearsal and verification results (restored copy only)
Applied with `psql -1 -v ON_ERROR_STOP=1 -c "SET lock_timeout='5s'" -f migration.sql` (PostgreSQL 15 `psql`). Test rows were created on the copy only; their parent was deleted again.
| Check | Result |
|---|---|
| Baseline, before the migration | no constraint (count 0); an orphan insert **succeeded** (rolled back): the problem is real |
| Migration applied | exit 0, about 0.3 s wall clock including `docker exec`; constraint `stock_reconciliation_items_reconciliation_id_fkey` present; `ON UPDATE CASCADE ON DELETE CASCADE NOT VALID`; `convalidated = false` |
| Valid parent + 2 children inserted | **succeeds** (1 parent, 2 children committed) |
| Orphan child insert | **fails**: SQLSTATE `23503`, constraint name `stock_reconciliation_items_reconciliation_id_fkey`, message "violates foreign key constraint"; the test row was otherwise valid (existing product, required column set), so this error is caused by the intended FK and nothing else; orphans afterwards: 0 |
| Parent deletion cascades | deleting the parent: children 2 -> 0; products (2) and users (7) unchanged |
| Repeated execution (twice more) | both exit 0; exactly one constraint each time |
| Rollback procedure | `ALTER TABLE ... DROP CONSTRAINT IF EXISTS ...`: count 1 -> 0 |
| Transaction rollback | migration inside `BEGIN`, then `ROLLBACK`: constraint present inside the transaction, **absent after**; `psql -1` with a failing `select 1/0` after the migration: exit 3, **constraint absent** (whole run rolled back) |
| Locks while applying (read from `pg_locks`, PostgreSQL 15) | `ShareRowExclusiveLock` on both tables (plus `AccessShareLock`): blocks writes and DDL, not reads, for the length of the statement |
| `VALIDATE CONSTRAINT` (not part of the approval) | **not run on this PostgreSQL 15 copy.** Earlier in M4.2.2 it succeeded on a PostgreSQL 18 restore of the same data (no orphans) and failed on a scratch database containing an orphan |

## 6. Migration history can be recorded consistently
Run on the copy with a Prisma workspace that had **no `.env`** and its own `DATABASE_URL`/`DIRECT_URL` (output confirmed `localhost:55435`), so no Prisma command could reach `vansales`:
- `prisma migrate resolve --applied 20261107140000_reconciliation_items_fk` -> "marked as applied".
- The history row: `finished_at` set, not rolled back, **checksum `c8ffc32c...e8a621` equals the SHA-256 of the migration file**, history 12 rows, 12 finished. `applied_steps_count` is 0 (a resolve records the migration without running it; a normal deploy would write 1). Cosmetic.
- `prisma migrate status` afterwards: "18 migrations found", and lists **exactly the six other migrations** as not yet applied. No error about missing, modified or out-of-order migrations. (The command exits non-zero whenever migrations are pending; that is normal.)
- History rollback on the copy (`DELETE FROM _prisma_migrations WHERE migration_name = ...`): back to 11 rows and seven pending in `status`.

## 7. Resulting schema compared with the Prisma schema
`prisma migrate diff --from-url <copy> --to-schema-datamodel prisma/schema.prisma --script`, before and after the migration:
- Before: the output contained exactly `ALTER TABLE "public"."stock_reconciliation_items" ADD CONSTRAINT "stock_reconciliation_items_reconciliation_id_fkey" FOREIGN KEY ("reconciliation_id") REFERENCES "public"."stock_reconciliations"("id") ON DELETE CASCADE ON UPDATE CASCADE;`, i.e. what Prisma expects is identical to what the migration creates (name, columns, referenced table, both actions).
- After: that statement is gone; **the only difference between the two diffs is that FK (3 lines: comment, blank, statement)**; ADD CONSTRAINT count 108 -> 107. Every other difference is unrelated drift (the six pending migrations and the other missing foreign keys) and was left alone. A `NOT VALID` constraint is accepted by Prisma as present.

## 8. Exact commands
Run only after approval. The migration file is `prisma/migrations/20261107140000_reconciliation_items_fk/migration.sql`. Use the container's own PostgreSQL 15 client and the admin login of `vansales-db` (the audit role cannot do DDL). Do not print the password; put it in the environment from a file or the secret store.

Pre-flight (read-only):
```powershell
# 1. fresh PG15-native backup (as in this document), verify the SHA-256, restore to a throw-away database, run scripts/verify-restore.js
# 2. nothing is using the tables
docker exec vansales-db psql -U vansales -d vansales -Atc "select count(*) from pg_stat_activity where datname='vansales' and state<>'idle' and pid<>pg_backend_pid()"
# 3. state is as expected: expect 0 for the constraint, 11 migrations
docker exec vansales-db psql -U vansales -d vansales -Atc "select (select count(*) from pg_constraint where conname='stock_reconciliation_items_reconciliation_id_fkey'), (select count(*) from _prisma_migrations)"
```
Apply (one transaction, 5 s lock wait):
```powershell
docker cp prisma\migrations\20261107140000_reconciliation_items_fk\migration.sql vansales-db:/tmp/migration.sql
docker exec vansales-db psql -U vansales -d vansales -X -1 -v ON_ERROR_STOP=1 -c "SET lock_timeout='5s'" -f /tmp/migration.sql
docker exec vansales-db rm -f /tmp/migration.sql
```
Record in history (only after the statement succeeded; run from a Prisma workspace whose `DATABASE_URL` and `DIRECT_URL` point at `localhost:5433/vansales`, never `migrate deploy`):
```powershell
node node_modules\prisma\build\index.js migrate resolve --applied 20261107140000_reconciliation_items_fk
```
Verify:
```powershell
docker exec vansales-db psql -U vansales -d vansales -Atc "select conname, confdeltype::text, confupdtype::text, convalidated from pg_constraint where conname='stock_reconciliation_items_reconciliation_id_fkey'"
# expect: ...|c|c|f   and migration status lists only the six other migrations as pending
```
Rollback (whole change, no data loss):
```powershell
docker exec vansales-db psql -U vansales -d vansales -X -v ON_ERROR_STOP=1 -c "ALTER TABLE public.stock_reconciliation_items DROP CONSTRAINT IF EXISTS stock_reconciliation_items_reconciliation_id_fkey" -c "DELETE FROM _prisma_migrations WHERE migration_name = '20261107140000_reconciliation_items_fk'"
```
Last resort: restore the verified dump into a new database (never over `vansales`).

## 9. What is not proven
- **The six remaining migrations were not applied on the copy** (instruction). They are shown not to interact with the FK by reading them, not by running them. A later run of them after this FK exists is therefore untested.
- Orphan behaviour of existing data: `vansales` has none. Any other database must be inspected separately before the same migration is applied there.
- The rehearsal copy is tiny (48 rows); lock duration on a large table is reasoned (no scan, metadata only), not measured at scale.
- `prisma migrate resolve --applied` writes `applied_steps_count = 0`; harmless but not identical to a deploy.

## 10. Cleanup and preserved material
Preserved: both dumps and manifests in `D:\vsNG1\backups\m422-vansales-20261119`, the earlier orphan inspection output, and all earlier backups. The disposable PostgreSQL 15 container and its temp credential file were removed at the end of this work. `vansales` after the work: no constraint on the items table, 24 foreign keys, 11 migrations (all finished), 0 rows in both reconciliation tables, no test rows.

## 11. Execution record (after your approval, 2026-11-19)
Approved by you in chat: apply only `20261107140000_reconciliation_items_fk` to `vansales`. Exactly the section 8 steps were run:
1. **Pre-flight:** fresh PostgreSQL 15 backup `D:\vsNG1\backups\m422-vansales-20261119\vansales-PRE-MIGRATION-pg15native-2026-11-19T13-46-55-328Z.dump` (202,435 bytes, SHA-256 `e259a0f922959fbd26792db7a3f72e441bbb38cadef3a8703d2417fa933ed3fc`, identical inside the container, manifest written). This exact dump was **not** restored again; it has the same size as the dump restored and verified earlier the same day, and the pre-flight showed the database unchanged. 0 other active sessions; constraint absent; 11 migrations; 0 reconciliations and items; 24 foreign keys.
2. **Apply:** `psql -1 -v ON_ERROR_STOP=1 -c "SET lock_timeout='5s'" -f /tmp/migration.sql` inside `vansales-db`. The file's SHA-256 matched on host and container (`c8ffc32c...e8a621`). Exit 0.
3. **Record:** `prisma migrate resolve --applied 20261107140000_reconciliation_items_fk` from the `.env`-free workspace; Prisma's own output confirmed the datasource `vansales` at `localhost:5433`. `prisma migrate deploy` was not run.
4. **Verification:**
   - Constraint `stock_reconciliation_items_reconciliation_id_fkey`: `ON DELETE CASCADE ON UPDATE CASCADE NOT VALID`, `convalidated = false`.
   - History row finished, not rolled back, checksum equals the file's SHA-256; `_prisma_migrations` 12 rows, 12 finished.
   - `prisma migrate status` lists exactly the other six migrations as pending.
   - Foreign keys 24 -> 25; indexes 267 and tables 77 (unchanged); reconciliations 0, items 0, orphans 0; users 7, products 2, orders 0 (unchanged).
   - The read-only inspection script (`vansales_audit_ro`) reports `migrationApplied: true`; output kept in `orphan-inspection-vansales-POST-migration.json`.
5. **Not done:** the application smoke test from the plan (create and discard a pending reconciliation through the API). The backend container is stopped and was not started. The behaviour was verified in SQL on the restored copy instead (section 5).
Rollback remains as in section 8. The other six migrations are untouched and still pending. `VALIDATE CONSTRAINT` was not run and is not approved.

## 12. Post-migration application smoke test (M4.2.3): BLOCKED
Full report: `M4_2_3_APPLICATION_SMOKE_TEST_REPORT.md`. The application workflow could not be run against `vansales`: the app's Prisma client fails with `P2022` on every reconciliation query (`stock_reconciliations.period_start`, `stock_reconciliation_items.transfers_in`, `stock_ledger.seq`), because those columns belong to the six still-pending migrations. This predates the foreign key and is independent of it. Therefore the "Not done" item 5 in section 11 stays open. Verified after the attempt (read-only): the FK is present (`CASCADE/CASCADE`, `NOT VALID`), 12 finished migration rows, 0 reconciliation rows and items, nothing written. Nothing was created or deleted and no service was started.

## 13. Final application smoke test on the real `vansales` (M4.2.3 final): PASSED
After the six pending migrations were applied (M4.3B), the application smoke test was run against `vansales` itself with a dedicated API on port 3199 launched through `npm run server` (from `server/`). Full report: `M4_2_3_FINAL_APPLICATION_SMOKE_TEST_REPORT.md`. Result: **29 PASS, 2 BLOCKED (approval deliberately not performed because it cannot be reversed through the API), 0 FAIL.** The earlier section 12 blocker (`P2022` missing columns) is resolved. Verified on the real database: a pending reconciliation was created through the API with exactly two items (HTTP 201; two item rows confirmed by an independent read-only SQL session); retrieval returned both items; a second pending reconciliation for the same salesman was refused with 409; an end-of-day settlement created a linked reconciliation; recounts, including after submit and reject, discarded the previous pending reconciliation and its items three times with an audit entry each (`itemsRemoved = 2`); 0 orphan items; the reconciliation-items FK stayed present, `CASCADE/CASCADE` and `NOT VALID`; migration history stayed at 18 finished. A row-level comparison showed that no pre-existing business row changed except the `SET` document-number counter (1 -> 2). Test records that the API cannot remove remain, tagged and listed in the report (one REJECTED reconciliation with 2 items, one REJECTED settlement `SET-25-00001`, two soft-deleted disposable users, 18 audit rows).
