-- M4.2.1: referential integrity for stock_reconciliation_items.reconciliation_id.
-- Additive and idempotent. NOT VALID: existing rows are not scanned (pre-existing orphans do not block the migration);
-- the constraint is enforced for every new or changed row. Validate separately after the orphan clean-up approved in
-- docs/product-audit/M4_2_MIGRATION_DRIFT_ASSESSMENT.md. If the drift script 02 has already added it, this does nothing.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stock_reconciliation_items_reconciliation_id_fkey'
      AND conrelid = 'public.stock_reconciliation_items'::regclass
  ) THEN
    ALTER TABLE "public"."stock_reconciliation_items"
      ADD CONSTRAINT "stock_reconciliation_items_reconciliation_id_fkey"
      FOREIGN KEY ("reconciliation_id") REFERENCES "public"."stock_reconciliations"("id")
      ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
END $$;
