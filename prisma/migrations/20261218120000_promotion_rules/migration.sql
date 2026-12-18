-- Takeover 2026-12-18: promotion rules the mobile PromotionEngine already uses (priority, thresholds, product/category/customer
-- scope, percentage/fixed reward, buy-X-get-Y free goods), so the server can apply the same promotions to orders.
-- Additive only: nullable columns or columns with defaults; no existing row is changed.
ALTER TABLE "public"."promotions"
  ADD COLUMN IF NOT EXISTS "priority" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "min_qty" INTEGER,
  ADD COLUMN IF NOT EXISTS "min_amount" DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS "product_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "category_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "customer_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "discount_percent" DECIMAL(5,2),
  ADD COLUMN IF NOT EXISTS "discount_amount" DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS "free_product_id" TEXT,
  ADD COLUMN IF NOT EXISTS "free_quantity" INTEGER;
CREATE INDEX IF NOT EXISTS "promotions_is_active_start_date_end_date_idx" ON "public"."promotions" ("is_active", "start_date", "end_date");

-- What the server applied to each order (audit and reprint).
ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "applied_promotions" JSONB;
-- Free goods lines are marked so they are never mistaken for priced lines.
ALTER TABLE "public"."order_items" ADD COLUMN IF NOT EXISTS "is_free_good" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "public"."order_items" ADD COLUMN IF NOT EXISTS "promotion_id" TEXT;
