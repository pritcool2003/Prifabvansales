# M4.3A Isolated PostgreSQL 15 migration rehearsal

Date: 2026-11-19. **Nothing was applied to the original `vansales` database.** All six pending migrations were rehearsed on disposable PostgreSQL 15.18 copies. `vansales` was only read (a backup dump, read-only queries); a final fingerprint after all the work is identical to the one taken at the start.

## 0. Verdict
| | |
|---|---|
| Can the six pending migrations bring `vansales` into line with the schema the application needs? | **Yes.** Applied to a restored copy one at a time, applied again to a second rebuilt copy, and run through the real `prisma migrate deploy` on a third copy, all six succeed, in 1.5 s total. The resulting schema is identical to what `prisma migrate deploy` builds from an empty database (88 tables, 48 foreign keys, 313 indexes, 1026 columns; same column, index and foreign-key hashes). |
| Does the application then work? | **Yes, for the workflows tested** (section 8): 116 of 116 server tests (after a harness problem on the first run was found and fixed), web and mobile typechecks, and an HTTP workflow on the migrated copy (31 of 31 checks, after a launch-method problem on the first run was found and fixed) (reconciliation create/read, settlement create, recount/discard twice, submit, reject, approve, ledger adjustment, lock, integrity). One real operational hazard was found while testing (section 8.3). |
| Is each migration ready for separate approval on `vansales`? | **All six: yes, with the conditions in section 12.** They have not been applied. I am asking for approval only now. |

## 1. Source and scratch identification
| | Source (read only) | Scratch (all work happened here) |
|---|---|---|
| Server | Docker `vansales-db`, PostgreSQL 15.18 | Docker `vansales-m43a-pg15`, PostgreSQL 15.18, same image digest `sha256:3d0f7584...56461f`, published on `127.0.0.1:55436` only, random password |
| Database | `vansales`, port 5433, system identifier 7668999167304208418 | `vansales_rehearsal` (migrations one at a time; rebuilt once and re-run), `vansales_deploycheck` (real `migrate deploy`), `vansales_test_template` plus per-test clones (test runner) |
| Not touched | PostgreSQL 18 on port 5432; the existing processes on ports 3000 and 3001 (PIDs 31220, 30488, unchanged at the end); PgBouncer/backend/webapp containers; no production service or credential; no Git; no M5 | |
| Started and stopped by me | | one test API on port 3199 (connected only to the scratch copy; `pg_stat_activity` on `vansales` showed 0 outside sessions while it ran), stopped afterwards; the scratch container is stopped, not removed |

