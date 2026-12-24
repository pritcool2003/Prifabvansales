-- Essential gaps found by the competitor comparison (2026-12-24). Additive only.
-- 1. Volume / slab discounts and bundle prices: rule parameters for the SLAB and BUNDLE promotion types.
ALTER TABLE "promotions" ADD COLUMN "rule_config" JSONB;

-- 2. Outlets the salesman skipped on purpose, with a reason (unvisited-outlet control).
CREATE TABLE "visit_skips" (
    "id" TEXT NOT NULL,
    "client_request_id" TEXT,
    "salesman_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "visit_date" TEXT NOT NULL,
    "reason_code" TEXT NOT NULL,
    "note" TEXT,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "visit_skips_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "visit_skips_client_request_id_key" ON "visit_skips"("client_request_id");
CREATE UNIQUE INDEX "visit_skips_salesman_id_customer_id_visit_date_key" ON "visit_skips"("salesman_id", "customer_id", "visit_date");
CREATE INDEX "visit_skips_visit_date_idx" ON "visit_skips"("visit_date");
ALTER TABLE "visit_skips" ADD CONSTRAINT "visit_skips_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "visit_skips" ADD CONSTRAINT "visit_skips_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
