-- Phase 5: end-of-day settlement foundation.
-- Captures salesman cash count, collection references, van inventory close, expenses, and approval lock.

CREATE TABLE IF NOT EXISTS "public"."end_of_day_settlements" (
  "id" TEXT NOT NULL,
  "settlement_no" TEXT NOT NULL,
  "salesman_id" TEXT NOT NULL,
  "van_id" TEXT,
  "sales_session_id" TEXT,
  "business_date" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "expected_cash" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "actual_counted_cash" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "cash_shortage_excess" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total_cash_collections" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total_card_collections" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total_cheque_collections" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total_pdc_collections" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total_digital_collections" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total_expenses" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "notes" TEXT,
  "submitted_at" TIMESTAMP(3),
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "locked_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "end_of_day_settlements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "end_of_day_settlements_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "end_of_day_settlements_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "end_of_day_settlements_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "public"."vans"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "end_of_day_settlements_sales_session_id_fkey" FOREIGN KEY ("sales_session_id") REFERENCES "public"."sales_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."settlement_cash_denominations" (
  "id" TEXT NOT NULL,
  "settlement_id" TEXT NOT NULL,
  "denomination" DECIMAL(10,2) NOT NULL,
  "count" INTEGER NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  CONSTRAINT "settlement_cash_denominations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "settlement_cash_denominations_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "public"."end_of_day_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."settlement_collection_references" (
  "id" TEXT NOT NULL,
  "settlement_id" TEXT NOT NULL,
  "collection_id" TEXT,
  "method" TEXT NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "reference_no" TEXT,
  "collected_at" TIMESTAMP(3),
  "notes" TEXT,
  CONSTRAINT "settlement_collection_references_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "settlement_collection_references_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "public"."end_of_day_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "settlement_collection_references_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."settlement_inventory_items" (
  "id" TEXT NOT NULL,
  "settlement_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "batch_number" TEXT,
  "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
  "expiry_date" TIMESTAMP(3),
  "opening_van_stock" INTEGER NOT NULL DEFAULT 0,
  "loaded" INTEGER NOT NULL DEFAULT 0,
  "sold" INTEGER NOT NULL DEFAULT 0,
  "returned" INTEGER NOT NULL DEFAULT 0,
  "damaged_expired" INTEGER NOT NULL DEFAULT 0,
  "expected_closing" INTEGER NOT NULL DEFAULT 0,
  "closing_count" INTEGER NOT NULL,
  "variance" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "settlement_inventory_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "settlement_inventory_items_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "public"."end_of_day_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "settlement_inventory_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."settlement_expense_lines" (
  "id" TEXT NOT NULL,
  "settlement_id" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "receipt_url" TEXT,
  "notes" TEXT,
  CONSTRAINT "settlement_expense_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "settlement_expense_lines_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "public"."end_of_day_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "end_of_day_settlements_settlement_no_key"
  ON "public"."end_of_day_settlements"("settlement_no");
CREATE UNIQUE INDEX IF NOT EXISTS "end_of_day_settlements_salesman_id_business_date_key"
  ON "public"."end_of_day_settlements"("salesman_id", "business_date");
CREATE INDEX IF NOT EXISTS "end_of_day_settlements_salesman_id_status_idx"
  ON "public"."end_of_day_settlements"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "end_of_day_settlements_business_date_idx"
  ON "public"."end_of_day_settlements"("business_date");
CREATE INDEX IF NOT EXISTS "end_of_day_settlements_approved_by_id_idx"
  ON "public"."end_of_day_settlements"("approved_by_id");
CREATE UNIQUE INDEX IF NOT EXISTS "settlement_cash_denominations_settlement_id_denomination_key"
  ON "public"."settlement_cash_denominations"("settlement_id", "denomination");
CREATE INDEX IF NOT EXISTS "settlement_collection_references_settlement_id_method_idx"
  ON "public"."settlement_collection_references"("settlement_id", "method");
CREATE INDEX IF NOT EXISTS "settlement_collection_references_collection_id_idx"
  ON "public"."settlement_collection_references"("collection_id");
CREATE UNIQUE INDEX IF NOT EXISTS "settlement_inventory_items_settlement_id_product_id_batch_key_key"
  ON "public"."settlement_inventory_items"("settlement_id", "product_id", "batch_key");
CREATE INDEX IF NOT EXISTS "settlement_inventory_items_product_id_batch_key_idx"
  ON "public"."settlement_inventory_items"("product_id", "batch_key");
CREATE INDEX IF NOT EXISTS "settlement_expense_lines_settlement_id_category_idx"
  ON "public"."settlement_expense_lines"("settlement_id", "category");

INSERT INTO "public"."document_series" ("type", "branch", "prefix", "next_no", "padding", "active")
SELECT 'SET', 'MAIN', 'SET-25-', 1, 5, true
WHERE NOT EXISTS (
  SELECT 1 FROM "public"."document_series"
  WHERE "type" = 'SET' AND "branch" = 'MAIN' AND "active" = true
);
