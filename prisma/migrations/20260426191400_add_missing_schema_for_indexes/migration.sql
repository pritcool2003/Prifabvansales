-- Non-destructive schema alters for existing tables from init migration
ALTER TABLE "public"."credit_note_lines" DROP CONSTRAINT IF EXISTS "credit_note_lines_credit_note_id_fkey";
ALTER TABLE "public"."debit_note_lines" DROP CONSTRAINT IF EXISTS "debit_note_lines_debit_note_id_fkey";

ALTER TABLE "public"."credit_notes" ALTER COLUMN "id" DROP DEFAULT;
ALTER TABLE "public"."credit_notes" ALTER COLUMN "id" TYPE TEXT USING id::text;
ALTER TABLE "public"."credit_notes" ALTER COLUMN "customer_id" TYPE TEXT USING customer_id::text;
ALTER TABLE "public"."credit_notes" ALTER COLUMN "original_invoice_id" TYPE TEXT USING original_invoice_id::text;
ALTER TABLE "public"."credit_notes" ALTER COLUMN "date" TYPE TIMESTAMP(3) USING (CASE WHEN "date" IS NULL OR "date" = '' THEN CURRENT_TIMESTAMP ELSE "date"::timestamp END);

ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "credit_note_id" TYPE TEXT USING credit_note_id::text;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "product_id" TYPE TEXT USING product_id::text;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "qty" TYPE INTEGER USING COALESCE(qty, 0)::integer;
UPDATE "public"."credit_note_lines" SET "unit_price" = 0 WHERE "unit_price" IS NULL;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "unit_price" SET DEFAULT 0;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "unit_price" SET NOT NULL;
UPDATE "public"."credit_note_lines" SET "vat_amount" = 0 WHERE "vat_amount" IS NULL;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "vat_amount" SET DEFAULT 0;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "vat_amount" SET NOT NULL;
UPDATE "public"."credit_note_lines" SET "line_total_ex_vat" = 0 WHERE "line_total_ex_vat" IS NULL;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "line_total_ex_vat" SET DEFAULT 0;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "line_total_ex_vat" SET NOT NULL;
UPDATE "public"."credit_note_lines" SET "line_total_inc_vat" = 0 WHERE "line_total_inc_vat" IS NULL;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "line_total_inc_vat" SET DEFAULT 0;
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "line_total_inc_vat" SET NOT NULL;

ALTER TABLE "public"."credit_note_lines" ADD CONSTRAINT "credit_note_lines_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "public"."credit_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."debit_notes" ALTER COLUMN "id" DROP DEFAULT;
ALTER TABLE "public"."debit_notes" ALTER COLUMN "id" TYPE TEXT USING id::text;
ALTER TABLE "public"."debit_notes" ALTER COLUMN "customer_id" TYPE TEXT USING customer_id::text;
ALTER TABLE "public"."debit_notes" ALTER COLUMN "original_invoice_id" TYPE TEXT USING original_invoice_id::text;
ALTER TABLE "public"."debit_notes" ALTER COLUMN "date" TYPE TIMESTAMP(3) USING (CASE WHEN "date" IS NULL OR "date" = '' THEN CURRENT_TIMESTAMP ELSE "date"::timestamp END);

ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "debit_note_id" TYPE TEXT USING debit_note_id::text;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "product_id" TYPE TEXT USING product_id::text;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "qty" TYPE INTEGER USING COALESCE(qty, 0)::integer;
UPDATE "public"."debit_note_lines" SET "unit_price" = 0 WHERE "unit_price" IS NULL;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "unit_price" SET DEFAULT 0;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "unit_price" SET NOT NULL;
UPDATE "public"."debit_note_lines" SET "vat_amount" = 0 WHERE "vat_amount" IS NULL;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "vat_amount" SET DEFAULT 0;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "vat_amount" SET NOT NULL;
UPDATE "public"."debit_note_lines" SET "line_total_ex_vat" = 0 WHERE "line_total_ex_vat" IS NULL;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "line_total_ex_vat" SET DEFAULT 0;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "line_total_ex_vat" SET NOT NULL;
UPDATE "public"."debit_note_lines" SET "line_total_inc_vat" = 0 WHERE "line_total_inc_vat" IS NULL;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "line_total_inc_vat" SET DEFAULT 0;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "line_total_inc_vat" SET NOT NULL;

