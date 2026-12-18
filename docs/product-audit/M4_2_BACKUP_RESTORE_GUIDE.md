# M4.2 Backup, restore and operational recovery guide

Scope: PostgreSQL, uploaded files, secrets, application rollback, migrations, incidents. The database and file tools below were **run for real against the scratch databases** (results in section 8). Nothing was run against a production or the user's existing local database. Existing documents `DATA_OPERATIONS.md` and `INCIDENT_RESPONSE.md` stay valid; this guide replaces their backup command with the hardened scripts and adds what they lack.

## 1. Database backup
**Command** (use a *direct* PostgreSQL connection, not PgBouncer; the PostgreSQL client tools `pg_dump`, `pg_restore`, `psql`, `createdb` must be on PATH):
```
set DATABASE_URL=postgresql://backup_user:***@db-host:5432/vansales?sslmode=require
set BACKUP_DIR=D:\secure-backups\vansales
node scripts/backup-postgres.js            # or: npm run db:backup
```
What it does: custom-format compressed `pg_dump`, `--no-owner`; removes Prisma-only URL parameters; passes the password through `PGPASSWORD` (not visible in the process list); writes `<db>-<UTC timestamp>.dump` plus `.dump.json` with SHA-256, size, tool version.
**Why it was changed:** the original script passed the raw `DATABASE_URL` to `pg_dump`, which fails on every normal Prisma URL (`pg_dump: error: invalid URI query parameter: "schema"`, reproduced) and exposed the password on the command line.

Schedule and retention (from `DATA_OPERATIONS.md`, kept): nightly plus **before every migration or release**; keep 30 daily, 12 weekly, 12 monthly; copy to encrypted storage in a different failure domain (another account / region / offline disk); the backup role needs read-only access (`pg_read_all_data`). For point-in-time recovery enable WAL archiving (`archive_mode=on`, `archive_command` or a managed service); the nightly dump alone loses up to 24 hours of orders, collections and stock movements. Decide the acceptable loss (RPO) with the business: for van sales, 24 hours of lost transactions is probably too much, so WAL archiving or a managed database with PITR is recommended before go-live.

