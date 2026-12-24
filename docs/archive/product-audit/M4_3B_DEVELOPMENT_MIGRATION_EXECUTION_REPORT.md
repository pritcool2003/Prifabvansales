# M4.3B Execution report: six rehearsed migrations applied to the local development `vansales`

Date: 2026-11-19. Approved by you in chat for exactly the six migrations rehearsed in M4.3A, on the local development database only. **Result: applied successfully, verified, nothing unexpected.** I stopped after verification; no M4.4, no M5, no Git.

## 1. Summary
| | |
|---|---|
| Command | `prisma migrate deploy` (once), from a Prisma workspace with no `.env`, with explicit `DATABASE_URL` = `DIRECT_URL` = `localhost:5433/vansales` |
| Started / finished (UTC) | 2026-11-19 15:00:21.87 / 15:00:23.71 |
| Exit code / duration | **0** / 1.8 s wall |
| Applied | exactly the six migrations, in this order: `20261106100000_receivables_pdc_lifecycle`, `20261106140000_inventory_integrity`, `20261106150000_ledger_sequence`, `20261106170000_m3_fulfillment_openings_finance`, `20261107100000_stock_conflicts`, `20261107120000_backorders` |
| Prisma afterwards | "18 migrations found", **"Database schema is up to date!"** |
| Not run | any other migration, `prisma db push`, `prisma migrate resolve`, `VALIDATE CONSTRAINT`, any change to the 84 known missing foreign keys, any change to migration SQL, any start or stop of an existing application process |

## 2. Mandatory pre-checks (all passed before execution)
| # | Check | Evidence |
|---|---|---|
| 1 | Exact target | Docker container `vansales-db` (`postgres:15-alpine`, up, healthy), published `0.0.0.0:5433 -> 5432` and `[::]:5433 -> 5432`; database `vansales`; PostgreSQL **15.18**; system identifier 7668999167304208418 (same as in M4.2.2 and M4.3A) |
| 2 | Exactly 12 migrations recorded and finished | `total 12, finished 12, rolled back 0, unfinished 0` |
| 3 | Exactly the six reviewed migrations pending | folder (18) minus history (12) = the six listed above; nothing in history missing from the folder; Prisma `migrate status` listed the same six |
| 4 | `20261107140000_reconciliation_items_fk` already applied | recorded and finished; its recorded checksum `c8ffc32c32acfada...` equals its file |
| 5 | Six file checksums vs the M4.3A rehearsal | see section 3. Note: the M4.3A report states that history checksums equal the files but does not list the values, so I compared the current files with the checksums that Prisma itself stored in **both** rehearsal runs (read from the rehearsal databases): all six match |
| 6 | Explicit URLs point at `localhost:5433/vansales` | built from the project's `DIRECT_URL`, asserted host `localhost`, port 5433, database `vansales` before every Prisma call; Prisma's own output printed `Datasource "db": PostgreSQL database "vansales", schema "public" at "localhost:5433"` for the status check and for the deploy (password never printed) |
| 7 | `.env` cannot override | the workspace has no `.env`, none in its `prisma` folder, none in any parent directory up to the drive root; the project `.env` (whose `DATABASE_URL` points at PgBouncer 6432) was not in Prisma's search path; the workspace migration files and `schema.prisma` were verified byte-identical to the project's (0 differing files) |
| 8 | No unexpected active operations | 0 sessions on `vansales` besides mine, 0 non-idle client sessions anywhere on the server, 0 prepared transactions, 0 ungranted locks |
Optional precaution (taken, did not gate execution): fresh PostgreSQL 15 dump `D:\vsNG1\backups\m43b-20261119\vansales-PRE-M43B-pg15native-2026-11-19T14-59-48-291Z.dump`, 203,137 bytes, SHA-256 `95bb17efd7c6259276a4da44b83a82730a9a61622f8a792436bbbce8303179d6` (identical in the container and on the host, manifest next to it). **Its restore was not rehearsed, as you instructed.** (The dump from M4.3A, taken from identical data, was restored and verified.)

## 3. Checksums of the six migration files (SHA-256, first 16 hex; verified equal to the rehearsal history and to the new `vansales` history)
| Migration | Checksum prefix |
|---|---|
| `20261106100000_receivables_pdc_lifecycle` | `bfcaa73b39fd2eea` |
| `20261106140000_inventory_integrity` | `71dc018a85dc29b6` |
| `20261106150000_ledger_sequence` | `3b797729b2f449b0` |
| `20261106170000_m3_fulfillment_openings_finance` | `994c777d6a572228` |
| `20261107100000_stock_conflicts` | `63326a71068de40c` |
| `20261107120000_backorders` | `c9eb5c943f25960a` |
(already applied, unchanged: `20261107140000_reconciliation_items_fk` `c8ffc32c32acfada`)

