-- Takeover 2026-12-18: referential integrity for databases built from these migrations.
--
-- schema.prisma declares 85 relations whose foreign keys no earlier migration created (documented in
-- docs/product-audit/M4_2_MIGRATION_DRIFT_ASSESSMENT.md; one, stock_reconciliation_items -> stock_reconciliations, was added
-- NOT VALID by 20261107140000). Without them the database does not stop references to missing rows on fresh installs.
--
-- Safe on every supported starting point:
--   * additive only; no row is changed or deleted;
--   * idempotent: a constraint that already exists under the same name (e.g. a database created with `prisma db push`) is left alone;
--   * constraints are created NOT VALID (no table scan, existing rows never block the migration; new writes are checked at once);
--   * then each NOT VALID constraint is validated individually; if existing orphan rows make validation fail, that one constraint stays
--     NOT VALID, a NOTICE names it, and the migration still succeeds. Find and resolve the orphans with
--     docs/product-audit/migration-drift/01_orphan_checks.sql, then run scripts/validate-foreign-keys.sql.
-- Rollback: docs/product-audit/migration-drift/06_rollback_foreign_keys.sql (drops the constraints; no data change).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_territory_id_fkey' AND conrelid = 'public.users'::regclass) THEN
    ALTER TABLE "public"."users" ADD CONSTRAINT "users_territory_id_fkey" FOREIGN KEY ("territory_id") REFERENCES "public"."territories"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_brand_id_fkey' AND conrelid = 'public.products'::regclass) THEN
    ALTER TABLE "public"."products" ADD CONSTRAINT "products_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_territory_id_fkey' AND conrelid = 'public.customers'::regclass) THEN
    ALTER TABLE "public"."customers" ADD CONSTRAINT "customers_territory_id_fkey" FOREIGN KEY ("territory_id") REFERENCES "public"."territories"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_returns_customer_id_fkey' AND conrelid = 'public.sales_returns'::regclass) THEN
    ALTER TABLE "public"."sales_returns" ADD CONSTRAINT "sales_returns_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_returns_order_id_fkey' AND conrelid = 'public.sales_returns'::regclass) THEN
    ALTER TABLE "public"."sales_returns" ADD CONSTRAINT "sales_returns_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_returns_invoice_id_fkey' AND conrelid = 'public.sales_returns'::regclass) THEN
    ALTER TABLE "public"."sales_returns" ADD CONSTRAINT "sales_returns_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_returns_salesman_id_fkey' AND conrelid = 'public.sales_returns'::regclass) THEN
    ALTER TABLE "public"."sales_returns" ADD CONSTRAINT "sales_returns_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'return_items_sales_return_id_fkey' AND conrelid = 'public.return_items'::regclass) THEN
    ALTER TABLE "public"."return_items" ADD CONSTRAINT "return_items_sales_return_id_fkey" FOREIGN KEY ("sales_return_id") REFERENCES "public"."sales_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'return_items_product_id_fkey' AND conrelid = 'public.return_items'::regclass) THEN
    ALTER TABLE "public"."return_items" ADD CONSTRAINT "return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_territory_id_fkey' AND conrelid = 'public.routes'::regclass) THEN
    ALTER TABLE "public"."routes" ADD CONSTRAINT "routes_territory_id_fkey" FOREIGN KEY ("territory_id") REFERENCES "public"."territories"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'compliance_documents_item_id_fkey' AND conrelid = 'public.compliance_documents'::regclass) THEN
    ALTER TABLE "public"."compliance_documents" ADD CONSTRAINT "compliance_documents_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."compliance_items"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'compliance_documents_uploaded_by_id_fkey' AND conrelid = 'public.compliance_documents'::regclass) THEN
    ALTER TABLE "public"."compliance_documents" ADD CONSTRAINT "compliance_documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vat_returns_filed_by_id_fkey' AND conrelid = 'public.vat_returns'::regclass) THEN
    ALTER TABLE "public"."vat_returns" ADD CONSTRAINT "vat_returns_filed_by_id_fkey" FOREIGN KEY ("filed_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_notes_customer_id_fkey' AND conrelid = 'public.credit_notes'::regclass) THEN
    ALTER TABLE "public"."credit_notes" ADD CONSTRAINT "credit_notes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_notes_sales_return_id_fkey' AND conrelid = 'public.credit_notes'::regclass) THEN
    ALTER TABLE "public"."credit_notes" ADD CONSTRAINT "credit_notes_sales_return_id_fkey" FOREIGN KEY ("sales_return_id") REFERENCES "public"."sales_returns"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_note_lines_product_id_fkey' AND conrelid = 'public.credit_note_lines'::regclass) THEN
    ALTER TABLE "public"."credit_note_lines" ADD CONSTRAINT "credit_note_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'debit_notes_customer_id_fkey' AND conrelid = 'public.debit_notes'::regclass) THEN
    ALTER TABLE "public"."debit_notes" ADD CONSTRAINT "debit_notes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'debit_note_lines_product_id_fkey' AND conrelid = 'public.debit_note_lines'::regclass) THEN
    ALTER TABLE "public"."debit_note_lines" ADD CONSTRAINT "debit_note_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_pricing_customer_id_fkey' AND conrelid = 'public.customer_pricing'::regclass) THEN
    ALTER TABLE "public"."customer_pricing" ADD CONSTRAINT "customer_pricing_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_pricing_product_id_fkey' AND conrelid = 'public.customer_pricing'::regclass) THEN
    ALTER TABLE "public"."customer_pricing" ADD CONSTRAINT "customer_pricing_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'van_stocks_salesman_id_fkey' AND conrelid = 'public.van_stocks'::regclass) THEN
    ALTER TABLE "public"."van_stocks" ADD CONSTRAINT "van_stocks_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'van_stocks_product_id_fkey' AND conrelid = 'public.van_stocks'::regclass) THEN
    ALTER TABLE "public"."van_stocks" ADD CONSTRAINT "van_stocks_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_ledger_product_id_fkey' AND conrelid = 'public.stock_ledger'::regclass) THEN
    ALTER TABLE "public"."stock_ledger" ADD CONSTRAINT "stock_ledger_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_reconciliations_salesman_id_fkey' AND conrelid = 'public.stock_reconciliations'::regclass) THEN
    ALTER TABLE "public"."stock_reconciliations" ADD CONSTRAINT "stock_reconciliations_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_reconciliations_approved_by_id_fkey' AND conrelid = 'public.stock_reconciliations'::regclass) THEN
    ALTER TABLE "public"."stock_reconciliations" ADD CONSTRAINT "stock_reconciliations_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_reconciliations_van_id_fkey' AND conrelid = 'public.stock_reconciliations'::regclass) THEN
    ALTER TABLE "public"."stock_reconciliations" ADD CONSTRAINT "stock_reconciliations_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "public"."vans"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_reconciliation_items_reconciliation_id_fkey' AND conrelid = 'public.stock_reconciliation_items'::regclass) THEN
    ALTER TABLE "public"."stock_reconciliation_items" ADD CONSTRAINT "stock_reconciliation_items_reconciliation_id_fkey" FOREIGN KEY ("reconciliation_id") REFERENCES "public"."stock_reconciliations"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_reconciliation_items_product_id_fkey' AND conrelid = 'public.stock_reconciliation_items'::regclass) THEN
    ALTER TABLE "public"."stock_reconciliation_items" ADD CONSTRAINT "stock_reconciliation_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_user_id_fkey' AND conrelid = 'public.attendance'::regclass) THEN
    ALTER TABLE "public"."attendance" ADD CONSTRAINT "attendance_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'location_logs_user_id_fkey' AND conrelid = 'public.location_logs'::regclass) THEN
    ALTER TABLE "public"."location_logs" ADD CONSTRAINT "location_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_visits_user_id_fkey' AND conrelid = 'public.customer_visits'::regclass) THEN
    ALTER TABLE "public"."customer_visits" ADD CONSTRAINT "customer_visits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_visits_customer_id_fkey' AND conrelid = 'public.customer_visits'::regclass) THEN
    ALTER TABLE "public"."customer_visits" ADD CONSTRAINT "customer_visits_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_stocks_warehouse_id_fkey' AND conrelid = 'public.warehouse_stocks'::regclass) THEN
    ALTER TABLE "public"."warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_stocks_product_id_fkey' AND conrelid = 'public.warehouse_stocks'::regclass) THEN
    ALTER TABLE "public"."warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batches_product_id_fkey' AND conrelid = 'public.batches'::regclass) THEN
    ALTER TABLE "public"."batches" ADD CONSTRAINT "batches_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batches_warehouse_id_fkey' AND conrelid = 'public.batches'::regclass) THEN
    ALTER TABLE "public"."batches" ADD CONSTRAINT "batches_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_transfers_source_warehouse_id_fkey' AND conrelid = 'public.stock_transfers'::regclass) THEN
    ALTER TABLE "public"."stock_transfers" ADD CONSTRAINT "stock_transfers_source_warehouse_id_fkey" FOREIGN KEY ("source_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_transfers_target_warehouse_id_fkey' AND conrelid = 'public.stock_transfers'::regclass) THEN
    ALTER TABLE "public"."stock_transfers" ADD CONSTRAINT "stock_transfers_target_warehouse_id_fkey" FOREIGN KEY ("target_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_transfer_items_stock_transfer_id_fkey' AND conrelid = 'public.stock_transfer_items'::regclass) THEN
    ALTER TABLE "public"."stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_stock_transfer_id_fkey" FOREIGN KEY ("stock_transfer_id") REFERENCES "public"."stock_transfers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_transfer_items_product_id_fkey' AND conrelid = 'public.stock_transfer_items'::regclass) THEN
    ALTER TABLE "public"."stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'van_transfers_from_salesman_id_fkey' AND conrelid = 'public.van_transfers'::regclass) THEN
    ALTER TABLE "public"."van_transfers" ADD CONSTRAINT "van_transfers_from_salesman_id_fkey" FOREIGN KEY ("from_salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'van_transfers_to_salesman_id_fkey' AND conrelid = 'public.van_transfers'::regclass) THEN
    ALTER TABLE "public"."van_transfers" ADD CONSTRAINT "van_transfers_to_salesman_id_fkey" FOREIGN KEY ("to_salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'van_transfers_approved_by_id_fkey' AND conrelid = 'public.van_transfers'::regclass) THEN
    ALTER TABLE "public"."van_transfers" ADD CONSTRAINT "van_transfers_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'van_transfer_items_van_transfer_id_fkey' AND conrelid = 'public.van_transfer_items'::regclass) THEN
    ALTER TABLE "public"."van_transfer_items" ADD CONSTRAINT "van_transfer_items_van_transfer_id_fkey" FOREIGN KEY ("van_transfer_id") REFERENCES "public"."van_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'van_transfer_items_product_id_fkey' AND conrelid = 'public.van_transfer_items'::regclass) THEN
    ALTER TABLE "public"."van_transfer_items" ADD CONSTRAINT "van_transfer_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_supplier_id_fkey' AND conrelid = 'public.purchase_orders'::regclass) THEN
    ALTER TABLE "public"."purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_order_items_purchase_order_id_fkey' AND conrelid = 'public.purchase_order_items'::regclass) THEN
    ALTER TABLE "public"."purchase_order_items" ADD CONSTRAINT "purchase_order_items_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_order_items_product_id_fkey' AND conrelid = 'public.purchase_order_items'::regclass) THEN
    ALTER TABLE "public"."purchase_order_items" ADD CONSTRAINT "purchase_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'load_requests_salesman_id_fkey' AND conrelid = 'public.load_requests'::regclass) THEN
    ALTER TABLE "public"."load_requests" ADD CONSTRAINT "load_requests_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'load_requests_van_id_fkey' AND conrelid = 'public.load_requests'::regclass) THEN
    ALTER TABLE "public"."load_requests" ADD CONSTRAINT "load_requests_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "public"."vans"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vans_salesman_id_fkey' AND conrelid = 'public.vans'::regclass) THEN
    ALTER TABLE "public"."vans" ADD CONSTRAINT "vans_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'load_request_items_load_request_id_fkey' AND conrelid = 'public.load_request_items'::regclass) THEN
    ALTER TABLE "public"."load_request_items" ADD CONSTRAINT "load_request_items_load_request_id_fkey" FOREIGN KEY ("load_request_id") REFERENCES "public"."load_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'load_request_items_product_id_fkey' AND conrelid = 'public.load_request_items'::regclass) THEN
    ALTER TABLE "public"."load_request_items" ADD CONSTRAINT "load_request_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'einvoice_logs_invoice_id_fkey' AND conrelid = 'public.einvoice_logs'::regclass) THEN
    ALTER TABLE "public"."einvoice_logs" ADD CONSTRAINT "einvoice_logs_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchandising_visits_salesman_id_fkey' AND conrelid = 'public.merchandising_visits'::regclass) THEN
    ALTER TABLE "public"."merchandising_visits" ADD CONSTRAINT "merchandising_visits_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchandising_visits_customer_id_fkey' AND conrelid = 'public.merchandising_visits'::regclass) THEN
    ALTER TABLE "public"."merchandising_visits" ADD CONSTRAINT "merchandising_visits_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shelf_products_visit_id_fkey' AND conrelid = 'public.shelf_products'::regclass) THEN
    ALTER TABLE "public"."shelf_products" ADD CONSTRAINT "shelf_products_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "public"."merchandising_visits"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shelf_products_product_id_fkey' AND conrelid = 'public.shelf_products'::regclass) THEN
    ALTER TABLE "public"."shelf_products" ADD CONSTRAINT "shelf_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planograms_category_id_fkey' AND conrelid = 'public.planograms'::regclass) THEN
    ALTER TABLE "public"."planograms" ADD CONSTRAINT "planograms_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planograms_customer_id_fkey' AND conrelid = 'public.planograms'::regclass) THEN
    ALTER TABLE "public"."planograms" ADD CONSTRAINT "planograms_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planogram_checks_visit_id_fkey' AND conrelid = 'public.planogram_checks'::regclass) THEN
    ALTER TABLE "public"."planogram_checks" ADD CONSTRAINT "planogram_checks_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "public"."merchandising_visits"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planogram_checks_planogram_id_fkey' AND conrelid = 'public.planogram_checks'::regclass) THEN
    ALTER TABLE "public"."planogram_checks" ADD CONSTRAINT "planogram_checks_planogram_id_fkey" FOREIGN KEY ("planogram_id") REFERENCES "public"."planograms"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'beat_plans_salesman_id_fkey' AND conrelid = 'public.beat_plans'::regclass) THEN
    ALTER TABLE "public"."beat_plans" ADD CONSTRAINT "beat_plans_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'beat_plan_items_beat_plan_id_fkey' AND conrelid = 'public.beat_plan_items'::regclass) THEN
    ALTER TABLE "public"."beat_plan_items" ADD CONSTRAINT "beat_plan_items_beat_plan_id_fkey" FOREIGN KEY ("beat_plan_id") REFERENCES "public"."beat_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'beat_plan_items_customer_id_fkey' AND conrelid = 'public.beat_plan_items'::regclass) THEN
    ALTER TABLE "public"."beat_plan_items" ADD CONSTRAINT "beat_plan_items_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pdcs_customer_id_fkey' AND conrelid = 'public.pdcs'::regclass) THEN
    ALTER TABLE "public"."pdcs" ADD CONSTRAINT "pdcs_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expenses_salesman_id_fkey' AND conrelid = 'public.expenses'::regclass) THEN
    ALTER TABLE "public"."expenses" ADD CONSTRAINT "expenses_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expenses_approved_by_id_fkey' AND conrelid = 'public.expenses'::regclass) THEN
    ALTER TABLE "public"."expenses" ADD CONSTRAINT "expenses_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_sessions_salesman_id_fkey' AND conrelid = 'public.sales_sessions'::regclass) THEN
    ALTER TABLE "public"."sales_sessions" ADD CONSTRAINT "sales_sessions_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_targets_salesman_id_fkey' AND conrelid = 'public.sales_targets'::regclass) THEN
    ALTER TABLE "public"."sales_targets" ADD CONSTRAINT "sales_targets_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shelf_analyses_visit_id_fkey' AND conrelid = 'public.shelf_analyses'::regclass) THEN
    ALTER TABLE "public"."shelf_analyses" ADD CONSTRAINT "shelf_analyses_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "public"."merchandising_visits"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shifts_salesman_id_fkey' AND conrelid = 'public.shifts'::regclass) THEN
    ALTER TABLE "public"."shifts" ADD CONSTRAINT "shifts_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shifts_van_id_fkey' AND conrelid = 'public.shifts'::regclass) THEN
    ALTER TABLE "public"."shifts" ADD CONSTRAINT "shifts_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "public"."vans"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'end_of_day_settlements_salesman_id_fkey' AND conrelid = 'public.end_of_day_settlements'::regclass) THEN
    ALTER TABLE "public"."end_of_day_settlements" ADD CONSTRAINT "end_of_day_settlements_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'end_of_day_settlements_approved_by_id_fkey' AND conrelid = 'public.end_of_day_settlements'::regclass) THEN
    ALTER TABLE "public"."end_of_day_settlements" ADD CONSTRAINT "end_of_day_settlements_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'end_of_day_settlements_van_id_fkey' AND conrelid = 'public.end_of_day_settlements'::regclass) THEN
    ALTER TABLE "public"."end_of_day_settlements" ADD CONSTRAINT "end_of_day_settlements_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "public"."vans"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'end_of_day_settlements_sales_session_id_fkey' AND conrelid = 'public.end_of_day_settlements'::regclass) THEN
    ALTER TABLE "public"."end_of_day_settlements" ADD CONSTRAINT "end_of_day_settlements_sales_session_id_fkey" FOREIGN KEY ("sales_session_id") REFERENCES "public"."sales_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'backoffice_approvals_requested_by_id_fkey' AND conrelid = 'public.backoffice_approvals'::regclass) THEN
    ALTER TABLE "public"."backoffice_approvals" ADD CONSTRAINT "backoffice_approvals_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'backoffice_approvals_decided_by_id_fkey' AND conrelid = 'public.backoffice_approvals'::regclass) THEN
    ALTER TABLE "public"."backoffice_approvals" ADD CONSTRAINT "backoffice_approvals_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlement_cash_denominations_settlement_id_fkey' AND conrelid = 'public.settlement_cash_denominations'::regclass) THEN
    ALTER TABLE "public"."settlement_cash_denominations" ADD CONSTRAINT "settlement_cash_denominations_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "public"."end_of_day_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlement_collection_references_settlement_id_fkey' AND conrelid = 'public.settlement_collection_references'::regclass) THEN
    ALTER TABLE "public"."settlement_collection_references" ADD CONSTRAINT "settlement_collection_references_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "public"."end_of_day_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlement_collection_references_collection_id_fkey' AND conrelid = 'public.settlement_collection_references'::regclass) THEN
    ALTER TABLE "public"."settlement_collection_references" ADD CONSTRAINT "settlement_collection_references_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlement_inventory_items_settlement_id_fkey' AND conrelid = 'public.settlement_inventory_items'::regclass) THEN
    ALTER TABLE "public"."settlement_inventory_items" ADD CONSTRAINT "settlement_inventory_items_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "public"."end_of_day_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlement_inventory_items_product_id_fkey' AND conrelid = 'public.settlement_inventory_items'::regclass) THEN
    ALTER TABLE "public"."settlement_inventory_items" ADD CONSTRAINT "settlement_inventory_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlement_expense_lines_settlement_id_fkey' AND conrelid = 'public.settlement_expense_lines'::regclass) THEN
    ALTER TABLE "public"."settlement_expense_lines" ADD CONSTRAINT "settlement_expense_lines_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "public"."end_of_day_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
END $$;

-- Validate every not-yet-validated foreign key in the public schema (includes the reconciliation FK from 20261107140000).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
    FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.contype = 'f' AND NOT c.convalidated AND n.nspname = 'public'
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', r.tbl, r.conname);
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE NOTICE 'Foreign key % on % left NOT VALID: existing rows reference missing parents (see 01_orphan_checks.sql)', r.conname, r.tbl;
    END;
  END LOOP;
END $$;

-- Non-destructive default alignment with schema.prisma.
ALTER TABLE "public"."credit_notes" ALTER COLUMN "date" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "public"."credit_notes" ALTER COLUMN "place_of_supply_emirate" SET DEFAULT 'Dubai';
ALTER TABLE "public"."debit_notes" ALTER COLUMN "date" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "public"."debit_notes" ALTER COLUMN "place_of_supply_emirate" SET DEFAULT 'Dubai';
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "qty" SET DEFAULT 0;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "qty" SET DEFAULT 0;

-- qty is required by schema.prisma. Tighten to NOT NULL only when no NULL exists (never rewrites data); otherwise leave as is with a NOTICE.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "public"."credit_note_lines" WHERE "qty" IS NULL) THEN
    ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "qty" SET NOT NULL;
  ELSE
    RAISE NOTICE 'credit_note_lines.qty has NULL rows; NOT NULL not applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "public"."debit_note_lines" WHERE "qty" IS NULL) THEN
    ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "qty" SET NOT NULL;
  ELSE
    RAISE NOTICE 'debit_note_lines.qty has NULL rows; NOT NULL not applied';
  END IF;
END $$;

-- Cosmetic: the unique index name PostgreSQL truncated in 20261106140000, renamed to the name Prisma expects.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'warehouse_stocks_warehouse_id_product_id_batch_key_stock_status' AND relkind = 'i')
     AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'warehouse_stocks_warehouse_id_product_id_batch_key_stock_st_key') THEN
    ALTER INDEX "public"."warehouse_stocks_warehouse_id_product_id_batch_key_stock_status" RENAME TO "warehouse_stocks_warehouse_id_product_id_batch_key_stock_st_key";
  END IF;
END $$;
