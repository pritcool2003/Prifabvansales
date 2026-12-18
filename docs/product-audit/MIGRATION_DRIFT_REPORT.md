# Prisma Schema vs Migration Drift - Reconciliation Report (2026-11-06)

**Status: analysis only. Nothing in `migration-drift/` has been applied to any database, and none of it is in `prisma/migrations/`.**

## How it was measured
A fresh PostgreSQL database was built by running every migration in `prisma/migrations/` (`prisma migrate deploy`), then compared with `prisma/schema.prisma` using `prisma migrate diff --from-url <that database> --to-schema-datamodel prisma/schema.prisma --script`. The output (290 lines) is split into the files in `docs/product-audit/migration-drift/`.

A database built with `prisma db push` (which the original project setup may have used) will already have the foreign keys, so the real databases may differ from this picture. **Step 1 is therefore to run the same diff against a copy of each real database** (`--from-url <copy>`), and only apply what that diff still reports.

## Findings

| Category | Count | Risk | Reconciliation file |
|---|---|---|---|
| Foreign keys defined in `schema.prisma` but absent from a migration-built database | 85 | **High for fresh installs**: no referential integrity (e.g. `stock_ledger -> products`, `van_stocks -> users`, `sales_returns -> customers`, `collections.invoice`, `users.territory_id`) | `01_orphan_checks.sql`, `02_add_foreign_keys_not_valid.sql`, `03_validate_foreign_keys.sql` |
| Column defaults that differ (`credit_notes.date`, `place_of_supply_emirate`, `qty`) | 4 statements | Low | `04_defaults_and_indexes.sql` |
| Index rename only (`warehouse_stocks` unique index: Postgres truncated my 63+ character name from migration `20261106140000`) | 1 | Cosmetic | `04_defaults_and_indexes.sql` |
| `debit_notes.vat_breakdown_json` exists in migrations but not in the schema | 1 column | **Destructive**: would drop data if any debit note has it | `05_REQUIRES_APPROVAL_destructive.sql` |
| Dropped indexes `credit_notes_approved_by_id_idx`, `debit_notes_approved_by_id_idx` | 2 | Low (performance only) | `05_REQUIRES_APPROVAL_destructive.sql` |
| `credit_note_lines.qty` / `debit_note_lines.qty` become NOT NULL | 2 | Fails if NULL rows exist | `05_REQUIRES_APPROVAL_destructive.sql` |
| `Prisma @updatedAt` columns with a DB default in the migration | 3 | None | ignore |

Two drifts that I introduced earlier were fixed in `schema.prisma` during M3: the optional `Collection.invoice` / `CollectionAllocation.invoice` relations now declare `onDelete: Restrict`, matching the database.

## Proposed procedure (needs your approval for each step on a real database)
1. `pg_dump` the target database. Work on a restored copy first.
2. Run `prisma migrate diff --from-url <copy> --to-schema-datamodel prisma/schema.prisma --script` and compare with this report.
3. Run `01_orphan_checks.sql`. Fix or archive orphan rows (do not delete financial or stock rows; link or correct them).
4. Apply `02_add_foreign_keys_not_valid.sql`: constraints apply to new writes immediately, existing rows are not rejected.
5. Apply `03_validate_foreign_keys.sql` once orphan counts are zero.
6. Apply `04_defaults_and_indexes.sql`.
7. Decide on `05_REQUIRES_APPROVAL_destructive.sql` item by item: check `SELECT count(*) FROM debit_notes WHERE vat_breakdown_json IS NOT NULL` (if rows exist, add the field back to the schema instead of dropping it) and `SELECT count(*) FROM credit_note_lines WHERE qty IS NULL`.
8. After the database matches, record it with `prisma migrate resolve` / baseline so that `migrate deploy` is clean from then on, or convert this into a proper migration committed to `prisma/migrations/`.

## Other migration-safety notes from M1-M3
- All three milestone migrations (`20261106100000`, `20261106140000`, `20261106150000`, `20261106170000`) are additive except: the `warehouse_stocks` unique index is replaced by a wider one (data untouched); `stock_ledger.seq SERIAL` rewrites the table; `collections.invoice_id` and `collection_allocations.invoice_id` lose NOT NULL (constraint relaxed).
- The non-negative `CHECK` constraints on `warehouse_stocks.quantity`, `products.stock_quantity`, `warehouse_stocks.reserved_qty` were added `NOT VALID`: they guard new writes and will not fail on existing data. Run `VALIDATE CONSTRAINT` only after `/api/inventory/integrity` is clean.
- Applying them to a real database still requires your approval and a fresh backup.