## 2. Phase 1: backup and restore
- Fresh PostgreSQL 15-native dump (server's own `pg_dump`, read-only role): `D:\vsNG1\backups\m43a-20261119\vansales-m43a-pg15native-2026-11-19T14-21-40-346Z.dump`, 203,137 bytes, SHA-256 `f9486b83ed0c910ab0cc96ef72c4d52504f312e1280b068dc07359f5264640ad`, identical on host, in the container and in the manifest.
- Restored with the PostgreSQL 15 `pg_restore` (exit 0) into the isolated container.
- `scripts/verify-restore.js`: **77/77 tables, 49 rows, 0 mismatching tables; migrations 12/12 identical by name; foreign keys 25/25; indexes 267/267; sequences 4.** `VERIFY OK`.
- Extra fingerprint comparison source vs copy (columns, indexes, foreign keys, sequence values): identical (`schema_md5 21ec4ee7...`, `idx_md5 05f2d682...`, `fk_md5 547a654c...`).
- Gate passed, so the rehearsal went ahead.

## 3. Phase 2: what each migration does (read from the SQL, then confirmed by the rehearsal)
Dependencies between the six: **none among themselves** (no migration references an object created by another of the six); each needs only earlier applied schema. So any order works functionally; the order below is the lexical order that `migrate deploy` uses.
| # | Migration | Creates | Adds / changes | Indexes, constraints | Data transformation | Locking / loss risk | Existing data could violate? |
|---|---|---|---|---|---|---|---|
| 1 | `20261106100000_receivables_pdc_lifecycle` | table `collection_allocations` | enum value `BANK_TRANSFER`; `collections.invoice_id` becomes nullable, `+pdc_id`; `pdcs` +12 columns (incl. `received_at NOT NULL DEFAULT now`) | +8 indexes (3 unique/non-unique on `pdcs` incl. unique `receipt_no`, `client_request_id`), +3 FKs, +1 CHECK (`amount > 0`) | none | brief locks only; nothing dropped; unique indexes on new nullable columns cannot clash | no |
| 2 | `20261106140000_inventory_integrity` | tables `grns`, `grn_items` | ledger `+idempotency_key, from_location, to_location`; `warehouse_stocks +batch_key, batch_number, expiry_date, stock_status`; transfers, load requests, returns, reconciliation tables: many additive columns with defaults | **drops** the unique index `warehouse_stocks(warehouse_id, product_id)` and replaces it with a wider unique index; two **NOT VALID** CHECKs (`quantity >= 0`, `stock_quantity >= 0`); +5 FKs | none (defaults only) | index replacement briefly blocks writes; the new unique index is wider so cannot fail on existing rows | no (0 violating rows measured) |
| 3 | `20261106150000_ledger_sequence` | sequence `stock_ledger_seq_seq` | `stock_ledger.seq SERIAL` (NOT NULL, default `nextval`), `stock_reconciliations.period_end_seq` | +1 index | **existing ledger rows are numbered in physical order, not chronological order** | `ADD COLUMN ... SERIAL` rewrites the whole `stock_ledger` table under an exclusive lock | no |
| 4 | `20261106170000_m3_fulfillment_openings_finance` | `system_settings`, `order_fulfillments`, `order_fulfillment_lines`, `credit_note_allocations`, `opening_balances`, `opening_balance_lines` | `orders +order_type, warehouse_id, invoice_discount`; `warehouse_stocks +reserved_qty`; `territories`, `collections`, `pdcs`, `collection_allocations` (`invoice_id` nullable, `+debit_note_id`), `stock_reconciliations +warehouse_id`, `stock_reconciliation_items +damaged_count, expired_count`, `end_of_day_settlements +stock_reconciliation_id`, `settlement_inventory_items +4` | +18 indexes, +13 FKs (incl. `end_of_day_settlements -> stock_reconciliations ON DELETE SET NULL`), +5 CHECKs (one **NOT VALID**: `reserved_qty` between 0 and `quantity`) | none | additive; the unique index on the new nullable settlement column cannot clash | no (0 violating rows measured) |
| 5 | `20261107100000_stock_conflicts` | table `stock_conflicts` | none | +2 indexes (one unique) | none | none | no |
| 6 | `20261107120000_backorders` | table `order_backorders` | none | +2 indexes (one unique), +2 FKs (`RESTRICT`) | none | none | no |
None of the six deletes rows. Only #2 drops an object (one index, replaced by a wider one).
**Rollback limitations** (what cannot simply be undone once real data exists):
1. The enum value `BANK_TRANSFER` cannot be removed without recreating the type; `collections.invoice_id` can only go back to NOT NULL while no row has it NULL; dropping `collection_allocations` or the new `pdcs` columns loses whatever was recorded in them.
2. The narrow unique index on `warehouse_stocks` cannot be restored once the same product exists in several batches/statuses; new columns hold data that would be lost if dropped.
3. Dropping `seq` is possible, but `period_end_seq` values already recorded on reconciliations would be lost.
4/5/6. New tables and columns can be dropped, with loss of what they hold; `invoice_id` nullability in `collection_allocations` has the same reversal condition as in #1.
Before any real data is written the rollback is simple (drop the objects, delete the history row); after, rollback means restoring the pre-migration backup.

### Ordering and the already-applied FK migration
`20261107140000_reconciliation_items_fk` is applied and recorded although all six pending migrations have earlier names. Findings:
- It depends only on `stock_reconciliations` and `stock_reconciliation_items` from the already-applied `add_missing_schema_for_indexes`, and none of the six touches that constraint or writes rows to those tables (they only add columns). So the order has **no functional effect**.
- Prisma accepts the history: `migrate status` reported only the six as pending, never "diverged", "drift" or "modified", before, during and after every step.
- `prisma migrate deploy` on a copy in exactly `vansales`'s state (12 applied, FK recorded) applied **exactly the six, in lexical order, exit 0**, and finished with "Database schema is up to date!". The history table then shows the FK row first and the six after it (by start time), which is cosmetic.
- Recommended rehearsal and execution order: the lexical order in the table (numbers 1 to 6).
- The history rows written by `migrate resolve --applied` (psql route) have `applied_steps_count = 0`; those written by `migrate deploy` have 1. Cosmetic.

## 4. Phase 3: controlled rehearsal on the copy, one migration at a time
Each step: file copied into the container, `psql -U postgres -d vansales_rehearsal -X -1 -v ON_ERROR_STOP=1 -f step.sql` (one transaction, `lock_timeout` 5 s, `\timing on`), then `prisma migrate resolve --applied <name>` and `prisma migrate status` against the copy only (from a workspace with no `.env`; Prisma printed the target `...55436`), then the integrity checker (every pre-existing table's rows fingerprinted on its original columns, every foreign key checked for orphans, every NOT VALID check tested). Exit code and server time are from the first run, with the second independent run in brackets.
| # | Migration | Exit | Server time | Tables / columns / indexes / FKs after | History |
|---|---|---|---|---|---|
| 0 | baseline (restored copy) | | | 77 / 829 / 267 / 25 | 12 finished |
| 1 | `receivables_pdc_lifecycle` | 0 (0) | 54 ms (43 ms) | 78 / 849 / 275 / 28 | 13; status lists the other 5 |
| 2 | `inventory_integrity` | 0 (0) | 87 ms (131 ms) | 80 / 918 / 288 / 33 | 14 |
| 3 | `ledger_sequence` | 0 (0) | 41 ms (37 ms) | 80 / 920 / 289 / 33 (+1 sequence) | 15 |
| 4 | `m3_fulfillment_openings_finance` | 0 (0) | 174 ms (431 ms) | 86 / 999 / 307 / 46 | 16 |
| 5 | `stock_conflicts` | 0 (0) | 23 ms (21 ms) | 87 / 1012 / 310 / 46 | 17 |
| 6 | `backorders` | 0 (0) | 26 ms (21 ms) | **88 / 1026 / 313 / 48** | 18; **"Database schema is up to date!"** |
After every step: no pre-existing table's data changed (only `_prisma_migrations`), 0 foreign-key orphans, 0 rows violating any NOT VALID check, each history row finished and not rolled back with a checksum equal to the file's SHA-256. No step failed, so no stop was needed and nothing was edited (SQL or history).
**Separate run with the real tool:** `vansales_deploycheck` restored from the same dump, then `prisma migrate deploy` (copy only): exit 0, 1.5 s wall, applied the six in order, status up to date.

## 5. Before and after schema; comparison with what is expected
- 77 tables, 829 columns, 267 indexes, 25 FKs, 4 sequences, 2 CHECKs -> **88, 1026, 313, 48, 5, 11 CHECKs**.
- **Identical to a database built from nothing by `prisma migrate deploy`** (the test runner's template, built in the same container): tables 88, FKs 48, keys/checks 208, indexes 313, sequences 5, enums 7, columns 1026, and the same MD5 of column definitions, of index definitions and of foreign-key definitions. (The foreign-key hash of the rehearsal copy differs only after I ran `VALIDATE CONSTRAINT` on the copy at the end, section 8.5; it was equal before.) The copy migrated step by step, the copy migrated by `migrate deploy`, and the from-scratch template are the same schema.
- `prisma migrate diff` against `schema.prisma` after the six: **0 missing tables, 0 missing columns, 0 missing indexes.** What remains is the old, separate drift already documented in `M4_2_MIGRATION_DRIFT_ASSESSMENT.md`: 84 foreign keys declared in the Prisma schema but never created (that assessment's 85 minus the one applied), 2 indexes and 1 column (`debit_notes.vat_breakdown_json`) that the database has and the schema does not, and 11 default/nullability differences. None of these affect any query the application makes; none was touched.
- The earlier `P2022` (missing column) errors on `vansales` (M4.2.3) all came from the six pending migrations; on the migrated copy every one of those queries works.

## 6. Data integrity findings
- The development data is tiny and mostly empty: 49 rows in 12 tables (7 users, 2 products, 2 van-stock rows, 1 van, and so on); `stock_ledger`, `warehouse_stocks`, `orders`, `pdcs`, `collections`, `end_of_day_settlements` are empty. So **the rehearsal proves the SQL runs and the structure is right; it cannot prove behaviour on populated data**. In particular untested on real volume: the `stock_ledger` rewrite (#3), numbering order of historic ledger rows (#3), index builds (#1, #2, #4), and the NOT VALID checks against real quantities (0 violations here only because there are no rows).
- Pre-existing rows are bit-for-bit unchanged after all six (fingerprint per table, original columns).
- No orphan rows in any foreign key before, during or after; no constraint violations.
- The inventory integrity endpoint reports `ok:false` with drift of exactly 48 units per product on the test salesman: that is the **seeded van stock (48 + 48) that never had ledger entries**, a property of the dev data, present before the migrations; the approval's ledger adjustment did not create or remove it.

## 7. Phase 4: automated tests (scratch container only)
Runner: `scripts/run-tests.js`, 14 files, template built by `prisma migrate deploy` in the container, each file on its own clone; a throw-away random `JWT_SECRET` was used (never the real one).
| Item | Result |
|---|---|
| Server tests, final run (`127.0.0.1`) | **PASS 116 of 116** (14 of 14 files; 55 s) |
| Server tests, first run (`localhost`) | 113 of 116: 3 concurrency tests FAILED (`inventory` concurrent deductions, `m421` concurrent discards, `series-concurrency`) with Prisma `P2028` "Unable to start a transaction in the given time". Cause found and proven, not guessed: my container listened on IPv4 only, Prisma tries IPv6 `::1` first for `localhost`, and a refused loopback connect takes 2067 ms on this Windows host, which equals Prisma's 2 s wait. With `127.0.0.1` the same 8-way concurrent discard finishes in 33 ms (one delete, seven no-ops). Reported as a harness issue, not as a pass |
| Reconciliation, ledger, settlement, inventory, backorder, receivables, VAT, security, series, soft-delete, storage tests | all inside the 116 PASS above (`m421` 15, `m3` 21, `m4` 4, `m41` 7, `inventory` 23, `receivables` 14, `security-regression` 13, `stock-concurrency` 1, `series-*` 5, `soft-delete` 1, `storage` 4, `vat` 6, `middleware-jwt` 2). The `m421` test "the database rejects a new reconciliation item without a parent" passes |
| Web typecheck (`npm run typecheck`) | **PASS** (exit 0, 27 s) |
| Mobile typecheck (`npm run typecheck:mobile`) | **PASS** (exit 0, 19 s) |
| `npm run lint`, `test:smoke` scripts, audits, mobile app on a device/emulator, Next.js web UI | **NOT TESTED** |
Unit and integration tests alone are not claimed as application validation; section 8 is the application-level evidence.

## 8. Phase 5: application workflow on the migrated copy
Method: a dedicated API instance (`cd server && node index.js`, port 3199, `NODE_ENV=development`) connected only to the scratch copy; HTTP calls with bearer tokens from real logins (three existing users given known random passwords on the copy only); every database claim checked by reading the copy. No SQL substituted for the discard.
### 8.1 Results: 31 checks, all PASS
The clean run (server started from `server/`, rebuilt copy) executed 30 checks: 29 PASS and 1 FAIL caused by a mistake in my test (the negative-count request was aimed at a salesman who already had a pending count, so the service correctly answered 409 before validating quantities). That one was rerun correctly (PASS) together with one extra validation check (damaged units without a warehouse, PASS): 29 + 2 = **31 PASS, 0 FAIL, 0 application defects found in this run**. The table groups them.
| # | Check | Result |
|---|---|---|
| 1 | admin and salesman login | PASS |
| 2 | create pending reconciliation (201, PENDING, 2 items) | PASS; database shows parent plus 2 children linked by `reconciliation_id` |
| 3 | retrieve: appears in `GET /api/stock-ledger/reconciliations` with its 2 items | PASS |
| 4 | second pending count for the same salesman refused (409 `RECONCILIATION_PENDING`) | PASS |
| 5 | empty item list refused (400 `ITEMS_REQUIRED`); negative count refused (400 `INVALID_QUANTITY`); damaged units without a warehouse refused (400 `WAREHOUSE_REQUIRED`) | PASS (the negative-count check was first wrongly aimed at a salesman who already had a pending count, so it answered 409; my test's mistake, rerun correctly and PASS) |
| 6 | a salesman cannot create a reconciliation for another user (403) | PASS |
| 7 | create end-of-day settlement with a stock count (201, linked PENDING reconciliation with 2 items) | PASS |
| 8 | retrieve the settlement (200, 2 inventory lines) | PASS |
| 9 | **discard via the supported path**: recount `PUT /api/settlements/:id` (200): new reconciliation linked; old parent gone, old items gone, no orphans, `RECONCILIATION_DISCARDED` audit entry x1, new items hold the recounted values | PASS |
| 10 | submit (200), reject (200), recount of the rejected settlement (200): second discard, previous reconciliation and items gone | PASS |
| 11 | submit again and approve (200, APPROVED, locked): reconciliation APPROVED, 1 ledger adjustment posted, van stock now equals the physical count (48 and 46) | PASS |
| 12 | approved settlement locked: recount refused (409), approved reconciliation kept | PASS |
| 13 | `GET /api/inventory/integrity` answers 200 | PASS (reports the seeded 48-unit drift, section 6) |
| 14 | no orphan items at the end; foreign key still present, cascade, NOT VALID | PASS |
### 8.2 Foreign key checks done in SQL on the copy (labelled: not application tests)
- Deleting a parent reconciliation directly: 2 items removed by the cascade, the other reconciliation's 2 items untouched, 0 orphans. (The application itself never relies on the cascade: it deletes the items first.)
- A direct orphan insert is rejected: SQLSTATE 23503 on `stock_reconciliation_items_reconciliation_id_fkey`.
### 8.3 Operational hazard found: launching the server from the repository root silently loses reconciliation items
My first workflow run (server started as `node server/index.js` from the repo root) **failed 9 of 30 checks** and I did not hide it: reconciliations and settlements were created and approved with **zero items**, no error. Root cause, proven in-process: outside production, `server/index.js` registers `ts-node`, which reads the `tsconfig.json` of the working directory. From the repo root that is the Next.js config (`target: es5`, `allowJs: true`), so the server's JavaScript is recompiled to ES5, where `for...of` over a `Map` silently iterates nothing: the service built an empty item list and inserted the parent only. Same call in-process with the working directory `server/` (the project's `npm run server` does `cd server && node index.js`, picking up `server/tsconfig.json`, ES2022): 2 items; with `NODE_ENV=production` (no ts-node, as in `Dockerfile.backend`): 2 items. After I restarted the test server from `server/`, the rerun on a rebuilt copy gave the results in 8.1.
This is independent of the migrations and also a risk in the repo itself (a dev who starts the server from the root gets silent data loss). I made no code change (out of scope); recommendation in section 13.
### 8.4 Not covered by the workflow test
Mobile sync of settlements, damaged/expired disposal through a warehouse (`warehouse_stocks` is empty), warehouse allocation and fulfilment, backorders, PDC lifecycle and collection allocations, opening balances, credit-note allocation: the tables exist and the server tests touch them, but no end-to-end workflow was exercised.
### 8.5 Bonus: `VALIDATE CONSTRAINT` rehearsal (copy only)
After the cascade check removed the last parentless possibility, `VALIDATE CONSTRAINT` on the reconciliation items FK succeeded on the copy (230 ms wall) and the constraint became validated. It was **not** run on `vansales`, which still shows `convalidated = false`; whether and when to validate there remains a separate decision.

## 9. Performance and locking
- Server time per migration: 21 ms to 431 ms (table above); `prisma migrate deploy` for all six: 1.5 s wall. These are on near-empty tables.
- Reasoned, **not measured at scale**: `ADD COLUMN stock_ledger.seq SERIAL` rewrites the table under an exclusive lock (cost grows with ledger size); non-concurrent `CREATE INDEX` blocks writes to its table while it builds (#1, #2, #4); the unique-index swap on `warehouse_stocks` (#2) briefly blocks writes; foreign keys added to populated tables are validated by a scan (`collections`, `pdcs`, `end_of_day_settlements`, `territories`). Everything else is metadata-only. `vansales` is small enough that none of this matters there; it matters for any larger database.
- Unrelated finding that affects performance testing on this host: IPv6-first resolution of `localhost` costs about 2 s per new connection when the target listens on IPv4 only (section 7).

## 10. Backups and artefacts (all preserved)
`D:\vsNG1\backups\m43a-20261119`: the source dump and manifest (above), and `rehearsal-after-six-migrations-and-workflow.dump` (250,931 bytes, SHA-256 `87a2ff63...88d5`, the final state of the rehearsal copy: six migrations applied, workflow data, FK validated; copy data only). Earlier dumps in `m422-vansales-20261119` are untouched. The scratch container `vansales-m43a-pg15` is **stopped, not removed** (databases `vansales_rehearsal`, `vansales_deploycheck`, `vansales_test_template`); `docker rm -f vansales-m43a-pg15` deletes it, `docker start` brings it back. Temporary credential files were deleted.

## 11. State of the original `vansales` after all of this
Fingerprint identical to the start of the work (77 tables, 829 columns, 267 indexes, 25 foreign keys, same hashes); 12 finished migrations; 0 reconciliations and items; the items foreign key still **NOT VALID**; users 7, audit log 6, refresh tokens 5 (so even logins never touched it); no session from outside. No migration, no `migrate deploy`, no `VALIDATE` was run against it.

## 12. Recommendation per migration (each remains unapproved until you say so)
| # | Migration | Ready for separate approval on `vansales`? | Conditions |
|---|---|---|---|
| 1 | `receivables_pdc_lifecycle` | **Yes** | fresh PG15-native backup first |
| 2 | `inventory_integrity` | **Yes** | same; note it replaces a unique index (rollback limit, section 3) |
| 3 | `ledger_sequence` | **Yes for `vansales`** (0 ledger rows, so the rewrite is instant and numbering order is moot) | **Not** automatically ready for any database that already has ledger rows: check the numbering order and the lock time first |
| 4 | `m3_fulfillment_openings_finance` | **Yes** | same backup |
| 5 | `stock_conflicts` | **Yes** | same backup |
| 6 | `backorders` | **Yes** | same backup |
Suggested single approval: apply all six to `vansales` in the lexical order of section 3, with `prisma migrate deploy` run only from a workspace that has no project `.env` and explicit `DATABASE_URL`/`DIRECT_URL` for `localhost:5433/vansales` (it applied exactly these six on the copy in 1.5 s), after a fresh PostgreSQL 15 backup verified by restore, with no application session on the database, then re-verify with the integrity checker and the workflow test. Alternative: the psql-per-file route used in M4.2.2 (also rehearsed here). Rollback: restore from the pre-migration backup into a new database (the section 3 notes explain why a SQL rollback is only clean before real data exists).

## 13. Remaining risks and recommendations
1. **Populated databases are untested** (volume, `seq` numbering order, lock time). Any non-development database needs its own rehearsal with a realistic copy first.
2. **Silent data-loss launch hazard** (section 8.3): recommend a separate, approved fix: start the server with `NODE_ENV=production` or from `server/`, or give the ts-node registration an explicit `project`/`compilerOptions` so the root Next.js `tsconfig.json` can never be picked up; and add a startup self-check or a test that creates a reconciliation through the HTTP route. Not changed here.
3. **Backup and restore tooling must use PostgreSQL clients of the same major version** as the server (recorded earlier); and **local test databases should listen on IPv4 and IPv6, or be addressed as `127.0.0.1`**, or Windows adds 2 s per connection.
4. The old drift remains (84 missing foreign keys, 2 extra indexes, 1 extra column, 11 default differences); the six migrations neither fix nor worsen it.
5. The FK on `stock_reconciliation_items` is still NOT VALID on `vansales`; validating it is optional and separate (it worked on the copy).
6. Not covered: mobile sync of settlements, warehouse-side flows, PDC/allocation flows, and any UI testing.
7. `vansales` seed van stock has no ledger history, so the integrity endpoint shows `ok:false` (48 units per product): expected for this dev data.
8. Still open from earlier milestones: `.env` permissions fix (needs an elevated `icacls`), checking other places where the old JWT secret may have been used, physical-device testing, HTTPS API and signing key, production secret manager.
