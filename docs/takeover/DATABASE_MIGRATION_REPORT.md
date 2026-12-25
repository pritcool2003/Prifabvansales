# DATABASE MIGRATION REPORT (takeover, 2026-12-18)

## Actual state found in the ZIP
- 18 migrations in `prisma/migrations/` (2025-11-14 init … 2026-11-07 `reconciliation_items_fk`), `migration_lock.toml` = postgresql; 87 models in `schema.prisma` (plus 13 unused partial `schema_*.prisma` fragments that Prisma does not read).
- The ZIP contains no database. The historical statement "7 pending in development" refers to the developer's own database, which was not supplied and was not touched; it cannot be verified from here.
- **reconciliation_items FK** (`20261107140000`): idempotent DO-block that adds `stock_reconciliation_items_reconciliation_id_fkey` `NOT VALID` (ON DELETE CASCADE) only if absent. Ordering is correct: it runs after `20261106140000_inventory_integrity` and depends only on tables from earlier migrations. The root cause of its orphans (`deletePendingReconciliation`) was already fixed in M4.2.1. It is now validated by the new migration when no orphans exist.
- Fresh install from the 18 migrations vs `schema.prisma` (`scripts/check-schema-drift.js`): 85 missing foreign keys, 1 unvalidated FK, `debit_notes.vat_breakdown_json` not in the schema, `credit_note_lines.qty` / `debit_note_lines.qty` nullable in the DB, default differences, two extra indexes.