---

## Validation on an isolated copy (M4 follow-up, 2026-11-06)
Copy: `vansales_driftcopy` = `CREATE DATABASE ... TEMPLATE vansales_perf` (migration-built schema, 40k orders, 100k ledger rows; test data only). No real database was touched.

| Step | Result | Time |
|---|---|---|
| `prisma migrate diff` before | 290 lines, 85 missing foreign keys (matches the table above) | - |
| `01_orphan_checks.sql` | 84 of 85 relations clean; **1 real orphan set: 6 `stock_reconciliation_items` rows whose reconciliation no longer exists** | 0.4 s |
| `02_add_foreign_keys_not_valid.sql` | applied; 85 constraints added `NOT VALID` | 0.18 s |
| `03_validate_foreign_keys.sql` (before cleanup) | **fails** on the 6 orphans (`stock_reconciliation_items_reconciliation_id_fkey`) | - |
| Quarantine + remove the 6 orphans | rows copied to `drift_quarantine_stock_reconciliation_items`, then removed from the live table (copy only) | instant |
| `03_validate_foreign_keys.sql` (after cleanup) | passes; 0 unvalidated foreign keys remain | 0.16 s |
| `04_defaults_and_indexes.sql` | applied | instant |
| `prisma migrate diff` after | residual = exactly the `05_REQUIRES_APPROVAL_destructive.sql` set (2 index drops, `qty` NOT NULL on two line tables, `debit_notes.vat_breakdown_json` drop, 2 default changes) plus my quarantine table | - |
| Data checks for the destructive set | `debit_notes.vat_breakdown_json` non-null: 0; `credit_note_lines.qty` NULL: 0; `debit_note_lines.qty` NULL: 0 (test data; must be re-run on real data) | - |
| App regression on the hardened copy | receivables, inventory and M3 suites: 58/58 pass with all foreign keys enforced | - |

### Execution sequence for a real database (each step needs approval first)
1. Fresh `pg_dump` and a restore into a scratch database; do steps 2-8 there first.
2. `prisma migrate diff --from-url <copy> --to-schema-datamodel prisma/schema.prisma --script`; only what it still reports needs applying (a `db push` database may already have the keys).
3. `01_orphan_checks.sql`; resolve every non-zero count. Orphan *financial or stock* rows: quarantine (copy to a `drift_quarantine_*` table), then remove from the live table only after sign-off; never silently delete.
4. `02_add_foreign_keys_not_valid.sql` (brief lock per table; new writes are checked at once).
5. `03_validate_foreign_keys.sql` (validation takes a share lock on the referenced tables, not an exclusive one; run outside peak hours on large tables).
6. `04_defaults_and_indexes.sql`.
7. `05_REQUIRES_APPROVAL_destructive.sql` item by item after the data checks above.
8. Baseline (`prisma migrate resolve`) or convert the SQL into a committed migration.

### Rollback
- Foreign keys: `06_rollback_foreign_keys.sql` drops all 85 constraints (data untouched; 86 lines, generated from file 02). Validated constraints can be dropped the same way.
- Defaults / index rename (file 04): reverse statements are one-liners (`DROP DEFAULT`, `RENAME TO`); nothing is lost.
- Orphan quarantine: rows are kept in the `drift_quarantine_*` table and can be re-inserted after the parent row is restored.
- Item 05 is the only part that can lose data; its rollback is the pre-change `pg_dump`.

### Data-loss risk assessment
| Change | Data-loss risk |
|---|---|
| Add + validate foreign keys | None; fails closed if orphans exist. Removing orphans loses nothing if they are quarantined first |
| Defaults / index rename | None |
| `qty` NOT NULL | None if the NULL check returns 0, otherwise the migration fails |
| Drop `debit_notes.vat_breakdown_json` | Loses the column's content; keep the column (add it to `schema.prisma`) if any row has data |
| Drop two `approved_by_id` indexes | Performance only |
