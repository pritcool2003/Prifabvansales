# M4.2.2 Read-only orphan inspection of `stock_reconciliation_items`

Date: 2026-11-19. **Status: DONE against the confirmed development database. No row was modified.** The only writes made to the target server were the creation of the read-only role and its grants (section 3), as you authorised.

## 1. Database identity (verified, not assumed)
| Item | Value |
|---|---|
| Server | Docker container `vansales-db` (image `postgres:15-alpine`), published as `localhost:5433` -> container 5432. Container IP seen by the server: 172.18.0.2 |
| Database / schema | `vansales` / `public` (only other database: `postgres`) |
| Version | PostgreSQL 15.18 |
| System identifier | 7668999167304208418 |
| Size | 12,860,775 bytes; 77 tables; 4 sequences; 24 foreign keys; 267 indexes |
| Data volume | Docker named volume `project_postgres_data` |
| Environment judgment | Development: 7 users, **0 orders, 0 reconciliations, 0 reconciliation items**, no production-sized data. Not a scratch database (it was created by the Docker stack, with the app's migration history) and no sign of production |
| Not the target | PostgreSQL 18 on `localhost:5432` (Windows service, the pgAdmin server `PostgreSQL 18`): the supplied credentials are rejected there and it was never read. The brief's "pgAdmin local server" turned out to mean this Docker database, per your later message |
Note: `vansales-db` had been stopped for 3 months. I started **only that container** (`docker start vansales-db`); the backend, web app and PgBouncer containers were not started, and no data was changed by starting it. It is still running.

## 2. Migration history of this database
11 of 18 migrations applied, all finished, no failures, none missing from the folder. **Pending: 7** - `20261106100000_receivables_pdc_lifecycle`, `20261106140000_inventory_integrity`, `20261106150000_ledger_sequence`, `20261106170000_m3_fulfillment_openings_finance`, `20261107100000_stock_conflicts`, `20261107120000_backorders`, `20261107140000_reconciliation_items_fk`. Consequently this database does not have, for example, `end_of_day_settlements.stock_reconciliation_id`. The inspection script was adjusted to cope with that (section 5).

## 3. Read-only access (verified)
Role `vansales_audit_ro`, created with the container's admin login (`vansales`, superuser inside the container): `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT`; role settings `default_transaction_read_only=on`, `statement_timeout=60s`; `GRANT CONNECT` on `vansales`, `USAGE` on schema `public`, `SELECT` on all 77 tables, `SELECT` on the 4 sequences (added because `pg_dump` reads sequence values; SELECT on a sequence cannot advance it). Its random password is stored only in the DPAPI store (`VANSALES_AUDIT_RO_PASSWORD.dpapi`), never printed.

Tests as that role (with the session read-only setting deliberately switched off, so only privileges were being tested):
- SELECT on `users`, `stock_reconciliation_items`, `_prisma_migrations`: allowed.
- INSERT, UPDATE, DELETE, TRUNCATE, CREATE TABLE, CREATE ROLE: all **denied** (permission denied).
- 0 of 77 tables with INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER privilege; 0 of 4 sequences with USAGE/UPDATE; owns 0 objects; no CREATE on schema or database.
- The inspection script itself independently confirmed `readOnlySession: true`, `roleCanWrite: false`.

## 4. Results (`scripts/inspect-reconciliation-orphans.js`, run as `vansales_audit_ro`)
| Question | Result |
|---|---|
| Total reconciliation records | **0** |
| Total reconciliation item records | **0** |
| Orphan items | **0** (0 missing parents, 0 products) |
| Orphans by reconciliation status | none (no orphans, and no reconciliations at all) |
| Approved reconciliation affected | **No** (none exist) |
| Foreign keys on `stock_reconciliation_items` | **none** (only the primary key): the constraint the migration adds is genuinely missing |
| Triggers on the two tables | 0 |
| Other references to the tables | no settlement-to-reconciliation link exists yet (that column belongs to a pending migration); no other dependencies found |
| Active sessions at the time | 0 |
Raw output: `D:\vsNG1\backups\m422-20261119-163359\orphan-inspection-vansales-20261119.json` (contains no credentials).
Interpretation: this database cannot show whether the historic orphan problem exists elsewhere, because it holds no reconciliation data. It proves the migration is safe *here*; it says nothing about any other database that actually ran end-of-day reconciliations.

## 5. Script change (backed up first)
`scripts/inspect-reconciliation-orphans.js` failed on this database (`column s.stock_reconciliation_id does not exist`), because it assumed a column from a pending migration. It now checks column and table existence and reports `schemaGaps` instead of failing. Backup: `D:\vsNG1\backups\m422-20261119-163359\inspect-reconciliation-orphans.js.before-schema-guard`. The first run's failure output is not kept; the second run is the one recorded.

## 6. Earlier rehearsal (scratch only, unchanged)
Role `pg_read_all_data` on a scratch database with one seeded orphan: found 1 orphan; with a superuser the script refused. See previous version of this report in the M4.2.2 backups if needed.