ALTER TABLE "public"."debit_note_lines" ADD CONSTRAINT "debit_note_lines_debit_note_id_fkey" FOREIGN KEY ("debit_note_id") REFERENCES "public"."debit_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."audit_log" ALTER COLUMN "entity_id" TYPE TEXT USING entity_id::text;

ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "push_token" TEXT;
ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "territory_id" TEXT;
ALTER TABLE "public"."categories" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "item_code" TEXT;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "image_url" TEXT;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "brand_id" TEXT;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "item_group" TEXT;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "item_lob" TEXT;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "erp_code" TEXT;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "weight" DECIMAL(10,3);
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "volume" DECIMAL(10,3);
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "shelf_life" INTEGER;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "is_promotional" BOOLEAN  DEFAULT false;
UPDATE "public"."products" SET "is_promotional" = false WHERE "is_promotional" IS NULL;
ALTER TABLE "public"."products" ALTER COLUMN "is_promotional" SET NOT NULL;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "is_tax_applicable" BOOLEAN  DEFAULT true;
UPDATE "public"."products" SET "is_tax_applicable" = true WHERE "is_tax_applicable" IS NULL;
ALTER TABLE "public"."products" ALTER COLUMN "is_tax_applicable" SET NOT NULL;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "has_excise" BOOLEAN  DEFAULT false;
UPDATE "public"."products" SET "has_excise" = false WHERE "has_excise" IS NULL;
ALTER TABLE "public"."products" ALTER COLUMN "has_excise" SET NOT NULL;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "is_new_launch" BOOLEAN  DEFAULT false;
UPDATE "public"."products" SET "is_new_launch" = false WHERE "is_new_launch" IS NULL;
ALTER TABLE "public"."products" ALTER COLUMN "is_new_launch" SET NOT NULL;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "vat_percentage" DECIMAL(5,2)  DEFAULT 5;
UPDATE "public"."products" SET "vat_percentage" = 5 WHERE "vat_percentage" IS NULL;
ALTER TABLE "public"."products" ALTER COLUMN "vat_percentage" SET NOT NULL;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "salesman_supervisor_category" TEXT;
ALTER TABLE "public"."products" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "customer_code" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "first_name" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "last_name" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "profile_image_url" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "office_address" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "home_address" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "state" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "country" TEXT  DEFAULT 'UAE';
UPDATE "public"."customers" SET "country" = 'UAE' WHERE "country" IS NULL;
ALTER TABLE "public"."customers" ALTER COLUMN "country" SET NOT NULL;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "region" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "latitude" DECIMAL(10,8);
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "longitude" DECIMAL(10,8);
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "geofence_radius" INTEGER  DEFAULT 100;
UPDATE "public"."customers" SET "geofence_radius" = 100 WHERE "geofence_radius" IS NULL;
ALTER TABLE "public"."customers" ALTER COLUMN "geofence_radius" SET NOT NULL;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "erp_code" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "customer_group" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "customer_category" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "customer_type" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "grand_channel" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "parent_channel" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "sales_organization" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "trn_name" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "with_vat" BOOLEAN  DEFAULT true;
UPDATE "public"."customers" SET "with_vat" = true WHERE "with_vat" IS NULL;
ALTER TABLE "public"."customers" ALTER COLUMN "with_vat" SET NOT NULL;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "rebate" DECIMAL(10,2)  DEFAULT 0;
UPDATE "public"."customers" SET "rebate" = 0 WHERE "rebate" IS NULL;
ALTER TABLE "public"."customers" ALTER COLUMN "rebate" SET NOT NULL;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "credit_days" INTEGER  DEFAULT 30;
UPDATE "public"."customers" SET "credit_days" = 30 WHERE "credit_days" IS NULL;
ALTER TABLE "public"."customers" ALTER COLUMN "credit_days" SET NOT NULL;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "ship_to_party" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "sold_to_party" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "payer" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "bill_to_party" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "is_blocked" BOOLEAN  DEFAULT false;
UPDATE "public"."customers" SET "is_blocked" = false WHERE "is_blocked" IS NULL;
ALTER TABLE "public"."customers" ALTER COLUMN "is_blocked" SET NOT NULL;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "expiry_date" TIMESTAMP(3);
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "territory_id" TEXT;
ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "public"."invoices" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "public"."invoices" ADD COLUMN IF NOT EXISTS "uuid" TEXT;
ALTER TABLE "public"."invoices" ADD COLUMN IF NOT EXISTS "hash" TEXT;
ALTER TABLE "public"."invoices" ADD COLUMN IF NOT EXISTS "qr_code" TEXT;
ALTER TABLE "public"."invoices" ADD COLUMN IF NOT EXISTS "submission_status" TEXT  DEFAULT 'PENDING';
UPDATE "public"."invoices" SET "submission_status" = 'PENDING' WHERE "submission_status" IS NULL;
ALTER TABLE "public"."invoices" ALTER COLUMN "submission_status" SET NOT NULL;
ALTER TABLE "public"."invoices" ADD COLUMN IF NOT EXISTS "submission_id" TEXT;
ALTER TABLE "public"."invoices" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "public"."deliveries" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "public"."collections" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "public"."collections" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "public"."routes" ADD COLUMN IF NOT EXISTS "territory_id" TEXT;
ALTER TABLE "public"."routes" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "public"."settings_company" ADD COLUMN IF NOT EXISTS "timezone" TEXT  DEFAULT 'Asia/Dubai';
UPDATE "public"."settings_company" SET "timezone" = 'Asia/Dubai' WHERE "timezone" IS NULL;
ALTER TABLE "public"."settings_company" ALTER COLUMN "timezone" SET NOT NULL;
ALTER TABLE "public"."settings_company" ADD COLUMN IF NOT EXISTS "currency" TEXT  DEFAULT 'AED';
UPDATE "public"."settings_company" SET "currency" = 'AED' WHERE "currency" IS NULL;
ALTER TABLE "public"."settings_company" ALTER COLUMN "currency" SET NOT NULL;
ALTER TABLE "public"."credit_notes" ADD COLUMN IF NOT EXISTS "sales_return_id" TEXT;
ALTER TABLE "public"."credit_notes" ADD COLUMN IF NOT EXISTS "reason" TEXT;
ALTER TABLE "public"."credit_notes" ADD COLUMN IF NOT EXISTS "approved_by_id" TEXT;
ALTER TABLE "public"."credit_notes" ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3);
ALTER TABLE "public"."credit_notes" ADD COLUMN IF NOT EXISTS "created_at" TIMESTAMP(3)  DEFAULT CURRENT_TIMESTAMP;
UPDATE "public"."credit_notes" SET "created_at" = CURRENT_TIMESTAMP WHERE "created_at" IS NULL;
ALTER TABLE "public"."credit_notes" ALTER COLUMN "created_at" SET NOT NULL;
ALTER TABLE "public"."credit_notes" ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3);
UPDATE "public"."credit_notes" SET "updated_at" = CURRENT_TIMESTAMP WHERE "updated_at" IS NULL;
ALTER TABLE "public"."credit_notes" ALTER COLUMN "updated_at" SET NOT NULL;
ALTER TABLE "public"."debit_notes" ADD COLUMN IF NOT EXISTS "reason" TEXT;
ALTER TABLE "public"."debit_notes" ADD COLUMN IF NOT EXISTS "approved_by_id" TEXT;
ALTER TABLE "public"."debit_notes" ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3);
ALTER TABLE "public"."debit_notes" ADD COLUMN IF NOT EXISTS "created_at" TIMESTAMP(3)  DEFAULT CURRENT_TIMESTAMP;
UPDATE "public"."debit_notes" SET "created_at" = CURRENT_TIMESTAMP WHERE "created_at" IS NULL;
ALTER TABLE "public"."debit_notes" ALTER COLUMN "created_at" SET NOT NULL;
ALTER TABLE "public"."debit_notes" ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3);
UPDATE "public"."debit_notes" SET "updated_at" = CURRENT_TIMESTAMP WHERE "updated_at" IS NULL;
ALTER TABLE "public"."debit_notes" ALTER COLUMN "updated_at" SET NOT NULL;