## 4. Post-execution verification (all passed)
| Check | Result |
|---|---|
| All 18 migrations finished | **PASS**: `total 18, finished 18, rolled back 0, unfinished 0`; the six new rows have `applied_steps_count = 1`; all seven recorded checksums (six new plus the FK migration) equal their files |
| Prisma reports up to date | **PASS**: "18 migrations found ... Database schema is up to date!" (no divergence, drift or modified-migration message) |
| Expected tables, columns, indexes, constraints exist | **PASS**: 88 tables, 1026 columns, 313 indexes, 48 foreign keys, 208 key/check constraints (11 CHECKs), 5 sequences, 7 enums, 0 triggers. Spot checks: 11 of 11 new tables, 10 of 10 key columns (e.g. `stock_ledger.seq`, `stock_reconciliations.period_end_seq`, `end_of_day_settlements.stock_reconciliation_id`), enum value `BANK_TRANSFER`, 7 of 7 new unique indexes, the old narrow `warehouse_stocks` unique index replaced as designed, `stock_ledger.seq` is a NOT NULL integer with a sequence default |
| Reconciliation-items FK intact | **PASS**: `stock_reconciliation_items_reconciliation_id_fkey`, `ON DELETE CASCADE ON UPDATE CASCADE`, still **NOT VALID** (`validated = false`) |
| No unexpected data changes or constraint violations | **PASS**: the checker fingerprints every pre-existing table on its original columns against the pre-execution baseline: only `_prisma_migrations` changed (12 -> 18 rows). 0 foreign-key orphans across all 48 foreign keys. The three NOT VALID CHECKs (`warehouse_stocks_quantity_nonneg`, `products_stock_quantity_nonneg`, `warehouse_stocks_reserved_valid`) have 0 violating rows. Row counts: users 7, products 2, van stocks 2, audit log 6, refresh tokens 5, reconciliations 0, items 0, ledger 0 (all unchanged) |
| Schema matches the M4.3A rehearsal | **PASS, exactly**: tables 88, FKs 48, keys/checks 208, indexes 313, sequences 5, enums 7, columns 1026, and identical MD5 of column definitions (`06c02ddd...`), of index definitions (`c1e7e422...`) and of foreign-key definitions (`ee2ca9f4...`) to the from-scratch `prisma migrate deploy` schema and the deploy-run copy from M4.3A. `prisma migrate diff` against `schema.prisma` produces a script that is **line-for-line identical** to the rehearsal's (287 lines, 0 differences): 0 missing tables, columns or indexes; the remaining items are the old known drift (84 foreign keys, 2 indexes, 1 column, 11 default/nullability differences), untouched |
| `VALIDATE CONSTRAINT` | **Not run** on `vansales` (as instructed) |
| Sessions and processes afterwards | 0 outside sessions, 0 ungranted locks. The existing processes on ports 3000 (PID 31220) and 3001 (PID 30488) are unchanged and were never started, stopped or touched; PostgreSQL 18 on 5432 untouched; the scratch rehearsal container is stopped (I started it briefly only to read the rehearsal's migration checksums, then stopped it again) |

## 5. Observations (nothing here needed action)
- **The read-only audit role `vansales_audit_ro` cannot read the 11 new tables** (permission denied, e.g. `order_backorders`, `grns`): its `SELECT` grant was given on the tables that existed in M4.2.2. It still reads the 77 older tables (e.g. `stock_reconciliations`). I did not change any grant because that was outside the approved scope. If you want the audit role to cover the new tables, that is one separate `GRANT SELECT ON ALL TABLES IN SCHEMA public` (read-only privilege) for you to approve.
- The history row of `20261107140000_reconciliation_items_fk` still has `applied_steps_count = 0` (it was recorded with `migrate resolve` in M4.2.2); the six new rows have 1. Cosmetic.
- The application can now run its reconciliation, settlement, ledger, PDC and fulfilment code against this database. Per M4.3A: **start the API from `server/` (`npm run server`) or with `NODE_ENV=production`, never `node server/index.js` from the repository root in development** (it silently creates reconciliations without items; see `DATA_OPERATIONS.md`). I did not start the application against `vansales` in this step, so the M4.2.3 smoke test (which was blocked by the missing columns) has still not been run on this database; it is now unblocked.
- The `integrity` endpoint will report a 48-unit drift per product for the seeded van stock, as in the rehearsal (dev data without ledger history).

## 6. State after execution
`vansales` (PostgreSQL 15.18, `vansales-db`, port 5433): 18 of 18 migrations finished and recorded; schema identical to the rehearsed schema; reconciliation-items foreign key present and NOT VALID; all demo data unchanged. Unrelated pending items from earlier milestones are unchanged (84 missing foreign keys; `.env` permissions fix; checking other places where the old JWT secret may have been used; physical-device testing).

## 7. What needs your decision next (nothing has been started)
1. Whether to run the application-level smoke test (the M4.2.3 plan) against `vansales` now that the schema is complete. It would start the API (correctly, from `server/`) and create and discard disposable test records in this database.
2. Whether to grant the read-only audit role `SELECT` on the new tables.
3. Whether to validate the reconciliation-items foreign key later (it worked on the rehearsal copy; not done here).
