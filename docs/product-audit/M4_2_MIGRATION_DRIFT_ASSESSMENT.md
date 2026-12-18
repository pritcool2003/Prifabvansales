# M4.2 Migration drift assessment (WS7)

**Status: assessment only. No drift SQL was applied to any real or local database.** All evidence comes from scratch databases. The only database ever altered by drift SQL is the isolated copy `vansales_driftcopy` (done in M4.1, documented in `MIGRATION_DRIFT_REPORT.md`). Approval is requested at the end of this document.

## 1. Method
1. Built `vansales_driftbase` (scratch cluster, port 55432) by applying **only** the migration files in `server/prisma/migrations` (all 17, including `20261107100000_stock_conflicts` and `20261107120000_backorders`). This is what a fresh production database created by `prisma migrate deploy` looks like.
2. `prisma migrate diff --from-url <driftbase> --to-schema-datamodel prisma/schema.prisma --script` gave 290 lines of SQL: everything the schema file expects that the migrations do not create. Saved to `D:\vsNG1\backups\m42-restore-test\drift_diff_2026-11-07.sql`.
3. Ran `docs/product-audit/migration-drift/01_orphan_checks.sql` (85 read-only checks, one per missing foreign key) on `vansales_test`, `vansales_browser` and `vansales_perf`.
4. Compared with the M4.1 run on `vansales_driftcopy`: the M4.2 migrations (stock conflicts, back-orders) added **no new drift**; the diff is the same set of items as before.

## 2. Schema differences
| Category | Count | Nature | Risk |
|---|---|---|---|
| Missing foreign keys | **85** | Relations declared in `schema.prisma` that no migration ever created as database constraints | Additive but **can fail** if orphan rows exist |
| Defaults / NOT NULL tightening | 4 columns | `credit_note_lines.qty`, `debit_note_lines.qty` become `NOT NULL DEFAULT 0`; `date` / `place_of_supply` defaults on `debit_notes` | Fails if NULLs exist; otherwise harmless |
| `updated_at` default removal | 3 tables | `opening_balances`, `order_fulfillments`, `system_settings`: `DROP DEFAULT` | Prisma sets the value itself; raw SQL inserts without it would start failing |
| Index changes | 3 | Rename of the `warehouse_stocks` unique index; **drop** `credit_notes_approved_by_id_idx` and `debit_notes_approved_by_id_idx` | Dropping loses two lookup indexes (performance only) |
| Column drop | 1 | `debit_notes.vat_breakdown_json` | **Destructive**: data loss if the column holds data |

Everything except the FKs, defaults and the rename is covered by existing files:
- `02_add_foreign_keys_not_valid.sql` – adds the 85 FKs as `NOT VALID` (no scan, no failure on old rows, enforced for new rows)
- `03_validate_foreign_keys.sql` – `VALIDATE CONSTRAINT` (scans, fails if orphans remain)
- `04_defaults_and_indexes.sql` – non-destructive default/index items
- `05_REQUIRES_APPROVAL_destructive.sql` – the index drops, NOT NULL tightening and the column drop
- `06_rollback_foreign_keys.sql` – drops the 85 constraints again

## 3. Missing foreign keys (85)
Grouped by child table (number of FKs): `sales_returns` 4, `end_of_day_settlements` 4, `van_transfers` 3, `stock_reconciliations` 3, and 2 each for `warehouse_stocks`, `van_transfer_items`, `van_stocks`, `stock_transfers`, `stock_transfer_items`, `stock_reconciliation_items`, `shifts`, `shelf_products`, `settlement_inventory_items`, `settlement_collection_references`, `return_items`, `purchase_order_items`, `planograms`, `planogram_checks`, `merchandising_visits`, `load_requests`, `load_request_items`, `expenses`, `customer_visits`, `customer_pricing`, `credit_notes`, `compliance_documents`, `beat_plan_items`, `batches`, `backoffice_approvals`, then single FKs on the remaining tables (users→territories, products→brands, customers→territories, vat_returns, …). The complete list is the 85 `ADD CONSTRAINT … FOREIGN KEY` statements in the saved diff. Most are `ON DELETE SET NULL` / `RESTRICT` and `ON UPDATE CASCADE` as declared in the schema.

**Consequence today:** without these constraints the database itself does not stop a bad reference (for example a van transfer pointing at a deleted warehouse). The application code is the only guard.

## 4. Orphan-row analysis
| Database | Checks run | Checks with orphans | Orphan rows |
|---|---|---|---|
| `vansales_browser` (clean M4.1 fixtures) | 85 | 0 | 0 |
| `vansales_test` (automated test data) | 85 | 1 | 18 |
| `vansales_perf` (synthetic 440k rows) | 85 | 1 | 6 |

All orphans are one relation: **`stock_reconciliation_items.reconciliation_id` → `stock_reconciliations.id`**.

**Root cause (found in code):** `deletePendingReconciliation` in `server/services/stockLedgerService.js` (around line 1012) runs `prisma.stockReconciliation.delete({ where: { id } })` without deleting the child items first, and there is no FK with `ON DELETE CASCADE` to do it. Deleting a pending reconciliation therefore leaves its item rows behind. The test databases got their orphans from the automated tests that exercise this path. A real database that has had pending reconciliations deleted will have the same kind of leftover rows, so this must be measured on the real database (read-only `01_orphan_checks.sql`) before anything is validated.