CREATE TABLE IF NOT EXISTS "public"."sales_returns" (
    "id" TEXT NOT NULL,
    "return_number" TEXT NOT NULL,
    "client_request_id" TEXT,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "customer_id" TEXT NOT NULL,
    "order_id" TEXT,
    "invoice_id" TEXT,
    "salesman_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "total_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "total_vat" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "reason" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_returns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."return_items" (
    "id" TEXT NOT NULL,
    "sales_return_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" DECIMAL(10,2) NOT NULL,
    "total_price" DECIMAL(10,2) NOT NULL,
    "reason" TEXT,
    "condition" TEXT,

    CONSTRAINT "return_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."compliance_items" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "authority" TEXT NOT NULL,
    "reference_number" TEXT,
    "amount" DECIMAL(10,2),
    "due_date" DATE NOT NULL,
    "completed_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "compliance_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."compliance_documents" (
    "id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "storage_path" TEXT NOT NULL,
    "uploaded_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."vat_returns" (
    "id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "sales_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "vat_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "adjustment_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "net_vat_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "filing_reference" TEXT,
    "filed_date" TIMESTAMP(3),
    "filed_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vat_returns_pkey" PRIMARY KEY ("id")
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

    CONSTRAINT "customer_pricing_pkey" PRIMARY KEY ("id")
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

CREATE TABLE IF NOT EXISTS "public"."van_stocks" (
    "id" TEXT NOT NULL,
    "salesman_id" TEXT NOT NULL,
    "van_id" TEXT,
    "product_id" TEXT NOT NULL,
    "batch_number" TEXT,
    "batch_key" TEXT NOT NULL DEFAULT 'NO_BATCH',
    "expiry_date" TIMESTAMP(3),
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "van_stocks_pkey" PRIMARY KEY ("id")
);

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

    CONSTRAINT "stock_ledger_pkey" PRIMARY KEY ("id")
);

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

    CONSTRAINT "stock_reconciliations_pkey" PRIMARY KEY ("id")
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

    CONSTRAINT "stock_reconciliation_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."attendance" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "check_in_time" TIMESTAMP(3) NOT NULL,
    "check_out_time" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PRESENT',
    "check_in_lat" DECIMAL(10,8),
    "check_in_lng" DECIMAL(10,8),
    "check_out_lat" DECIMAL(10,8),
    "check_out_lng" DECIMAL(10,8),
    "total_hours" DECIMAL(5,2),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."location_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "latitude" DECIMAL(10,8) NOT NULL,
    "longitude" DECIMAL(10,8) NOT NULL,
    "speed" DECIMAL(5,2),
    "heading" DECIMAL(5,2),
    "accuracy" DECIMAL(5,2),
    "battery_level" INTEGER,
    "activity_type" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_offline" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "location_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."customer_visits" (
    "id" TEXT NOT NULL,
    "client_request_id" TEXT,
    "user_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "check_in_time" TIMESTAMP(3) NOT NULL,
    "check_out_time" TIMESTAMP(3),
    "check_in_lat" DECIMAL(10,8),
    "check_in_lng" DECIMAL(10,8),
    "check_out_lat" DECIMAL(10,8),
    "check_out_lng" DECIMAL(10,8),
    "is_geofence_verified" BOOLEAN NOT NULL DEFAULT false,
    "distance_from_store" DECIMAL(10,2),
    "notes" TEXT,
    "duration" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_visits_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."warehouse_stocks" (
    "id" TEXT NOT NULL,
    "warehouse_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warehouse_stocks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."batches" (
    "id" TEXT NOT NULL,
    "batch_number" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "warehouse_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "expiry_date" TIMESTAMP(3),
    "mfg_date" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "batches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."stock_transfers" (
    "id" TEXT NOT NULL,
    "source_warehouse_id" TEXT,
    "target_warehouse_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."stock_transfer_items" (
    "id" TEXT NOT NULL,
    "stock_transfer_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "batch_id" TEXT,

    CONSTRAINT "stock_transfer_items_pkey" PRIMARY KEY ("id")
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

    CONSTRAINT "van_transfers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."van_transfer_items" (
    "id" TEXT NOT NULL,
    "van_transfer_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "van_transfer_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."suppliers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."purchase_orders" (
    "id" TEXT NOT NULL,
    "po_number" TEXT NOT NULL,
    "supplier_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "total_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "expected_date" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."purchase_order_items" (
    "id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_cost" DECIMAL(10,2) NOT NULL,
    "total_cost" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "purchase_order_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."load_requests" (
    "id" TEXT NOT NULL,
    "request_no" TEXT NOT NULL,
    "salesman_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "van_id" TEXT,

    CONSTRAINT "load_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."vans" (
    "id" TEXT NOT NULL,
    "plate_number" TEXT NOT NULL,
    "model" TEXT,
    "capacity_kg" DECIMAL(10,2) NOT NULL DEFAULT 1000,
    "capacity_vol" DECIMAL(10,2),
    "salesman_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."load_request_items" (
    "id" TEXT NOT NULL,
    "load_request_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "approved_qty" INTEGER,
    "batch_number" TEXT,
    "expiry_date" TIMESTAMP(3),

    CONSTRAINT "load_request_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."einvoice_logs" (
    "id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "uuid" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "prev_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "xml_content" TEXT,
    "response" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "einvoice_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."merchandising_visits" (
    "id" TEXT NOT NULL,
    "salesman_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "visit_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "merchandising_visits_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."shelf_products" (
    "id" TEXT NOT NULL,
    "visit_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "stock_count" INTEGER NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "facing_count" INTEGER,

    CONSTRAINT "shelf_products_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."planograms" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category_id" TEXT,
    "customer_id" TEXT,
    "image_url" TEXT,
    "guidelines" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "planograms_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."planogram_checks" (
    "id" TEXT NOT NULL,
    "visit_id" TEXT NOT NULL,
    "planogram_id" TEXT NOT NULL,
    "is_compliant" BOOLEAN NOT NULL,
    "photo_url" TEXT,
    "notes" TEXT,

    CONSTRAINT "planogram_checks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."brands" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."schemes" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL DEFAULT 'DISCOUNT',
    "value" DECIMAL(10,2) NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schemes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."warehouses" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "location" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."territories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "territories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."beat_plans" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "salesman_id" TEXT NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "beat_plans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."beat_plan_items" (
    "id" TEXT NOT NULL,
    "beat_plan_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "day_of_week" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "beat_plan_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."pdcs" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "cheque_no" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "due_date" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "image_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pdcs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."expenses" (
    "id" TEXT NOT NULL,
    "expense_number" TEXT NOT NULL,
    "client_request_id" TEXT,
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

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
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

    CONSTRAINT "sales_sessions_pkey" PRIMARY KEY ("id")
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

    CONSTRAINT "sales_targets_pkey" PRIMARY KEY ("id")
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
);

CREATE TABLE IF NOT EXISTS "public"."promotions" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL,
    "value" DECIMAL(10,2) NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "min_order_value" DECIMAL(10,2),
    "scope" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."shifts" (
    "id" TEXT NOT NULL,
    "client_request_id" TEXT,
    "salesman_id" TEXT NOT NULL,
    "van_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "start_time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "end_time" TIMESTAMP(3),
    "start_odometer" INTEGER NOT NULL DEFAULT 0,
    "end_odometer" INTEGER,
    "cash_collected" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."idempotency_records" (
    "id" TEXT NOT NULL,
    "client_request_id" TEXT NOT NULL,
    "user_id" TEXT,
    "entity_type" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "resource_id" TEXT,
    "status_code" INTEGER,
    "response_body" JSONB,
    "error_code" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."offline_number_ranges" (
    "id" TEXT NOT NULL,
    "salesman_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "business_date" TIMESTAMP(3) NOT NULL,
    "document_type" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "start_no" INTEGER NOT NULL,
    "end_no" INTEGER NOT NULL,
    "next_no" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offline_number_ranges_pkey" PRIMARY KEY ("id")
);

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

    CONSTRAINT "end_of_day_settlements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."backoffice_approvals" (
    "id" TEXT NOT NULL,
    "approval_no" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requested_by_id" TEXT NOT NULL,
    "decided_by_id" TEXT,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),
    "reason" TEXT,
    "decision_notes" TEXT,
    "payload" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "backoffice_approvals_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."integration_outbox_events" (
    "id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "source_system" TEXT NOT NULL DEFAULT 'VANSALES',
    "destination_system" TEXT NOT NULL DEFAULT 'ERP_EXPORT',
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_attempt_at" TIMESTAMP(3),
    "processed_at" TIMESTAMP(3),
    "dead_lettered_at" TIMESTAMP(3),
    "error_code" TEXT,
    "error_message" TEXT,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."erp_mappings" (
    "id" TEXT NOT NULL,
    "mapping_type" TEXT NOT NULL,
    "internal_id" TEXT,
    "internal_code" TEXT,
    "external_code" TEXT NOT NULL,
    "external_name" TEXT,
    "destination_system" TEXT NOT NULL DEFAULT 'ERP_EXPORT',
    "metadata" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "erp_mappings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."settlement_cash_denominations" (
    "id" TEXT NOT NULL,
    "settlement_id" TEXT NOT NULL,
    "denomination" DECIMAL(10,2) NOT NULL,
    "count" INTEGER NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "settlement_cash_denominations_pkey" PRIMARY KEY ("id")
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

    CONSTRAINT "settlement_collection_references_pkey" PRIMARY KEY ("id")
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

    CONSTRAINT "settlement_inventory_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."settlement_expense_lines" (
    "id" TEXT NOT NULL,
    "settlement_id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "receipt_url" TEXT,
    "notes" TEXT,

    CONSTRAINT "settlement_expense_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "users_email_key" ON "public"."users"("email");
CREATE INDEX IF NOT EXISTS "users_role_idx" ON "public"."users"("role");
CREATE INDEX IF NOT EXISTS "users_territory_id_idx" ON "public"."users"("territory_id");
CREATE UNIQUE INDEX IF NOT EXISTS "refresh_tokens_token_key" ON "public"."refresh_tokens"("token");
CREATE UNIQUE INDEX IF NOT EXISTS "products_item_code_key" ON "public"."products"("item_code");
CREATE INDEX IF NOT EXISTS "products_category_id_status_idx" ON "public"."products"("category_id", "status");
CREATE INDEX IF NOT EXISTS "products_brand_id_idx" ON "public"."products"("brand_id");
CREATE INDEX IF NOT EXISTS "products_status_idx" ON "public"."products"("status");
CREATE INDEX IF NOT EXISTS "products_item_code_idx" ON "public"."products"("item_code");
CREATE INDEX IF NOT EXISTS "products_barcode_idx" ON "public"."products"("barcode");
CREATE UNIQUE INDEX IF NOT EXISTS "customers_customer_code_key" ON "public"."customers"("customer_code");
CREATE INDEX IF NOT EXISTS "customers_status_idx" ON "public"."customers"("status");
CREATE INDEX IF NOT EXISTS "customers_email_idx" ON "public"."customers"("email");
CREATE INDEX IF NOT EXISTS "customers_customer_code_idx" ON "public"."customers"("customer_code");
CREATE INDEX IF NOT EXISTS "customers_erp_code_idx" ON "public"."customers"("erp_code");
CREATE INDEX IF NOT EXISTS "customers_territory_id_deleted_at_created_at_idx" ON "public"."customers"("territory_id", "deleted_at", "created_at");
CREATE INDEX IF NOT EXISTS "customers_status_is_blocked_idx" ON "public"."customers"("status", "is_blocked");
CREATE UNIQUE INDEX IF NOT EXISTS "orders_order_number_key" ON "public"."orders"("order_number");
CREATE UNIQUE INDEX IF NOT EXISTS "orders_client_request_id_key" ON "public"."orders"("client_request_id");
CREATE INDEX IF NOT EXISTS "orders_salesman_id_status_idx" ON "public"."orders"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "orders_customer_id_status_idx" ON "public"."orders"("customer_id", "status");
CREATE INDEX IF NOT EXISTS "orders_client_request_id_idx" ON "public"."orders"("client_request_id");
CREATE INDEX IF NOT EXISTS "orders_status_idx" ON "public"."orders"("status");
CREATE INDEX IF NOT EXISTS "orders_status_created_at_idx" ON "public"."orders"("status", "created_at");
CREATE INDEX IF NOT EXISTS "orders_salesman_id_order_date_idx" ON "public"."orders"("salesman_id", "order_date");
CREATE INDEX IF NOT EXISTS "order_items_order_id_idx" ON "public"."order_items"("order_id");
CREATE INDEX IF NOT EXISTS "order_items_product_id_idx" ON "public"."order_items"("product_id");
CREATE UNIQUE INDEX IF NOT EXISTS "sales_returns_return_number_key" ON "public"."sales_returns"("return_number");
CREATE UNIQUE INDEX IF NOT EXISTS "sales_returns_client_request_id_key" ON "public"."sales_returns"("client_request_id");
CREATE INDEX IF NOT EXISTS "sales_returns_customer_id_status_idx" ON "public"."sales_returns"("customer_id", "status");
CREATE INDEX IF NOT EXISTS "sales_returns_client_request_id_idx" ON "public"."sales_returns"("client_request_id");
CREATE INDEX IF NOT EXISTS "sales_returns_salesman_id_status_idx" ON "public"."sales_returns"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "sales_returns_order_id_idx" ON "public"."sales_returns"("order_id");
CREATE INDEX IF NOT EXISTS "sales_returns_invoice_id_idx" ON "public"."sales_returns"("invoice_id");
CREATE INDEX IF NOT EXISTS "return_items_sales_return_id_idx" ON "public"."return_items"("sales_return_id");
CREATE INDEX IF NOT EXISTS "return_items_product_id_idx" ON "public"."return_items"("product_id");
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_invoice_no_key" ON "public"."invoices"("invoice_no");
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_client_request_id_key" ON "public"."invoices"("client_request_id");
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_uuid_key" ON "public"."invoices"("uuid");
CREATE INDEX IF NOT EXISTS "invoices_status_created_at_idx" ON "public"."invoices"("status", "created_at");
CREATE INDEX IF NOT EXISTS "invoices_client_request_id_idx" ON "public"."invoices"("client_request_id");
CREATE INDEX IF NOT EXISTS "invoices_order_id_idx" ON "public"."invoices"("order_id");
CREATE INDEX IF NOT EXISTS "invoice_items_invoice_id_idx" ON "public"."invoice_items"("invoice_id");
CREATE INDEX IF NOT EXISTS "invoice_items_product_id_idx" ON "public"."invoice_items"("product_id");
CREATE INDEX IF NOT EXISTS "deliveries_invoice_id_idx" ON "public"."deliveries"("invoice_id");
CREATE INDEX IF NOT EXISTS "deliveries_status_idx" ON "public"."deliveries"("status");
CREATE INDEX IF NOT EXISTS "deliveries_status_created_at_idx" ON "public"."deliveries"("status", "created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "collections_client_request_id_key" ON "public"."collections"("client_request_id");
CREATE INDEX IF NOT EXISTS "collections_customer_id_idx" ON "public"."collections"("customer_id");
CREATE INDEX IF NOT EXISTS "collections_invoice_id_idx" ON "public"."collections"("invoice_id");
CREATE INDEX IF NOT EXISTS "collections_client_request_id_idx" ON "public"."collections"("client_request_id");
CREATE UNIQUE INDEX IF NOT EXISTS "collections_receipt_no_key" ON "public"."collections"("receipt_no");
CREATE INDEX IF NOT EXISTS "routes_territory_id_idx" ON "public"."routes"("territory_id");
CREATE INDEX IF NOT EXISTS "route_customers_route_id_sequence_idx" ON "public"."route_customers"("route_id", "sequence");
CREATE INDEX IF NOT EXISTS "route_customers_customer_id_idx" ON "public"."route_customers"("customer_id");
CREATE UNIQUE INDEX IF NOT EXISTS "route_customers_route_id_customer_id_key" ON "public"."route_customers"("route_id", "customer_id");
CREATE UNIQUE INDEX IF NOT EXISTS "document_series_type_branch_active_key" ON "public"."document_series"("type", "branch", "active");
CREATE INDEX IF NOT EXISTS "audit_log_user_id_idx" ON "public"."audit_log"("user_id");
CREATE INDEX IF NOT EXISTS "audit_log_entity_entity_id_idx" ON "public"."audit_log"("entity", "entity_id");
CREATE INDEX IF NOT EXISTS "audit_log_ts_idx" ON "public"."audit_log"("ts");
CREATE INDEX IF NOT EXISTS "compliance_items_type_due_date_idx" ON "public"."compliance_items"("type", "due_date");
CREATE INDEX IF NOT EXISTS "compliance_items_deleted_at_idx" ON "public"."compliance_items"("deleted_at");
CREATE INDEX IF NOT EXISTS "compliance_documents_item_id_idx" ON "public"."compliance_documents"("item_id");
CREATE INDEX IF NOT EXISTS "compliance_documents_uploaded_by_id_idx" ON "public"."compliance_documents"("uploaded_by_id");
CREATE UNIQUE INDEX IF NOT EXISTS "vat_returns_period_key_key" ON "public"."vat_returns"("period_key");
CREATE INDEX IF NOT EXISTS "vat_returns_period_start_period_end_idx" ON "public"."vat_returns"("period_start", "period_end");
CREATE INDEX IF NOT EXISTS "vat_returns_status_idx" ON "public"."vat_returns"("status");
CREATE UNIQUE INDEX IF NOT EXISTS "credit_notes_number_key" ON "public"."credit_notes"("number");
CREATE UNIQUE INDEX IF NOT EXISTS "credit_notes_sales_return_id_key" ON "public"."credit_notes"("sales_return_id");
CREATE INDEX IF NOT EXISTS "credit_notes_customer_id_status_idx" ON "public"."credit_notes"("customer_id", "status");
CREATE INDEX IF NOT EXISTS "credit_notes_original_invoice_id_idx" ON "public"."credit_notes"("original_invoice_id");
CREATE INDEX IF NOT EXISTS "credit_note_lines_credit_note_id_idx" ON "public"."credit_note_lines"("credit_note_id");
CREATE INDEX IF NOT EXISTS "credit_note_lines_product_id_idx" ON "public"."credit_note_lines"("product_id");
CREATE UNIQUE INDEX IF NOT EXISTS "debit_notes_number_key" ON "public"."debit_notes"("number");
CREATE INDEX IF NOT EXISTS "debit_notes_customer_id_status_idx" ON "public"."debit_notes"("customer_id", "status");
CREATE INDEX IF NOT EXISTS "debit_notes_original_invoice_id_idx" ON "public"."debit_notes"("original_invoice_id");
CREATE INDEX IF NOT EXISTS "debit_note_lines_debit_note_id_idx" ON "public"."debit_note_lines"("debit_note_id");
CREATE INDEX IF NOT EXISTS "debit_note_lines_product_id_idx" ON "public"."debit_note_lines"("product_id");
CREATE INDEX IF NOT EXISTS "customer_pricing_customer_id_is_active_idx" ON "public"."customer_pricing"("customer_id", "is_active");
CREATE INDEX IF NOT EXISTS "customer_pricing_product_id_is_active_idx" ON "public"."customer_pricing"("product_id", "is_active");
CREATE INDEX IF NOT EXISTS "discounts_is_active_idx" ON "public"."discounts"("is_active");
CREATE INDEX IF NOT EXISTS "van_stocks_van_id_idx" ON "public"."van_stocks"("van_id");
CREATE INDEX IF NOT EXISTS "van_stocks_product_id_batch_key_idx" ON "public"."van_stocks"("product_id", "batch_key");
CREATE UNIQUE INDEX IF NOT EXISTS "van_stocks_salesman_id_product_id_batch_key_key" ON "public"."van_stocks"("salesman_id", "product_id", "batch_key");
CREATE INDEX IF NOT EXISTS "stock_ledger_movement_type_created_at_idx" ON "public"."stock_ledger"("movement_type", "created_at");
CREATE INDEX IF NOT EXISTS "stock_ledger_product_id_batch_key_idx" ON "public"."stock_ledger"("product_id", "batch_key");
CREATE INDEX IF NOT EXISTS "stock_ledger_salesman_id_van_id_idx" ON "public"."stock_ledger"("salesman_id", "van_id");
CREATE INDEX IF NOT EXISTS "stock_ledger_reference_type_reference_id_idx" ON "public"."stock_ledger"("reference_type", "reference_id");
CREATE INDEX IF NOT EXISTS "stock_ledger_reversal_of_id_idx" ON "public"."stock_ledger"("reversal_of_id");
CREATE UNIQUE INDEX IF NOT EXISTS "stock_reconciliations_reconciliation_no_key" ON "public"."stock_reconciliations"("reconciliation_no");
CREATE INDEX IF NOT EXISTS "stock_reconciliations_salesman_id_status_idx" ON "public"."stock_reconciliations"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "stock_reconciliations_van_id_idx" ON "public"."stock_reconciliations"("van_id");
CREATE UNIQUE INDEX IF NOT EXISTS "stock_reconciliations_salesman_id_business_date_key" ON "public"."stock_reconciliations"("salesman_id", "business_date");
CREATE INDEX IF NOT EXISTS "stock_reconciliation_items_product_id_batch_key_idx" ON "public"."stock_reconciliation_items"("product_id", "batch_key");
CREATE UNIQUE INDEX IF NOT EXISTS "stock_reconciliation_items_reconciliation_id_product_id_bat_key" ON "public"."stock_reconciliation_items"("reconciliation_id", "product_id", "batch_key");
CREATE INDEX IF NOT EXISTS "attendance_user_id_date_idx" ON "public"."attendance"("user_id", "date");
CREATE INDEX IF NOT EXISTS "location_logs_user_id_timestamp_idx" ON "public"."location_logs"("user_id", "timestamp");
CREATE UNIQUE INDEX IF NOT EXISTS "customer_visits_client_request_id_key" ON "public"."customer_visits"("client_request_id");
CREATE INDEX IF NOT EXISTS "customer_visits_user_id_check_in_time_idx" ON "public"."customer_visits"("user_id", "check_in_time");
CREATE INDEX IF NOT EXISTS "customer_visits_client_request_id_idx" ON "public"."customer_visits"("client_request_id");
CREATE INDEX IF NOT EXISTS "customer_visits_customer_id_idx" ON "public"."customer_visits"("customer_id");
CREATE UNIQUE INDEX IF NOT EXISTS "warehouse_stocks_warehouse_id_product_id_key" ON "public"."warehouse_stocks"("warehouse_id", "product_id");
CREATE INDEX IF NOT EXISTS "batches_product_id_idx" ON "public"."batches"("product_id");
CREATE INDEX IF NOT EXISTS "batches_warehouse_id_idx" ON "public"."batches"("warehouse_id");
CREATE INDEX IF NOT EXISTS "batches_expiry_date_idx" ON "public"."batches"("expiry_date");
CREATE INDEX IF NOT EXISTS "stock_transfers_source_warehouse_id_status_idx" ON "public"."stock_transfers"("source_warehouse_id", "status");
CREATE INDEX IF NOT EXISTS "stock_transfers_target_warehouse_id_status_idx" ON "public"."stock_transfers"("target_warehouse_id", "status");
CREATE INDEX IF NOT EXISTS "stock_transfers_status_created_at_idx" ON "public"."stock_transfers"("status", "created_at");
CREATE INDEX IF NOT EXISTS "stock_transfer_items_stock_transfer_id_idx" ON "public"."stock_transfer_items"("stock_transfer_id");
CREATE INDEX IF NOT EXISTS "stock_transfer_items_product_id_idx" ON "public"."stock_transfer_items"("product_id");
CREATE UNIQUE INDEX IF NOT EXISTS "van_transfers_transfer_number_key" ON "public"."van_transfers"("transfer_number");
CREATE INDEX IF NOT EXISTS "van_transfers_from_salesman_id_status_idx" ON "public"."van_transfers"("from_salesman_id", "status");
CREATE INDEX IF NOT EXISTS "van_transfers_to_salesman_id_status_idx" ON "public"."van_transfers"("to_salesman_id", "status");
CREATE INDEX IF NOT EXISTS "van_transfers_status_created_at_idx" ON "public"."van_transfers"("status", "created_at");
CREATE INDEX IF NOT EXISTS "van_transfer_items_van_transfer_id_idx" ON "public"."van_transfer_items"("van_transfer_id");
CREATE INDEX IF NOT EXISTS "van_transfer_items_product_id_idx" ON "public"."van_transfer_items"("product_id");
CREATE UNIQUE INDEX IF NOT EXISTS "purchase_orders_po_number_key" ON "public"."purchase_orders"("po_number");
CREATE INDEX IF NOT EXISTS "purchase_orders_supplier_id_status_idx" ON "public"."purchase_orders"("supplier_id", "status");
CREATE INDEX IF NOT EXISTS "purchase_orders_status_created_at_idx" ON "public"."purchase_orders"("status", "created_at");
CREATE INDEX IF NOT EXISTS "purchase_order_items_purchase_order_id_idx" ON "public"."purchase_order_items"("purchase_order_id");
CREATE INDEX IF NOT EXISTS "purchase_order_items_product_id_idx" ON "public"."purchase_order_items"("product_id");
CREATE UNIQUE INDEX IF NOT EXISTS "load_requests_request_no_key" ON "public"."load_requests"("request_no");
CREATE INDEX IF NOT EXISTS "load_requests_salesman_id_status_idx" ON "public"."load_requests"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "load_requests_van_id_idx" ON "public"."load_requests"("van_id");
CREATE UNIQUE INDEX IF NOT EXISTS "vans_plate_number_key" ON "public"."vans"("plate_number");
CREATE UNIQUE INDEX IF NOT EXISTS "vans_salesman_id_key" ON "public"."vans"("salesman_id");
CREATE INDEX IF NOT EXISTS "load_request_items_load_request_id_idx" ON "public"."load_request_items"("load_request_id");
CREATE INDEX IF NOT EXISTS "load_request_items_product_id_idx" ON "public"."load_request_items"("product_id");
CREATE UNIQUE INDEX IF NOT EXISTS "einvoice_logs_uuid_key" ON "public"."einvoice_logs"("uuid");
CREATE INDEX IF NOT EXISTS "einvoice_logs_invoice_id_idx" ON "public"."einvoice_logs"("invoice_id");
CREATE INDEX IF NOT EXISTS "einvoice_logs_status_idx" ON "public"."einvoice_logs"("status");
CREATE INDEX IF NOT EXISTS "merchandising_visits_salesman_id_visit_date_idx" ON "public"."merchandising_visits"("salesman_id", "visit_date");
CREATE INDEX IF NOT EXISTS "merchandising_visits_customer_id_idx" ON "public"."merchandising_visits"("customer_id");
CREATE INDEX IF NOT EXISTS "shelf_products_visit_id_idx" ON "public"."shelf_products"("visit_id");
CREATE INDEX IF NOT EXISTS "shelf_products_product_id_idx" ON "public"."shelf_products"("product_id");
CREATE INDEX IF NOT EXISTS "planograms_category_id_active_idx" ON "public"."planograms"("category_id", "active");
CREATE INDEX IF NOT EXISTS "planograms_customer_id_active_idx" ON "public"."planograms"("customer_id", "active");
CREATE INDEX IF NOT EXISTS "planogram_checks_visit_id_idx" ON "public"."planogram_checks"("visit_id");
CREATE INDEX IF NOT EXISTS "planogram_checks_planogram_id_idx" ON "public"."planogram_checks"("planogram_id");
CREATE UNIQUE INDEX IF NOT EXISTS "brands_name_key" ON "public"."brands"("name");
CREATE UNIQUE INDEX IF NOT EXISTS "expenses_expense_number_key" ON "public"."expenses"("expense_number");
CREATE UNIQUE INDEX IF NOT EXISTS "expenses_client_request_id_key" ON "public"."expenses"("client_request_id");
CREATE INDEX IF NOT EXISTS "expenses_salesman_id_status_idx" ON "public"."expenses"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "expenses_client_request_id_idx" ON "public"."expenses"("client_request_id");
CREATE INDEX IF NOT EXISTS "expenses_status_created_at_idx" ON "public"."expenses"("status", "created_at");
CREATE INDEX IF NOT EXISTS "sales_sessions_salesman_id_status_idx" ON "public"."sales_sessions"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "sales_targets_target_period_year_target_period_month_idx" ON "public"."sales_targets"("target_period_year", "target_period_month");
CREATE UNIQUE INDEX IF NOT EXISTS "sales_targets_salesman_id_target_period_month_target_period_key" ON "public"."sales_targets"("salesman_id", "target_period_month", "target_period_year");
CREATE INDEX IF NOT EXISTS "competitor_tracking_brand_name_idx" ON "public"."competitor_tracking"("brand_name");
CREATE INDEX IF NOT EXISTS "competitor_tracking_is_promo_created_at_idx" ON "public"."competitor_tracking"("is_promo", "created_at");
CREATE INDEX IF NOT EXISTS "shelf_analyses_visit_id_idx" ON "public"."shelf_analyses"("visit_id");
CREATE UNIQUE INDEX IF NOT EXISTS "shifts_client_request_id_key" ON "public"."shifts"("client_request_id");
CREATE INDEX IF NOT EXISTS "shifts_salesman_id_status_idx" ON "public"."shifts"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "shifts_client_request_id_idx" ON "public"."shifts"("client_request_id");
CREATE INDEX IF NOT EXISTS "idempotency_records_entity_type_action_idx" ON "public"."idempotency_records"("entity_type", "action");
CREATE INDEX IF NOT EXISTS "idempotency_records_status_created_at_idx" ON "public"."idempotency_records"("status", "created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "idempotency_records_client_request_id_user_id_key" ON "public"."idempotency_records"("client_request_id", "user_id");
CREATE INDEX IF NOT EXISTS "offline_number_ranges_salesman_id_business_date_idx" ON "public"."offline_number_ranges"("salesman_id", "business_date");
CREATE UNIQUE INDEX IF NOT EXISTS "offline_number_ranges_salesman_id_device_id_business_date_d_key" ON "public"."offline_number_ranges"("salesman_id", "device_id", "business_date", "document_type");
CREATE UNIQUE INDEX IF NOT EXISTS "end_of_day_settlements_settlement_no_key" ON "public"."end_of_day_settlements"("settlement_no");
CREATE INDEX IF NOT EXISTS "end_of_day_settlements_salesman_id_status_idx" ON "public"."end_of_day_settlements"("salesman_id", "status");
CREATE INDEX IF NOT EXISTS "end_of_day_settlements_business_date_idx" ON "public"."end_of_day_settlements"("business_date");
CREATE INDEX IF NOT EXISTS "end_of_day_settlements_approved_by_id_idx" ON "public"."end_of_day_settlements"("approved_by_id");
CREATE UNIQUE INDEX IF NOT EXISTS "end_of_day_settlements_salesman_id_business_date_key" ON "public"."end_of_day_settlements"("salesman_id", "business_date");
CREATE UNIQUE INDEX IF NOT EXISTS "backoffice_approvals_approval_no_key" ON "public"."backoffice_approvals"("approval_no");
CREATE INDEX IF NOT EXISTS "backoffice_approvals_type_status_idx" ON "public"."backoffice_approvals"("type", "status");
CREATE INDEX IF NOT EXISTS "backoffice_approvals_target_type_target_id_idx" ON "public"."backoffice_approvals"("target_type", "target_id");
CREATE INDEX IF NOT EXISTS "backoffice_approvals_requested_by_id_status_idx" ON "public"."backoffice_approvals"("requested_by_id", "status");
CREATE INDEX IF NOT EXISTS "backoffice_approvals_decided_by_id_idx" ON "public"."backoffice_approvals"("decided_by_id");
CREATE UNIQUE INDEX IF NOT EXISTS "integration_outbox_events_idempotency_key_key" ON "public"."integration_outbox_events"("idempotency_key");
CREATE INDEX IF NOT EXISTS "integration_outbox_events_status_next_attempt_at_idx" ON "public"."integration_outbox_events"("status", "next_attempt_at");
CREATE INDEX IF NOT EXISTS "integration_outbox_events_event_type_aggregate_id_idx" ON "public"."integration_outbox_events"("event_type", "aggregate_id");
CREATE INDEX IF NOT EXISTS "integration_outbox_events_destination_system_status_idx" ON "public"."integration_outbox_events"("destination_system", "status");
CREATE INDEX IF NOT EXISTS "integration_outbox_events_dead_lettered_at_idx" ON "public"."integration_outbox_events"("dead_lettered_at");
CREATE INDEX IF NOT EXISTS "erp_mappings_mapping_type_active_idx" ON "public"."erp_mappings"("mapping_type", "active");
CREATE INDEX IF NOT EXISTS "erp_mappings_destination_system_active_idx" ON "public"."erp_mappings"("destination_system", "active");
CREATE UNIQUE INDEX IF NOT EXISTS "erp_mappings_mapping_type_destination_system_internal_id_key" ON "public"."erp_mappings"("mapping_type", "destination_system", "internal_id");
CREATE UNIQUE INDEX IF NOT EXISTS "erp_mappings_mapping_type_destination_system_internal_code_key" ON "public"."erp_mappings"("mapping_type", "destination_system", "internal_code");
CREATE UNIQUE INDEX IF NOT EXISTS "settlement_cash_denominations_settlement_id_denomination_key" ON "public"."settlement_cash_denominations"("settlement_id", "denomination");
CREATE INDEX IF NOT EXISTS "settlement_collection_references_settlement_id_method_idx" ON "public"."settlement_collection_references"("settlement_id", "method");
CREATE INDEX IF NOT EXISTS "settlement_collection_references_collection_id_idx" ON "public"."settlement_collection_references"("collection_id");
CREATE INDEX IF NOT EXISTS "settlement_inventory_items_product_id_batch_key_idx" ON "public"."settlement_inventory_items"("product_id", "batch_key");
CREATE UNIQUE INDEX IF NOT EXISTS "settlement_inventory_items_settlement_id_product_id_batch_k_key" ON "public"."settlement_inventory_items"("settlement_id", "product_id", "batch_key");
CREATE INDEX IF NOT EXISTS "settlement_expense_lines_settlement_id_category_idx" ON "public"."settlement_expense_lines"("settlement_id", "category");
