# M4.2.2 Approval package: migration `20261107140000_reconciliation_items_fk`

Date: 2026-11-19. **The migration has NOT been applied to `vansales` or any other real database.** It was rehearsed only on a disposable restored copy (section 6).

## 0. Scope
- Exactly one file, `prisma/migrations/20261107140000_reconciliation_items_fk/migration.sql`, adding **one** foreign key `stock_reconciliation_items.reconciliation_id -> stock_reconciliations.id`.
- Not the drift plan, not the 85 missing foreign keys, not any other migration.
- **`vansales` has 7 pending migrations** (list in the inspection report). `npx prisma migrate deploy` would apply all 7, including this one. So the proposed procedure applies only this SQL file with `psql` and then records it with `prisma migrate resolve --applied`. Caveat: recording this migration as applied while earlier ones are pending is accepted by Prisma, but a later `migrate deploy` still applies the 6 others. That is intended; it is just not tidy.
- The migration depends only on the two columns `reconciliation_id` and `id`, both of which exist in `vansales` (verified). It needs none of the other pending migrations.

## 1. Orphan results (actual database)
`vansales`: 0 reconciliations, 0 items, **0 orphans**, no FK on the items table, no triggers. Details: `M4_2_2_DATABASE_ORPHAN_INSPECTION.md`. No existing row can conflict with, or be affected by, the constraint.

## 2. Fresh verified backup (done)
- Tool: hardened `scripts/backup-postgres.js`, direct connection on 5433 as the read-only role (not PgBouncer).
- Dump: `D:\vsNG1\backups\m422-vansales-20261119\vansales-2026-11-19T12-59-47-034Z.dump` (205,195 bytes), manifest next to it.
- SHA-256 `b693aca66c0ce0f52664bff7dd71d02358daf3cd37b945f262b99499d1be3d23`; recomputed independently with `Get-FileHash`: **matches the manifest**; the restore script re-verified it.
- Restore: into a **separate** database `vansales_restore_check` on a **separate server** (the PostgreSQL 18 scratch cluster, port 55432), never over `vansales`, with the restore script's safety checks (target name must say restore; target must differ from source).
- Comparison result (script output): `VERIFY OK` - **77/77 tables, 48 total rows, 0 mismatching tables; migrations 11/11 identical by name; foreign keys 24/24; indexes 267/267; sequences restored 4.** (A first restore attempt failed because the dump's GRANT statements named roles missing on the scratch cluster; I created disposable no-login roles `vansales_audit_ro` and `vansales` there and re-ran from a clean target. The failed attempt left nothing behind: the target was dropped first.)
- Limits: the data is tiny (48 rows), so this proves the procedure and schema fidelity, not performance at production size. The dump is **not encrypted** and sits in `D:\vsNG1\backups` under inherited permissions; it contains the 7 users' rows. Keep it as development data or move it to restricted storage.

## 3. SQL review
```
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_reconciliation_items_reconciliation_id_fkey'
                 AND conrelid = 'public.stock_reconciliation_items'::regclass) THEN
    ALTER TABLE "public"."stock_reconciliation_items"
      ADD CONSTRAINT "stock_reconciliation_items_reconciliation_id_fkey"
      FOREIGN KEY ("reconciliation_id") REFERENCES "public"."stock_reconciliations"("id")
      ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
END $$;
```
One DDL statement; no data change; no table rewrite; idempotent; `NOT VALID` means existing rows are not checked (irrelevant here, there are none) while every new or changed row is checked. Matches `schema.prisma` (`onDelete: Cascade`), so a later drift reconciliation will not duplicate it.

## 4. `ON DELETE CASCADE` behaviour
- Deleting a reconciliation deletes its items in the same statement. Updating a reconciliation id rewrites the items' reference (the app never does this).
- It does not cascade upward: deleting items never touches the parent.
- The app deletes only pending reconciliations (approved ones are refused with 409) and already deletes the items itself first, so cascade is a safety net.
- Risk: a manual `DELETE FROM stock_reconciliations` would also silently delete that reconciliation's item detail, approved or not; protection of approved history stays an application rule. A stricter design (RESTRICT plus a status trigger) is a separate decision, not proposed here.

## 5. Rollback
```
ALTER TABLE "public"."stock_reconciliation_items" DROP CONSTRAINT IF EXISTS "stock_reconciliation_items_reconciliation_id_fkey";
DELETE FROM _prisma_migrations WHERE migration_name = '20261107140000_reconciliation_items_fk';  -- only if it was recorded
```
Purely additive and reversible; no row changes. Rehearsed on the restored copy: constraint count 1 -> 0. Fallback: restore the section 2 dump into a new database.

## 6. Rehearsal on the disposable restored copy (not on `vansales`)
Run with `psql -1 -v ON_ERROR_STOP=1`, `SET lock_timeout='5s'`:
- Before: no foreign key on the items table. After: `stock_reconciliation_items_reconciliation_id_fkey`, delete type `c` (cascade), update type `c`, `convalidated = f`.
- Second run: no error, still exactly 1 constraint (idempotent).
- `VALIDATE CONSTRAINT`: succeeded (there are no orphans in this data).
- Rollback: constraint count back to 0.
- **Not shown in this rehearsal:** that a new orphan insert is rejected. My probe row failed on an unrelated NOT NULL column, so it proves nothing. That behaviour was shown earlier on a scratch database (M4.2.1/early M4.2.2) but not on this copy.
- Rehearsal ran on PostgreSQL 18 (the restore target), while `vansales` is PostgreSQL 15. The statement is standard; I have not run it on a 15 server.

## 7. Locks and impact
Measured earlier on a scratch database: `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY ... NOT VALID` takes **`SHARE ROW EXCLUSIVE` on both tables**: blocks writes and other DDL, **not reads**, for milliseconds (no scan). The real risk is waiting for the lock behind a long transaction, which is why `lock_timeout='5s'` is used. `vansales` has 0 reconciliations and was idle (0 active sessions), so effective impact is nil. `VALIDATE CONSTRAINT` (not part of this approval) takes `SHARE UPDATE EXCLUSIVE`, scans the table and would fail only if orphans exist.

## 8. Is the migration safe given the actual results?
**Yes, for `vansales`.** There is nothing to orphan, nothing to cascade, a verified restorable backup, a rehearsed apply and rollback, and a one-statement change. **It is ready for your separate approval.** Be aware of what approval would and would not achieve:
- It would not tell you anything about the historic orphan problem, since this database has no reconciliation data. If another database (a pilot or production-like one) ran end-of-day reconciliations, the orphan inspection must be repeated there before the same migration is considered for it.
- Seven other migrations remain pending in `vansales` and are not covered.

## 9. Execution plan (only after approval)
1. Confirm nothing is running against `vansales` (inspection showed 0 sessions).
2. Take a fresh backup again right before (the section 2 dump is fine if nothing changed since; recheck row counts).
3. `psql -1 -v ON_ERROR_STOP=1 -c "SET lock_timeout='5s'" -f <migration.sql>` against `localhost:5433` as an owner-capable role (not the read-only role, which cannot do DDL).
4. `npx prisma migrate resolve --applied 20261107140000_reconciliation_items_fk`.
5. Verify the constraint (cascade, `convalidated=false`), then app smoke test (create and discard a pending reconciliation).
6. Roll back per section 5 if anything fails.

## 10. Decision needed
Approve (or not) applying only this migration to `vansales`.
