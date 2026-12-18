-- Phase 1 finance foundation.
-- Adds a partial-payment invoice state and protects receipt numbers from duplicates.

ALTER TYPE "public"."InvoiceStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_PAID';

CREATE UNIQUE INDEX IF NOT EXISTS "collections_receipt_no_key" ON "public"."collections"("receipt_no");
