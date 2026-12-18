-- Phase 2: stock ledger, batch-aware van stock, and end-of-day reconciliation.
-- The ledger is append-first: stock-changing flows create a movement record and
-- update the current stock snapshot in the same application transaction.

ALTER TABLE "public"."van_stocks"
  ADD COLUMN IF NOT EXISTS "van_id" TEXT,
  ADD COLUMN IF NOT EXISTS "batch_number" TEXT,
  ADD COLUMN IF NOT EXISTS "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
  ADD COLUMN IF NOT EXISTS "expiry_date" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "public"."load_request_items"
  ADD COLUMN IF NOT EXISTS "batch_number" TEXT,
  ADD COLUMN IF NOT EXISTS "expiry_date" TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'van_stocks_van_id_fkey'
  ) THEN
    ALTER TABLE "public"."van_stocks"
      ADD CONSTRAINT "van_stocks_van_id_fkey"
      FOREIGN KEY ("van_id") REFERENCES "public"."vans"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DROP INDEX IF EXISTS "public"."van_stocks_salesman_id_product_id_key";
CREATE UNIQUE INDEX IF NOT EXISTS "van_stocks_salesman_id_product_id_batch_key_key"
  ON "public"."van_stocks"("salesman_id", "product_id", "batch_key");
CREATE INDEX IF NOT EXISTS "van_stocks_van_id_idx"
  ON "public"."van_stocks"("van_id");
CREATE INDEX IF NOT EXISTS "van_stocks_product_id_batch_key_idx"
  ON "public"."van_stocks"("product_id", "batch_key");

CREATE TABLE IF NOT EXISTS "public"."stock_ledger" (
  "id" TEXT NOT NULL,
  "movement_type" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "batch_number" TEXT,
  "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
  "expiry_date" TIMESTAMP(3),
  "quantity" INTEGER NOT NULL,
  "source_type" TEXT,
  "source_id" TEXT,
  "destination_type" TEXT,
  "destination_id" TEXT,
  "salesman_id" TEXT,
  "van_id" TEXT,
  "reference_type" TEXT,
  "reference_id" TEXT,
  "notes" TEXT,
  "metadata" JSONB,
  "reversal_of_id" TEXT,
  "reversed_at" TIMESTAMP(3),
  "created_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stock_ledger_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_ledger_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "stock_ledger_movement_type_created_at_idx"
  ON "public"."stock_ledger"("movement_type", "created_at");
CREATE INDEX IF NOT EXISTS "stock_ledger_product_id_batch_key_idx"
  ON "public"."stock_ledger"("product_id", "batch_key");
CREATE INDEX IF NOT EXISTS "stock_ledger_salesman_id_van_id_idx"
  ON "public"."stock_ledger"("salesman_id", "van_id");
CREATE INDEX IF NOT EXISTS "stock_ledger_reference_type_reference_id_idx"
  ON "public"."stock_ledger"("reference_type", "reference_id");
CREATE INDEX IF NOT EXISTS "stock_ledger_reversal_of_id_idx"
  ON "public"."stock_ledger"("reversal_of_id");

CREATE TABLE IF NOT EXISTS "public"."stock_reconciliations" (
  "id" TEXT NOT NULL,
  "reconciliation_no" TEXT NOT NULL,
  "salesman_id" TEXT NOT NULL,
  "van_id" TEXT,
  "business_date" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "variance_reason" TEXT,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "stock_reconciliations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_reconciliations_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_reconciliations_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "stock_reconciliations_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "public"."vans"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."stock_reconciliation_items" (
  "id" TEXT NOT NULL,
  "reconciliation_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "batch_number" TEXT,
  "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
  "expiry_date" TIMESTAMP(3),
  "opening_stock" INTEGER NOT NULL DEFAULT 0,
  "loaded_stock" INTEGER NOT NULL DEFAULT 0,
  "sold_stock" INTEGER NOT NULL DEFAULT 0,
  "returned_stock" INTEGER NOT NULL DEFAULT 0,
  "damaged_expired_stock" INTEGER NOT NULL DEFAULT 0,
  "expected_closing_stock" INTEGER NOT NULL DEFAULT 0,
  "physical_closing_stock" INTEGER NOT NULL,
  "variance" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "stock_reconciliation_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_reconciliation_items_reconciliation_id_fkey" FOREIGN KEY ("reconciliation_id") REFERENCES "public"."stock_reconciliations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "stock_reconciliation_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "stock_reconciliations_reconciliation_no_key"
  ON "public"."stock_reconciliations"("reconciliation_no");
CREATE UNIQUE INDEX IF NOT EXISTS "stock_reconciliations_salesman_id_business_date_key"
  ON "public"."stock_reconciliations"("salesman_id", "business_date");
CREATE INDEX IF NOT EXISTS "stock_reconciliations_salesman_id_status_idx"
  ON "public"."stock_reconciliations"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "stock_reconciliations_van_id_idx"
  ON "public"."stock_reconciliations"("van_id");
CREATE UNIQUE INDEX IF NOT EXISTS "stock_reconciliation_items_reconciliation_id_product_id_batch_key_key"
  ON "public"."stock_reconciliation_items"("reconciliation_id", "product_id", "batch_key");
CREATE INDEX IF NOT EXISTS "stock_reconciliation_items_product_id_batch_key_idx"
  ON "public"."stock_reconciliation_items"("product_id", "batch_key");
