# Database Analysis
Strengths: Decimal money, soft-delete (deletedAt), clientRequestId uniques, ledger with reversal, batchKey unique on van stock, indexes on hot paths, document series.
Findings:
| ID | Finding | Severity |
|---|---|---|
| DB-1 | No Company/Branch/tenant column on any model (0 `companyId`). Multi-company/branch impossible without migration touching nearly every table. | P0/P1 |
| DB-2 | ~~`Collection.invoiceId` required; no allocation/on-account.~~ **RESOLVED in M1** (migration `20261106100000_receivables_pdc_lifecycle`: invoice_id nullable + `collection_allocations`). No GL/customer ledger table yet; balance is derived (`receivables.getCustomerBalance`). | Done (tested on scratch DB) |
| DB-3 | ~~No BANK_TRANSFER~~ **RESOLVED in M1.** The old code silently coerced BANK_TRANSFER to UPI, corrupting method reporting and cash settlement. UPI stays in the enum (India-specific, unused). | Done |
| DB-4 | ~~PDC clear endpoint was a stub~~ **RESOLVED in M1**: `pdcs` table extended; `pdcService` implements receive/deposit/realize/bounce/cancel with row locks, audit and outbox events. The two parallel PDC concepts (future-dated cheque Collection vs PDC table) are unified on the PDC table. | Done (tested) |
| DB-5 | Quantities are Int; no UoM / pack conversion (case/outer/piece) at ledger level. | P1 |
| DB-6 | Order/Invoice totals Decimal(10,2): cap ~99M, fine; no credit-limit/ledger table; customer balance derived. | P2 |
| DB-7 | Stray prisma/schema_*.prisma fragments + temp_indexes/migration.sql outside migrations: risk of drift. Verify with `prisma migrate diff`. | P2 |
| DB-8 | **Correction to the first audit:** `middleware/audit.js` (the buggy hook) is unused dead code. The real problem is coverage: audit rows were only written for user admin, compliance and reports; nothing for orders, invoices, collections, returns, stock, transfers, settlements. M1 adds `auditService` (awaited, transactional, correct `userId`) wired into collections/receipts/PDC only. Remaining modules unaudited. | P0 - partially done |
| DB-9 | Invoice numbering via DocumentSeries (branch string only); gap-free behaviour has tests (series-continuity) but unverified here. | P1 |
| DB-10 | **Migration drift (verified 2026-11-06):** `prisma migrate diff` between a DB built from the migrations and `schema.prisma` shows missing FKs (users.territory_id, products.brand_id, customers.territory_id, sales_returns.customer_id/order_id, pdcs.customer_id, settlement refs), different defaults on credit/debit notes, and `debit_notes.vat_breakdown_json` present in migrations but absent from the schema. Production DBs created via `db push` may differ. A reconciling migration is needed; its DROP COLUMN part is destructive and **needs approval**. Not applied. | P1 |
| DB-11 | Credit notes: `Approved` status touches neither invoice status nor any balance. M1 nets approved credit/debit notes in the customer balance only (read-only); per-invoice application not done. | P1 |
| DB-12 | Mobile customer detail read `invoice.invoiceNumber/invoiceDate` (nonexistent; real `invoiceNo/createdAt`). Fixed in M1. | Done |
| DB-13 | No single inventory source of truth (master number, warehouse rows without batch, van rows, ledger missing many movements). **M2:** ledger authoritative, balances materialised in-transaction, `/api/inventory/integrity` replay check. | Done (tested) |
| DB-14 | `batches` table is never written by any code (dead model); batch/expiry now carried on `warehouse_stocks`, `van_stocks`, `stock_ledger`. Candidate for removal (needs approval). | P3 |
| DB-15 | Legacy data: existing `warehouse_stocks` rows take `batch_key=NO_BATCH`, `stock_status=SALEABLE`; pre-M2 ledger rows have no locations, so integrity replay reports them as drift until opening balances are posted. Opening-balance tool pending. | P1 |
| DB-16 | `stock_ledger` has no FK to `products` in a DB built from migrations (part of DB-10 drift). | P1 |
| DB-17 | `stock_ledger.seq` SERIAL migration rewrites the table; schedule for a quiet window on large ledgers. | Note |
| DB-18 | M3 adds reservations (`warehouse_stocks.reserved_qty`), order fulfilment, credit-note allocation, opening balances, settings. All additive. See DEVELOPMENT_CHANGELOG M3. | Done |
| DB-10 (update) | Drift quantified: 85 missing foreign keys, 4 default changes, 1 column to drop, 2 indexes, 2 NOT NULL tightenings; ready-to-review SQL in `migration-drift/`; see MIGRATION_DRIFT_REPORT.md. Nothing applied. | Awaiting approval |
