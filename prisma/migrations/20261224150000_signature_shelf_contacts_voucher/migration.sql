-- Competitor coverage (2026-12-24): delivery e-signature, share-of-shelf / expiry audit fields, customer contacts and delivery
-- windows, VOUCHER collection method with its own settlement bucket. Additive and idempotent.
ALTER TYPE "public"."CollectionMethod" ADD VALUE IF NOT EXISTS 'VOUCHER';
ALTER TABLE "public"."end_of_day_settlements" ADD COLUMN IF NOT EXISTS "total_voucher_collections" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "public"."deliveries" ADD COLUMN IF NOT EXISTS "signature_svg" TEXT;
ALTER TABLE "public"."deliveries" ADD COLUMN IF NOT EXISTS "signed_at" TIMESTAMP(3);
ALTER TABLE "public"."shelf_products" ADD COLUMN IF NOT EXISTS "near_expiry_qty" INTEGER;
ALTER TABLE "public"."shelf_products" ADD COLUMN IF NOT EXISTS "expiry_date" TIMESTAMP(3);
ALTER TABLE "public"."merchandising_visits" ADD COLUMN IF NOT EXISTS "competitor_facings" INTEGER;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "delivery_window_from" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "delivery_window_to" TEXT;
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "delivery_days" TEXT;
CREATE TABLE IF NOT EXISTS "public"."customer_contacts" (
    "id" TEXT NOT NULL, "customer_id" TEXT NOT NULL, "name" TEXT NOT NULL, "role" TEXT, "phone" TEXT, "email" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false, "is_buyer" BOOLEAN NOT NULL DEFAULT false, "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "customer_contacts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "customer_contacts_customer_id_idx" ON "public"."customer_contacts"("customer_id");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_contacts_customer_id_fkey') THEN
    ALTER TABLE "public"."customer_contacts" ADD CONSTRAINT "customer_contacts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
