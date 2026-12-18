-- Additive migration: payment allocation, on-account receipts, BANK_TRANSFER, PDC lifecycle.
-- No data is dropped or rewritten. collections.invoice_id becomes nullable (relaxing constraint only).

ALTER TYPE "public"."CollectionMethod" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER';

ALTER TABLE "public"."collections" ALTER COLUMN "invoice_id" DROP NOT NULL;
ALTER TABLE "public"."collections" ADD COLUMN "pdc_id" TEXT;

ALTER TABLE "public"."pdcs"
  ADD COLUMN "receipt_no" TEXT,
  ADD COLUMN "client_request_id" TEXT,
  ADD COLUMN "allocation_plan" JSONB,
  ADD COLUMN "received_by_id" TEXT,
  ADD COLUMN "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "deposited_at" TIMESTAMP(3),
  ADD COLUMN "deposit_ref" TEXT,
  ADD COLUMN "realized_at" TIMESTAMP(3),
  ADD COLUMN "bounced_at" TIMESTAMP(3),
  ADD COLUMN "bounce_reason" TEXT,
  ADD COLUMN "bounce_charges" DECIMAL(10,2),
  ADD COLUMN "cancelled_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "pdcs_receipt_no_key" ON "public"."pdcs"("receipt_no");
CREATE UNIQUE INDEX "pdcs_client_request_id_key" ON "public"."pdcs"("client_request_id");
CREATE INDEX "pdcs_status_due_date_idx" ON "public"."pdcs"("status", "due_date");
CREATE INDEX "pdcs_customer_id_idx" ON "public"."pdcs"("customer_id");
CREATE INDEX "collections_pdc_id_idx" ON "public"."collections"("pdc_id");

ALTER TABLE "public"."collections"
  ADD CONSTRAINT "collections_pdc_id_fkey" FOREIGN KEY ("pdc_id") REFERENCES "public"."pdcs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "public"."collection_allocations" (
  "id" TEXT NOT NULL,
  "collection_id" TEXT NOT NULL,
  "invoice_id" TEXT NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "applied_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reversed_at" TIMESTAMP(3),
  CONSTRAINT "collection_allocations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "collection_allocations_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "collection_allocations_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "collection_allocations_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "collection_allocations_collection_id_idx" ON "public"."collection_allocations"("collection_id");
CREATE INDEX "collection_allocations_invoice_id_idx" ON "public"."collection_allocations"("invoice_id");
