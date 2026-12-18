# Technical Debt

- server/index.js: 3.9k-line monolith with inline routes; extract per module.
- Mojibake in log strings (double-encoded emoji).
- Stub behaviour left as comments (PDC clear).
- Several prisma/schema_*.prisma fragments plus temp_indexes/migration.sql outside migrations.
- Stray test/utility scripts in server/ root; scratch/ holds a minio.exe binary.
- `.env` and two client zip bundles sit in the tree: keep out of VCS; rotate secrets if bundles were shared.
- Mixed JS/TS server; Next 13.5 and ESLint 8 are aging.
- RC1 scores are static-analysis based; not a production certification.
- `middleware/audit.js` is unused dead code (superseded by services/auditService.js).
- Smoke scripts under scripts/ are mostly static contract checks, not behavioural tests.
- Docker Desktop on the dev machine does not start (WSL distro docker-desktop stopped); tests use a scratch Postgres.
- Migration drift (DATABASE_ANALYSIS DB-10).
- `batches` table unused (DB-14). `database.js` still has legacy helpers using a stale unique key (`updateVanStock`), unused.
- HTTP check scripts live in the session scratchpad, not in the repo.
- Two load-request API families (`/api/van-stock/load-request*`, `/api/load-requests*`) plus the new `/api/inventory/load-requests`; the legacy ones are thin wrappers and should be retired when web/mobile move over.
- `settlementService` still trusts client stock counts.
- Mobile dev build raises an uncaught `Cannot assign to read-only property 'NONE'` at startup under Hermes (React Native `Event` constants); `scripts/patch-react-native-event.js` exists for this but did not prevent it in the native debug build.
- Mobile End Day previously accepted a free-text `productId,...` box; replaced by a structured list, but the screen has no unit tests.
- Legacy collection/credit-note screens in the web app still assume one invoice per receipt and do not expose allocation, credit-note application or debit-note collection (APIs ready).
- Reservations are not shown on the van-stock or stock-level reports yet.
- The scratch database now holds hundreds of warehouses and orders from repeated test runs; recreate it (initdb) before a clean performance run.

## Added in M4
- Per-IP login/write rate limits (depot NAT); search without trigram index; reconciliation not incremental; 5 M3 seed invoices with inconsistent status on the scratch DB; Bluetooth printing library not installed; browser tests for inventory/finance workflows not automated.

## Added in M4.1
- Mobile stays on the last synced balance while offline; incremental (since-based) sync not implemented; negative-stock van counts cannot be approved; stock-conflict navigation badge missing; -PallowCleartext opt-in unreliable; ARM64 build never run on a device; Bluetooth printing not implemented.

## Added in M4.2
- No physical-device testing; ARM64 build never run. Hand-tapped coverage missing for Collections, Returns, Van Unload, Stock Count, End-of-Day, image upload.
- D2 (403 instead of re-login after a user-id change), D3 (logout does not warn about unsynced work), D5 (Retry gives no feedback).
- `deletePendingReconciliation` leaves orphan `stock_reconciliation_items` (no FK, no cascade).
- 85 missing foreign keys; destructive drift items unapplied (see `M4_2_MIGRATION_DRIFT_ASSESSMENT.md`).
- `-PallowCleartext=true` does not change the manifest; docker-compose publishes DB/pgbouncer/backend ports and uses node:18.
- Test files share one database: run the suite with `--test-concurrency=1`.