## Change: `20261218100000_referential_integrity`
Additive and idempotent:
1. Adds the 85 foreign keys (exact definitions from `prisma migrate diff`, i.e. the schema's `onDelete`/`onUpdate`) **NOT VALID**, each only if a constraint of that name does not exist (safe for `db push` databases).
2. Validates every not-yet-validated FK one by one; a constraint blocked by legacy orphan rows stays NOT VALID with a NOTICE — the deploy does not fail and no row is changed.
3. Defaults: credit/debit note `date` and `place_of_supply_emirate`, line `qty` default 0; `qty` NOT NULL only if no NULL exists.
4. Renames the truncated `warehouse_stocks` unique index to the name Prisma expects (only if needed).
`schema.prisma` now declares `debit_notes.vat_breakdown_json`, the two `approved_by_id` indexes and the DB defaults of three `updated_at` columns — so no destructive change is needed.

## Evidence (scratch PostgreSQL 16.15)
| Scenario | Result |
|---|---|
| Fresh install, 19 migrations | all applied; `check-schema-drift.js` → **0 drift items**; 132 FKs, 0 unvalidated |
| Re-run of the new migration on the same DB | no-op, no error |
| Upgrade from the 18-migration schema with planted orphans (a reconciliation item without parent, van stock for a missing salesman) | migration succeeds; exactly those 2 FKs left NOT VALID; orphan rows untouched; drift report names them |
| Rollback `docs/product-audit/migration-drift/06_rollback_foreign_keys.sql` | 85 FKs dropped (no data change); re-applying the migration returns to 0 drift |
| Full server suite (797 tests) on a template with every FK enforced | pass (except 2 IPv6-only harness tests) |
| Performance dataset (440k rows) seeded with FKs enforced | no violations |
| Migration history | `_prisma_migrations` rows with Prisma's checksum (SHA-256 of `migration.sql`) |

Not run here: `prisma migrate deploy`/`status` with the native schema engine (not downloadable in this sandbox — an equivalent runner applied the same SQL files in order with `ON_ERROR_STOP`). CI (`verify.yml`) runs `prisma migrate deploy`, `db:migration-status` and the drift check on every push.

## Database release checklist
1. Fresh verified backup: `npm run db:backup`; restore it into a scratch database (`scripts/restore-postgres.js`, `scripts/verify-restore.js`).
2. On the restored copy: `npx prisma migrate status`, then `npx prisma migrate deploy`; read the NOTICE lines.
3. `DATABASE_URL=<copy> node scripts/check-schema-drift.js` — expect 0 items, or only `foreign-key-not-validated` for tables with orphans.
4. If any FK is NOT VALID: run `docs/product-audit/migration-drift/01_orphan_checks.sql` (read-only), quarantine orphans per `M4_2_MIGRATION_DRIFT_ASSESSMENT.md` §6 (copy, review with the business, then remove), then `psql -f scripts/validate-foreign-keys.sql`.
5. Run the application smoke tests against the copy (`npm run test:smoke`, `UAT_API_URL=... npm run uat:preflight`).
6. Production window: backup → `prisma migrate deploy` → `node server/scripts/seedDocumentSeries.js --dry-run` then `--apply` (CUST/ST series; last step before opening traffic) → `/health` and `/ready` 200.
7. Rollback: FKs via `06_rollback_foreign_keys.sql`; anything else by restoring the pre-change dump (`M4_2_BACKUP_RESTORE_GUIDE.md`).
Rules kept: never `migrate reset`/`db push` on production; never delete production rows without quarantine and sign-off.

## Change (2026-12-24): `20261224100000_stored_files` and the order totals backfill
- `stored_files` is a new table: filename (PK), uploaded_by_id (FK to users, ON DELETE SET NULL), purpose, mime type, size and created_at. The change is additive and idempotent, and existing tables are untouched. Fresh install of 22 migrations: `check-schema-drift.js` reports **0 drift items**.
- `scripts/recalculate-order-totals.js` rewrites only `orders.total_amount` and `orders.total_discount_amount`, from the stored lines. It is a dry run by default. `--apply` requires `--confirm-database=<name>` and writes one transaction per batch. A row is updated only if it is unchanged since it was read, and each run writes one audit-log summary entry. Invoices, ledgers and receivables are not touched.
- Measured on the 40,080-order scratch performance database: dry run in 3 s; apply in 13 s; a second run reported 0 changes. These synthetic orders had random totals, so every row changed. Expect real data to change mainly for office orders, which were stored pre-VAT.

## Changes (2026-12-24, competitor coverage): migrations `20261224120000` to `20261224170000`
All are additive and idempotent (`IF NOT EXISTS`, guarded foreign keys).
- New tables: surveys and questions/responses, assets and movements/verifications/service requests, sales target lines, exception approvals, field alerts, messages and reads, customer contacts, notification logs, portal users, order templates, recurring orders, portal banners.
- New columns: customer visits (fake-GPS flag, approval id), deliveries (signature, signed-at), shelf products (near-expiry quantity, expiry date), merchandising visits (competitor facings), customers (delivery window, delivery days, notification opt-in), settlements (voucher total).
- The CollectionMethod enum gains `VOUCHER`.
- A fresh install of all 28 migrations shows 0 drift against `schema.prisma`.

## Change (2026-12-24, essential gaps): `20261224180000_essential_gaps`
- Additive only: `promotions.rule_config` (JSONB, nullable) and a new table `visit_skips` (unique per salesman, customer and UAE date; unique client_request_id; foreign keys to users and customers).
- Fresh install of all 29 migrations: `check-schema-drift.js` reports 0 drift items.
- Mobile local database: schema version 2 with one `addColumns` step (`promotions.rule_config`, optional).

## Change (2026-12-24, UAE data rules and AI): `20261224190000_privacy_ai_controls`
- New tables: privacy_acceptances, consent_records, data_requests, breach_incidents, ai_call_logs.
- New columns: ai_settings (model, data_location, transfer_basis, no_training_confirmed, enabled_features, confirmed_by_id, confirmed_at; provider default NONE), deliveries (signature_lat, signature_lng, signature_device, signature_doc_hash).
- Additive only; existing rows unchanged (a stored provider `MOCK` is treated as NONE). Fresh install of 30 migrations: 0 drift.
- `server/database.js`: the default Arabic company name and address (used only when settings_company is first created) were question marks from a lost encoding; replaced with Arabic text. Existing installations keep their stored value; fix it in Settings → Company if it shows question marks.

## Change (2026-12-24, demo data): `20261224200000_demo_data`
- Additive: two new tables, `demo_data_batches` and `demo_data_records` (list of rows a demo load created). No existing table changes.
- Production: nothing to do. Loading demo data is refused when `NODE_ENV=production` (unless `ALLOW_DEMO_DATA=true`) and when `EINVOICE_ASP_MODE=http`.
- Removal deletes rows in one transaction, children before parents, following the foreign keys from the listed rows. Run it only on the server where the demo data was loaded, and take a backup first if the database also holds real data.

## Changes (2026-12-25)
- `20261225090000_delivery_driver`: deliveries get `driver_id`, `assigned_at`. Additive.
- `20261225100000_fast_search`: extension `pg_trgm` and search indexes on products, customers, orders and invoices. No data change. `CREATE EXTENSION` needs a role allowed to do so (managed services such as RDS, Azure and Cloud SQL allow pg_trgm). Index creation locks writes on each table while it runs: seconds on a small database, so run it outside working hours on a large one.
- `20261225110000_knowledge_base`: new table `kb_articles`.
- `20261225120000_user_phone_supplier_details`: `users.phone`, `suppliers.contact_person`, `suppliers.trn`. Additive.
- 35 migrations on an empty database: 0 drift.
