-- Phase 3: Offline-first foundation.
-- Adds durable idempotency records, optional client request IDs on mobile-created
-- transactional documents, and reserved offline number ranges for devices.

ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "sales_returns" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "customer_visits" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "shifts" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "orders_client_request_id_key" ON "orders"("client_request_id") WHERE "client_request_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "sales_returns_client_request_id_key" ON "sales_returns"("client_request_id") WHERE "client_request_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_client_request_id_key" ON "invoices"("client_request_id") WHERE "client_request_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "collections_client_request_id_key" ON "collections"("client_request_id") WHERE "client_request_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "customer_visits_client_request_id_key" ON "customer_visits"("client_request_id") WHERE "client_request_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "expenses_client_request_id_key" ON "expenses"("client_request_id") WHERE "client_request_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "shifts_client_request_id_key" ON "shifts"("client_request_id") WHERE "client_request_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "idempotency_records" (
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

CREATE UNIQUE INDEX IF NOT EXISTS "idempotency_records_client_request_id_user_id_key"
  ON "idempotency_records"("client_request_id", "user_id");
CREATE INDEX IF NOT EXISTS "idempotency_records_entity_type_action_idx"
  ON "idempotency_records"("entity_type", "action");
CREATE INDEX IF NOT EXISTS "idempotency_records_status_created_at_idx"
  ON "idempotency_records"("status", "created_at");

ALTER TABLE "idempotency_records"
  ADD CONSTRAINT "idempotency_records_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "offline_number_ranges" (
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

CREATE UNIQUE INDEX IF NOT EXISTS "offline_number_ranges_salesman_id_device_id_business_date_document_type_key"
  ON "offline_number_ranges"("salesman_id", "device_id", "business_date", "document_type");
CREATE INDEX IF NOT EXISTS "offline_number_ranges_salesman_id_business_date_idx"
  ON "offline_number_ranges"("salesman_id", "business_date");

ALTER TABLE "offline_number_ranges"
  ADD CONSTRAINT "offline_number_ranges_salesman_id_fkey"
  FOREIGN KEY ("salesman_id") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "document_series" ("type", "branch", "prefix", "next_no", "padding", "active")
VALUES
  ('SO', 'MAIN', 'SO-25-', 1, 5, true),
  ('EXP', 'MAIN', 'EXP-25-', 1, 5, true)
ON CONFLICT ("type", "branch", "active") DO NOTHING;
