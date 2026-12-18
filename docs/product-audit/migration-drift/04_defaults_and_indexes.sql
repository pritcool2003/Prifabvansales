-- Prepared 2026-11-06 from `prisma migrate diff` (migrations-built DB -> schema.prisma). NOT part of prisma/migrations. NOT applied anywhere.
-- Safe: defaults and non-unique/unique index creation (check unique violations first).
ALTER TABLE "public"."credit_notes" ALTER COLUMN "date" SET DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "place_of_supply_emirate" SET DEFAULT 'Dubai';
ALTER TABLE "public"."opening_balances" ALTER COLUMN "updated_at" DROP DEFAULT;
ALTER TABLE "public"."order_fulfillments" ALTER COLUMN "updated_at" DROP DEFAULT;
ALTER TABLE "public"."system_settings" ALTER COLUMN "updated_at" DROP DEFAULT;
ALTER INDEX "public"."warehouse_stocks_warehouse_id_product_id_batch_key_stock_status" RENAME TO "warehouse_stocks_warehouse_id_product_id_batch_key_stock_st_key";