The orphan rows carry no financial effect (reconciliation items are descriptive; stock quantities live in the ledger and `van_stocks`). They are safe to quarantine.

**Not yet measured:** the real/production database. The user's local database was deliberately not touched in this milestone; running the read-only checks there needs your go-ahead.

## 5. Destructive-change assessment
| Item | Destructive? | Data at risk | Recommendation |
|---|---|---|---|
| 85 FKs added `NOT VALID` | No | none | Safe after backup |
| `VALIDATE CONSTRAINT` | No (read only) but **fails** on orphans | none | Only after cleanup |
| Orphan cleanup (18/6 rows in scratch) | Deletes rows | descriptive rows with no parent | Quarantine into a table first, then delete |
| DROP INDEX on `credit_notes` / `debit_notes` `approved_by_id` | Yes (index only) | none, performance only | Prefer to **keep** the indexes and update `schema.prisma` instead |
| `qty` SET NOT NULL | Fails if NULL exists | none | Run `select count(*) … where qty is null` first |
| DROP COLUMN `debit_notes.vat_breakdown_json` | **Yes** | possibly VAT detail | Check `count(*) where vat_breakdown_json is not null`; archive before drop, or keep the column and remove it from the schema file later. Not required for the pilot |
| `updated_at` DROP DEFAULT | Behavioural | none | Skip; keep defaults, fix `schema.prisma` instead |

Cheapest safe path: apply only the FKs and non-destructive defaults; **resolve the remaining differences by changing `schema.prisma` to match the database** (keep indexes, keep column) rather than altering data. That removes the destructive file entirely from the release.

## 6. Data cleanup proposal
1. Read-only `01_orphan_checks.sql` on the real database; save the output.
2. For each orphan set create a quarantine copy, for example `CREATE TABLE quarantine_stock_reconciliation_items_20261107 AS SELECT * FROM stock_reconciliation_items i WHERE NOT EXISTS (SELECT 1 FROM stock_reconciliations r WHERE r.id = i.reconciliation_id);`
3. Review the quarantine content with the business (expected: abandoned pending reconciliations).
4. Delete the orphans from the live table only after step 3 and a verified backup.
5. Keep the quarantine tables for 90 days, then drop them with a second approval.
6. Code fix (separate small change, needs your approval because it touches stock behaviour): delete the items in the same transaction as the reconciliation, or declare the FK `ON DELETE CASCADE`. Without this, new orphans appear and `VALIDATE` can fail again.

## 7. Migration ordering
0. Backup with `scripts/backup-postgres.js`, record checksum, restore-test it (`scripts/restore-postgres.js`).
1. Read-only orphan checks (`01`).
2. Cleanup of orphans through quarantine (section 6), fix the delete path in code.
3. `02_add_foreign_keys_not_valid.sql` (fast, short locks; run in a low-traffic window).
4. `03_validate_foreign_keys.sql` (validation scans; on the 443k-row scratch copy it took 0.16 s; it only blocks writers briefly).
5. `04_defaults_and_indexes.sql`.
6. Decide `05` (recommended: do not run; align `schema.prisma` instead).
7. Smoke tests: integrity and reconciliation endpoints, full automated test suite against a restored copy.
8. Register the result as a proper Prisma migration (`prisma migrate resolve --applied`) so the migration history matches the database. Do this on a staging copy first.

## 8. Rollback plan
- FKs: `06_rollback_foreign_keys.sql` drops all 85 constraints (instant, no data change).
- Cleanup: restore rows from the quarantine tables with `INSERT … SELECT`.
- Anything else: restore the pre-change dump into a new database and cut over (`M4_2_BACKUP_RESTORE_GUIDE.md`, sections 2 and 6).
- Validated on the isolated copy `vansales_driftcopy` (M4.1): steps 02–04 applied, residual diff = item 05 only, tests 58/58 on the hardened copy.

## 9. Backup requirements
- Verified full dump immediately before step 2 and again before step 3; checksum in the change ticket.
- A restore drill of that dump into an isolated database (not skipped).
- For `05`, in addition: a table-level dump of `debit_notes` and a stated owner for the VAT data.

## 10. What was and was not done
| Item | Status |
|---|---|
| Diff of migration-built schema vs `schema.prisma` | Done (scratch) |
| Orphan checks on three scratch databases | Done |
| Root cause of orphan rows | Identified in code, not yet fixed (needs approval) |
| Drift SQL on the isolated copy | Done in M4.1 |
| Drift SQL on the real or local database | **Not executed; awaiting approval** |
| Orphan check on the real database | Not run; awaiting approval (read-only) |

## 11. Approval requested
1. Permission to run the read-only `01_orphan_checks.sql` against your real database.
2. Decision on `05`: recommended **do not apply**; change `schema.prisma` to keep the two indexes, the `vat_breakdown_json` column and the `updated_at` defaults.
3. Approval of the small code fix for `deletePendingReconciliation` (delete items in the same transaction).
4. Approval of the ordered plan in section 7 for a staging copy first, production afterwards.
