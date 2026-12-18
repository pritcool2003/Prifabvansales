-- M3: warehouse allocation + order fulfilment, opening balances, credit-note allocation, settlement/stock linkage.
-- Additive only. collection_allocations.invoice_id becomes nullable (constraint relaxed, no data changed).

CREATE TABLE "public"."system_settings" (
  "key" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  "updated_by" TEXT,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

ALTER TABLE "public"."territories" ADD COLUMN "default_warehouse_id" TEXT;
ALTER TABLE "public"."territories" ADD CONSTRAINT "territories_default_warehouse_id_fkey" FOREIGN KEY ("default_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."warehouse_stocks" ADD COLUMN "reserved_qty" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "public"."warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_reserved_valid" CHECK ("reserved_qty" >= 0 AND "reserved_qty" <= "quantity") NOT VALID;

ALTER TABLE "public"."orders"
  ADD COLUMN "order_type" TEXT NOT NULL DEFAULT 'VAN_SALE',
  ADD COLUMN "warehouse_id" TEXT,
  ADD COLUMN "invoice_discount" DECIMAL(10,2) NOT NULL DEFAULT 0;

CREATE TABLE "public"."order_fulfillments" (
  "id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ALLOCATED',
  "strategy" TEXT,
  "override_reason" TEXT,
  "allocated_by_id" TEXT,
  "allocated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "picked_by_id" TEXT,
  "picked_at" TIMESTAMP(3),
  "delivered_by_id" TEXT,
  "delivered_at" TIMESTAMP(3),
  "cancelled_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "order_fulfillments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "order_fulfillments_order_id_key" ON "public"."order_fulfillments"("order_id");
CREATE INDEX "order_fulfillments_status_idx" ON "public"."order_fulfillments"("status");
ALTER TABLE "public"."order_fulfillments" ADD CONSTRAINT "order_fulfillments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "public"."order_fulfillment_lines" (
  "id" TEXT NOT NULL,
  "fulfillment_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "warehouse_id" TEXT NOT NULL,
  "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
  "batch_number" TEXT,
  "expiry_date" TIMESTAMP(3),
  "qty_allocated" INTEGER NOT NULL,
  "qty_picked" INTEGER NOT NULL DEFAULT 0,
  "qty_delivered" INTEGER NOT NULL DEFAULT 0,
  "qty_released" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "order_fulfillment_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "order_fulfillment_lines_qty_valid" CHECK ("qty_allocated" > 0 AND "qty_picked" >= 0 AND "qty_delivered" >= 0 AND "qty_released" >= 0)
);
CREATE INDEX "order_fulfillment_lines_fulfillment_id_idx" ON "public"."order_fulfillment_lines"("fulfillment_id");
CREATE INDEX "order_fulfillment_lines_warehouse_id_product_id_idx" ON "public"."order_fulfillment_lines"("warehouse_id", "product_id");
ALTER TABLE "public"."order_fulfillment_lines" ADD CONSTRAINT "order_fulfillment_lines_fulfillment_id_fkey" FOREIGN KEY ("fulfillment_id") REFERENCES "public"."order_fulfillments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."order_fulfillment_lines" ADD CONSTRAINT "order_fulfillment_lines_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."order_fulfillment_lines" ADD CONSTRAINT "order_fulfillment_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."collections" ADD COLUMN "received_by_id" TEXT;

ALTER TABLE "public"."collection_allocations" ALTER COLUMN "invoice_id" DROP NOT NULL;
ALTER TABLE "public"."collection_allocations" ADD COLUMN "debit_note_id" TEXT;
CREATE INDEX "collection_allocations_debit_note_id_idx" ON "public"."collection_allocations"("debit_note_id");
ALTER TABLE "public"."collection_allocations" ADD CONSTRAINT "collection_allocations_debit_note_id_fkey" FOREIGN KEY ("debit_note_id") REFERENCES "public"."debit_notes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."collection_allocations" ADD CONSTRAINT "collection_allocations_target_present" CHECK ("invoice_id" IS NOT NULL OR "debit_note_id" IS NOT NULL);

CREATE TABLE "public"."credit_note_allocations" (
  "id" TEXT NOT NULL,
  "credit_note_id" TEXT NOT NULL,
  "invoice_id" TEXT NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "applied_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reversed_at" TIMESTAMP(3),
  CONSTRAINT "credit_note_allocations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "credit_note_allocations_amount_positive" CHECK ("amount" > 0)
);
CREATE INDEX "credit_note_allocations_credit_note_id_idx" ON "public"."credit_note_allocations"("credit_note_id");
CREATE INDEX "credit_note_allocations_invoice_id_idx" ON "public"."credit_note_allocations"("invoice_id");
ALTER TABLE "public"."credit_note_allocations" ADD CONSTRAINT "credit_note_allocations_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "public"."credit_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."credit_note_allocations" ADD CONSTRAINT "credit_note_allocations_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."pdcs" ADD COLUMN "bounce_debit_note_id" TEXT;
ALTER TABLE "public"."pdcs" ADD CONSTRAINT "pdcs_bounce_debit_note_id_fkey" FOREIGN KEY ("bounce_debit_note_id") REFERENCES "public"."debit_notes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."stock_reconciliations" ADD COLUMN "warehouse_id" TEXT;
ALTER TABLE "public"."stock_reconciliation_items" ADD COLUMN "damaged_count" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "expired_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "public"."end_of_day_settlements" ADD COLUMN "stock_reconciliation_id" TEXT;
CREATE UNIQUE INDEX "end_of_day_settlements_stock_reconciliation_id_key" ON "public"."end_of_day_settlements"("stock_reconciliation_id");
ALTER TABLE "public"."end_of_day_settlements" ADD CONSTRAINT "end_of_day_settlements_stock_reconciliation_id_fkey" FOREIGN KEY ("stock_reconciliation_id") REFERENCES "public"."stock_reconciliations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."settlement_inventory_items"
  ADD COLUMN "damaged_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "expired_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "missing_qty" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "excess_qty" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "public"."opening_balances" (
  "id" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "warehouse_id" TEXT,
  "salesman_id" TEXT,
  "as_of_date" TIMESTAMP(3) NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'NEW_ONLY',
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "reference" TEXT,
  "notes" TEXT,
  "total_value" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "created_by_id" TEXT,
  "submitted_at" TIMESTAMP(3),
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "rejection_reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "opening_balances_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "opening_balances_number_key" ON "public"."opening_balances"("number");
CREATE INDEX "opening_balances_status_idx" ON "public"."opening_balances"("status");
ALTER TABLE "public"."opening_balances" ADD CONSTRAINT "opening_balances_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "public"."opening_balance_lines" (
  "id" TEXT NOT NULL,
  "opening_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "stock_status" TEXT NOT NULL DEFAULT 'SALEABLE',
  "batch_number" TEXT,
  "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
  "expiry_date" TIMESTAMP(3),
  "unit_cost" DECIMAL(10,2),
  CONSTRAINT "opening_balance_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "opening_balance_lines_quantity_nonneg" CHECK ("quantity" >= 0)
);
CREATE INDEX "opening_balance_lines_opening_id_idx" ON "public"."opening_balance_lines"("opening_id");
CREATE INDEX "opening_balance_lines_product_id_idx" ON "public"."opening_balance_lines"("product_id");
ALTER TABLE "public"."opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_opening_id_fkey" FOREIGN KEY ("opening_id") REFERENCES "public"."opening_balances"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
