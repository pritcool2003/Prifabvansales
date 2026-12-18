-- Phase 0 stabilization: align mounted API routes with the active Prisma schema.
-- These are foundational models already referenced by backend routes.

CREATE TABLE IF NOT EXISTS "public"."debit_notes" (
  "id" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "customer_id" TEXT NOT NULL,
  "original_invoice_id" TEXT,
  "reason" TEXT,
  "place_of_supply_emirate" TEXT NOT NULL DEFAULT 'Dubai',
  "currency" TEXT NOT NULL DEFAULT 'AED',
  "total_ex_vat" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total_vat" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total_inc_vat" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'Draft',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "debit_notes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "debit_notes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."debit_note_lines" (
  "id" TEXT NOT NULL,
  "debit_note_id" TEXT NOT NULL,
  "product_id" TEXT,
  "description" TEXT,
  "qty" INTEGER NOT NULL DEFAULT 0,
  "unit_price" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "vat_class" TEXT,
  "vat_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "line_total_ex_vat" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "line_total_inc_vat" DECIMAL(10,2) NOT NULL DEFAULT 0,
  CONSTRAINT "debit_note_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "debit_note_lines_debit_note_id_fkey" FOREIGN KEY ("debit_note_id") REFERENCES "public"."debit_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "debit_note_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."customer_pricing" (
  "id" TEXT NOT NULL,
  "customer_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "special_price" DECIMAL(10,2) NOT NULL,
  "effective_date" TIMESTAMP(3) NOT NULL,
  "expiry_date" TIMESTAMP(3),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "customer_pricing_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_pricing_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "customer_pricing_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."discounts" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "value" DECIMAL(10,2) NOT NULL,
  "applicable_level" TEXT NOT NULL,
  "min_value" DECIMAL(10,2),
  "description" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "discounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."van_transfers" (
  "id" TEXT NOT NULL,
  "transfer_number" TEXT NOT NULL,
  "from_salesman_id" TEXT NOT NULL,
  "to_salesman_id" TEXT NOT NULL,
  "approved_by_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "reason" TEXT,
  "date_completed" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "van_transfers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "van_transfers_from_salesman_id_fkey" FOREIGN KEY ("from_salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "van_transfers_to_salesman_id_fkey" FOREIGN KEY ("to_salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "van_transfers_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."van_transfer_items" (
  "id" TEXT NOT NULL,
  "van_transfer_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  CONSTRAINT "van_transfer_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "van_transfer_items_van_transfer_id_fkey" FOREIGN KEY ("van_transfer_id") REFERENCES "public"."van_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "van_transfer_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."expenses" (
  "id" TEXT NOT NULL,
  "expense_number" TEXT NOT NULL,
  "salesman_id" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "date" TIMESTAMP(3) NOT NULL,
  "description" TEXT,
  "receipt_url" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "approved_by_id" TEXT,
  "approval_date" TIMESTAMP(3),
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "expenses_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "expenses_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "expenses_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."sales_sessions" (
  "id" TEXT NOT NULL,
  "salesman_id" TEXT NOT NULL,
  "start_time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "end_time" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'Open',
  "opening_cash" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "closing_cash" DECIMAL(10,2),
  "total_orders" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total_collections" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "discrepancy_notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sales_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_sessions_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."sales_targets" (
  "id" TEXT NOT NULL,
  "salesman_id" TEXT NOT NULL,
  "target_period_month" INTEGER NOT NULL,
  "target_period_year" INTEGER NOT NULL,
  "sales_target_amount" DECIMAL(10,2) NOT NULL,
  "collection_target_amount" DECIMAL(10,2) NOT NULL,
  "sales_commission_rate_percentage" DECIMAL(5,2),
  "collection_commission_rate_percentage" DECIMAL(5,2),
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sales_targets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_targets_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."competitor_tracking" (
  "id" TEXT NOT NULL,
  "brand_name" TEXT NOT NULL,
  "product_name" TEXT,
  "price" DECIMAL(10,2),
  "is_promo" BOOLEAN NOT NULL DEFAULT false,
  "promo_desc" TEXT,
  "stock_status" TEXT,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "competitor_tracking_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."ai_settings" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'MOCK',
  "api_key" TEXT,
  "model_url" TEXT,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."shelf_analyses" (
  "id" TEXT NOT NULL,
  "visit_id" TEXT,
  "image_url" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "results" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "shelf_analyses_pkey" PRIMARY KEY ("id")
--  CONSTRAINT "shelf_analyses_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "public"."merchandising_visits"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "debit_notes_number_key" ON "public"."debit_notes"("number");
CREATE UNIQUE INDEX IF NOT EXISTS "van_transfers_transfer_number_key" ON "public"."van_transfers"("transfer_number");
CREATE UNIQUE INDEX IF NOT EXISTS "expenses_expense_number_key" ON "public"."expenses"("expense_number");
CREATE UNIQUE INDEX IF NOT EXISTS "sales_targets_salesman_id_target_period_month_target_period_year_key" ON "public"."sales_targets"("salesman_id", "target_period_month", "target_period_year");

CREATE INDEX IF NOT EXISTS "debit_notes_customer_id_status_idx" ON "public"."debit_notes"("customer_id", "status");
CREATE INDEX IF NOT EXISTS "debit_notes_original_invoice_id_idx" ON "public"."debit_notes"("original_invoice_id");
CREATE INDEX IF NOT EXISTS "debit_note_lines_debit_note_id_idx" ON "public"."debit_note_lines"("debit_note_id");
CREATE INDEX IF NOT EXISTS "debit_note_lines_product_id_idx" ON "public"."debit_note_lines"("product_id");
CREATE INDEX IF NOT EXISTS "customer_pricing_customer_id_is_active_idx" ON "public"."customer_pricing"("customer_id", "is_active");
CREATE INDEX IF NOT EXISTS "customer_pricing_product_id_is_active_idx" ON "public"."customer_pricing"("product_id", "is_active");
CREATE INDEX IF NOT EXISTS "discounts_is_active_idx" ON "public"."discounts"("is_active");
CREATE INDEX IF NOT EXISTS "van_transfers_from_salesman_id_status_idx" ON "public"."van_transfers"("from_salesman_id", "status");
CREATE INDEX IF NOT EXISTS "van_transfers_to_salesman_id_status_idx" ON "public"."van_transfers"("to_salesman_id", "status");
CREATE INDEX IF NOT EXISTS "van_transfers_status_created_at_idx" ON "public"."van_transfers"("status", "created_at");
CREATE INDEX IF NOT EXISTS "van_transfer_items_van_transfer_id_idx" ON "public"."van_transfer_items"("van_transfer_id");
CREATE INDEX IF NOT EXISTS "van_transfer_items_product_id_idx" ON "public"."van_transfer_items"("product_id");
CREATE INDEX IF NOT EXISTS "expenses_salesman_id_status_idx" ON "public"."expenses"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "expenses_status_created_at_idx" ON "public"."expenses"("status", "created_at");
CREATE INDEX IF NOT EXISTS "sales_sessions_salesman_id_status_idx" ON "public"."sales_sessions"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "sales_targets_target_period_year_target_period_month_idx" ON "public"."sales_targets"("target_period_year", "target_period_month");
CREATE INDEX IF NOT EXISTS "competitor_tracking_brand_name_idx" ON "public"."competitor_tracking"("brand_name");
CREATE INDEX IF NOT EXISTS "competitor_tracking_is_promo_created_at_idx" ON "public"."competitor_tracking"("is_promo", "created_at");
CREATE INDEX IF NOT EXISTS "shelf_analyses_visit_id_idx" ON "public"."shelf_analyses"("visit_id");
