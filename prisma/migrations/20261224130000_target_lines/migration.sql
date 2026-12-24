-- Competitor coverage (2026-12-24): customer-wise and item-wise target lines. Additive and idempotent.
CREATE TABLE IF NOT EXISTS "public"."sales_target_lines" (
    "id" TEXT NOT NULL, "target_id" TEXT NOT NULL, "kind" TEXT NOT NULL, "product_id" TEXT, "customer_id" TEXT,
    "target_quantity" DECIMAL(12,2), "target_amount" DECIMAL(14,2), "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sales_target_lines_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "sales_target_lines_target_id_idx" ON "public"."sales_target_lines"("target_id");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_target_lines_target_id_fkey') THEN
    ALTER TABLE "public"."sales_target_lines" ADD CONSTRAINT "sales_target_lines_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "public"."sales_targets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_target_lines_product_id_fkey') THEN
    ALTER TABLE "public"."sales_target_lines" ADD CONSTRAINT "sales_target_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_target_lines_customer_id_fkey') THEN
    ALTER TABLE "public"."sales_target_lines" ADD CONSTRAINT "sales_target_lines_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
