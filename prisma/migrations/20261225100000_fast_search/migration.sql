-- Fast search (2026-12-25): trigram indexes so "contains" search stays fast as products, customers and documents grow.
-- pg_trgm is a trusted extension (PostgreSQL 13+): the database owner can create it. Additive only.
-- On a large live database these indexes take a write lock while they build; run this migration in the maintenance window.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- The expressions must stay identical to SEARCH_TEXT in server/services/searchService.js.
CREATE INDEX "products_search_trgm_idx" ON "products" USING gin ((lower("name" || ' ' || coalesce("item_code", '') || ' ' || coalesce("sku", '') || ' ' || coalesce("barcode", ''))) gin_trgm_ops);
CREATE INDEX "customers_search_trgm_idx" ON "customers" USING gin ((lower("name" || ' ' || coalesce("customer_code", '') || ' ' || coalesce("phone", '') || ' ' || coalesce("email", ''))) gin_trgm_ops);
CREATE INDEX "orders_number_trgm_idx" ON "orders" USING gin ("order_number" gin_trgm_ops);
CREATE INDEX "invoices_number_trgm_idx" ON "invoices" USING gin ("invoice_no" gin_trgm_ops);
CREATE INDEX "products_live_name_idx" ON "products"("deleted_at", "name");
CREATE INDEX "orders_created_at_idx" ON "orders"("created_at");
CREATE INDEX "invoices_created_at_idx" ON "invoices"("created_at");