## 2. Database restore
Always restore into an **isolated** database first, verify, then decide how to cut over.
```
node scripts/restore-postgres.js <dump> postgresql://admin:***@host:5432/vansales_restore_check --create --source-url=<live read-only URL>
```
Built-in safety (tested): refuses a target name that does not contain `restore`, `scratch` or `test` (override `--force-name` is deliberate), refuses the same database as the source, refuses a dump whose SHA-256 does not match its manifest, never touches the source. After `pg_restore` it runs `scripts/verify-restore.js`: exact row count of every table, identical `_prisma_migrations` list, foreign-key, index and sequence counts.
Cut-over (outage procedure): stop the API and web app; take a fresh dump of the damaged database as evidence; restore into a new database name; verify; point `DATABASE_URL`/`DIRECT_URL` at it (or rename databases during the stop); start the API; run the smoke tests in section 7; reconcile data entered after the backup time (mobile devices keep their offline queues and will re-sync; the server's idempotency keys prevent duplicates).

## 3. File storage backup (images, documents)
- **S3-compatible bucket (recommended):** enable versioning and cross-region or cross-account replication; lifecycle-expire old versions after 30-90 days; backups are the bucket's versions. Test a restore by retrieving a deleted object version.
- **Local `private_uploads` volume:** `node scripts/backup-uploads.js backup private_uploads D:\secure-backups\vansales` copies the tree and writes `manifest.json` (path, size, SHA-256 per file) then re-verifies; `verify <dir> [live-dir]` re-hashes; `restore <backup-dir> <empty-dir>` restores and verifies. Run it with the database backup so the two correspond (database rows reference file names).
- The database holds only references (file names / URLs): a database restore without the matching files shows broken images; always keep both from the same time.

## 4. Secret recovery
| Secret | Where it lives | If lost | Recovery |
|---|---|---|---|
| `JWT_SECRET`, DB and S3 credentials | secret manager / root-only `.env` on the host | JWT: nobody can validate sessions | generate new values, deploy, all users log in again; DB/S3: reset in the provider console |
| Android upload / signing keystore + passwords | company vault + offline copy | cannot publish updates to the same app | with Play App Signing enrolled, request an upload-key reset from Google; without it the app identity is lost |
| Backup encryption keys | vault, separate from the backups | backups unreadable | keep two key custodians; test decryption in each restore drill |
| TLS private key | host / certificate manager | site down | re-issue (Let's Encrypt) |
Rules: secrets never in the repository, images, tickets or chat; an offline sealed copy of the keystore and the vault recovery codes in two locations; document who holds them; test recovery once a year.

## 5. Application rollback
- Keep the previous container images and the previous mobile APK/AAB. Tag every deployment (image tag = release id) and record the database migration state (`npm run db:migration-status`).
- **Code-only rollback:** redeploy the previous image; safe when no migration ran in the release.
- **Release with migrations:** the additive migrations used so far (new tables/columns, indexes) are backward compatible: the previous code ignores them, so rolling the code back does not require rolling the schema back. Never run `prisma migrate reset` or `db push` on a shared database.
- **Mobile rollback:** Play staged rollout (halt, then re-promote the previous version code); devices keep working offline because the API is backward compatible only within one app generation, so raise the server's minimum supported version deliberately.
- Feature flags (`FF_*` in `/api/mobile/runtime-config`) switch features off without a redeploy.

## 6. Migration backup and rollback
1. Backup (section 1) and record the file + checksum in the release ticket; restore-test it when the release touches money or stock tables.
2. `npm run db:migration-status` then `npx prisma migrate deploy` (migration role).
3. Smoke tests; `GET /api/inventory/integrity` and `GET /api/receivables/reconciliation` must return `ok: true` (or the same known drift as before).
4. Rollback: for additive migrations redeploy the previous code (section 5). For a destructive or failed migration restore the pre-release backup into a new database and cut over (section 2). Destructive SQL (dropping columns, tightening NOT NULL, the "approval required" items of the drift assessment) is never applied without a verified backup and your approval.
5. Migrations are forward-only files in `prisma/migrations`; do not edit applied ones.

## 7. Operational incident checklist
1. Record UTC time, who is affected, screen/endpoint, and the `X-Request-Id` (`INCIDENT_RESPONSE.md`).
2. `GET /health` then `GET /ready` (database). Check the proxy, the API container, PgBouncer connections, disk space, certificate expiry.
3. Search logs by `rid`; check Sentry; check recent deployments and migrations.
4. Classify severity (critical: data exposure/corruption or API down; high: orders, collections, settlement or sync cannot complete).
5. Stop the bleeding: feature flag off, scale/restart, or maintenance page. For suspected exposure rotate `JWT_SECRET`, preserve logs.
6. **Before any database remediation take a backup.** Stock or receivable discrepancies: run `/api/inventory/integrity` and `/api/receivables/reconciliation`, review the `STOCK_CONFLICT_*` and audit entries; correct through audited adjustments, not direct SQL.
7. Mobile sync problems: check pending stock conflicts (`/dashboard/inventory/stock-conflicts`), the sync-issues page, and that the app's queue drains after the fix; devices retry safely (idempotent request ids).
8. Communicate, then write the post-incident note: timeline, cause, fix, follow-up test.
Smoke test after any recovery: login, product/customer search, create an order, post a GRN, record a collection, mobile login + sync, integrity and reconciliation checks, file download.

## 8. What was tested (scratch databases only)
| Test | Result |
|---|---|
| Backup of a Prisma-style URL (`?schema=public&connection_limit=5`) | OK (0.8 s, 257 KB); the old script's command reproduces `invalid URI query parameter "schema"` |
| Backup of the performance database (88 tables, 443,986 rows) | OK, 2 s, 8.8 MB, SHA-256 recorded |
| Restore of that dump into an isolated database | 37 s; `verify-restore`: 88/88 tables identical row counts, 17/17 migrations identical, 47 foreign keys, 313 indexes, sequences present |
| Restore of the small browser-test database | 869 rows, all identical |
| Refusal tests | non-isolated target name refused; target equal to the source refused; dump with one flipped byte refused on checksum |
| File backup / restore with 4 real files (nested directories) | backup verified, restore into an empty directory verified by hash; non-empty target refused; a tampered backup file detected (`CORRUPT`) and its restore refused |
| **Not tested** | WAL/PITR, restore from encrypted off-site storage, a restore of the *production* database, secret-manager recovery, Play key reset, S3 version restore, restore time at production size (the largest dataset restored here is 8.8 MB / 0.44 M rows) |

## 9. Status classification
| Item | Status |
|---|---|
| Backup / restore / verify / storage-backup scripts | Implemented; automated-tested (run end to end on scratch databases) |
| Restore drill on a scratch copy | Done (this document, section 8) |
| Scheduled backups, off-site copy, WAL archiving, alerts on backup age | Blocked: infrastructure not provisioned; awaiting approval |
| Secret recovery, Play signing recovery | Documented only |
| Rollback procedures | Documented; the mobile and image rollback paths were not exercised |
