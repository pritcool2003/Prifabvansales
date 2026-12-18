-- M2 inventory integrity.
-- Additive, except that the unique index on warehouse_stocks is replaced by a wider one (no data touched).

-- 1. Ledger: idempotency + canonical locations
ALTER TABLE "public"."stock_ledger" ADD COLUMN "idempotency_key" TEXT, ADD COLUMN "from_location" TEXT, ADD COLUMN "to_location" TEXT;
CREATE UNIQUE INDEX "stock_ledger_idempotency_key_key" ON "public"."stock_ledger"("idempotency_key");
CREATE INDEX "stock_ledger_from_location_product_id_batch_key_idx" ON "public"."stock_ledger"("from_location", "product_id", "batch_key");
CREATE INDEX "stock_ledger_to_location_product_id_batch_key_idx" ON "public"."stock_ledger"("to_location", "product_id", "batch_key");

-- 2. Warehouse stock: batch + status dimensions
ALTER TABLE "public"."warehouse_stocks"
  ADD COLUMN "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
  ADD COLUMN "batch_number" TEXT,
  ADD COLUMN "expiry_date" TIMESTAMP(3),
  ADD COLUMN "stock_status" TEXT NOT NULL DEFAULT 'SALEABLE';
DROP INDEX IF EXISTS "public"."warehouse_stocks_warehouse_id_product_id_key";
CREATE UNIQUE INDEX "warehouse_stocks_warehouse_id_product_id_batch_key_stock_status_key" ON "public"."warehouse_stocks"("warehouse_id", "product_id", "batch_key", "stock_status");
CREATE INDEX "warehouse_stocks_product_id_stock_status_idx" ON "public"."warehouse_stocks"("product_id", "stock_status");
-- Non-negative guards for NEW writes (NOT VALID: existing rows are neither rewritten nor rejected)
ALTER TABLE "public"."warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_quantity_nonneg" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "public"."products" ADD CONSTRAINT "products_stock_quantity_nonneg" CHECK ("stock_quantity" >= 0) NOT VALID;

-- 3. Warehouse transfers: dispatch / receipt lifecycle
ALTER TABLE "public"."stock_transfers"
  ADD COLUMN "transfer_number" TEXT,
  ADD COLUMN "created_by_id" TEXT,
  ADD COLUMN "approved_by_id" TEXT,
  ADD COLUMN "approved_at" TIMESTAMP(3),
  ADD COLUMN "dispatched_by_id" TEXT,
  ADD COLUMN "dispatched_at" TIMESTAMP(3),
  ADD COLUMN "received_by_id" TEXT,
  ADD COLUMN "received_at" TIMESTAMP(3),
  ADD COLUMN "resolution" TEXT,
  ADD COLUMN "resolved_by_id" TEXT,
  ADD COLUMN "resolved_at" TIMESTAMP(3);
CREATE UNIQUE INDEX "stock_transfers_transfer_number_key" ON "public"."stock_transfers"("transfer_number");
ALTER TABLE "public"."stock_transfer_items"
  ADD COLUMN "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
  ADD COLUMN "batch_number" TEXT,
  ADD COLUMN "expiry_date" TIMESTAMP(3),
  ADD COLUMN "dispatched_qty" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "received_qty" INTEGER NOT NULL DEFAULT 0;

-- 4. Purchase order receiving
ALTER TABLE "public"."purchase_order_items" ADD COLUMN "received_qty" INTEGER NOT NULL DEFAULT 0;

-- 5. Load requests
ALTER TABLE "public"."load_requests"
  ADD COLUMN "warehouse_id" TEXT,
  ADD COLUMN "approved_by_id" TEXT,
  ADD COLUMN "approved_at" TIMESTAMP(3),
  ADD COLUMN "issued_by_id" TEXT,
  ADD COLUMN "issued_at" TIMESTAMP(3),
  ADD COLUMN "rejection_reason" TEXT;
ALTER TABLE "public"."load_request_items" ADD COLUMN "issued_qty" INTEGER NOT NULL DEFAULT 0;

-- 6. Returns inspection
ALTER TABLE "public"."return_items"
  ADD COLUMN "saleable_qty" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "damaged_qty" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "expired_qty" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "rejected_qty" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "public"."sales_returns"
  ADD COLUMN "approved_by_id" TEXT,
  ADD COLUMN "approved_at" TIMESTAMP(3),
  ADD COLUMN "inspection_status" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "inspected_by_id" TEXT,
  ADD COLUMN "inspected_at" TIMESTAMP(3),
  ADD COLUMN "inspection_warehouse_id" TEXT;

-- 7. Reconciliation
ALTER TABLE "public"."stock_reconciliations"
  ADD COLUMN "period_start" TIMESTAMP(3),
  ADD COLUMN "period_end" TIMESTAMP(3),
  ADD COLUMN "adjustment_posted_at" TIMESTAMP(3);
ALTER TABLE "public"."stock_reconciliation_items"
  ADD COLUMN "transfers_in" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "transfers_out" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "unloaded_stock" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "adjustments_net" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "system_closing_stock" INTEGER NOT NULL DEFAULT 0;

-- 8. GRN
CREATE TABLE "public"."grns" (
  "id" TEXT NOT NULL,
  "grn_number" TEXT NOT NULL,
  "client_request_id" TEXT,
  "purchase_order_id" TEXT,
  "supplier_id" TEXT,
  "warehouse_id" TEXT NOT NULL,
  "supplier_doc_no" TEXT,
  "status" TEXT NOT NULL DEFAULT 'POSTED',
  "notes" TEXT,
  "received_by_id" TEXT,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "grns_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "grns_grn_number_key" ON "public"."grns"("grn_number");
CREATE UNIQUE INDEX "grns_client_request_id_key" ON "public"."grns"("client_request_id");
CREATE INDEX "grns_purchase_order_id_idx" ON "public"."grns"("purchase_order_id");
CREATE INDEX "grns_warehouse_id_received_at_idx" ON "public"."grns"("warehouse_id", "received_at");
ALTER TABLE "public"."grns" ADD CONSTRAINT "grns_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."grns" ADD CONSTRAINT "grns_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."grns" ADD CONSTRAINT "grns_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "public"."grn_items" (
  "id" TEXT NOT NULL,
  "grn_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "batch_number" TEXT,
  "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
  "expiry_date" TIMESTAMP(3),
  "unit_cost" DECIMAL(10,2),
  CONSTRAINT "grn_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "grn_items_quantity_positive" CHECK ("quantity" > 0)
);
CREATE INDEX "grn_items_grn_id_idx" ON "public"."grn_items"("grn_id");
CREATE INDEX "grn_items_product_id_idx" ON "public"."grn_items"("product_id");
ALTER TABLE "public"."grn_items" ADD CONSTRAINT "grn_items_grn_id_fkey" FOREIGN KEY ("grn_id") REFERENCES "public"."grns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."grn_items" ADD CONSTRAINT "grn_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
