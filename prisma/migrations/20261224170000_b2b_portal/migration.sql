-- Competitor coverage (2026-12-24): B2B self-service portal accounts, order templates, recurring orders, banners. Additive.
CREATE TABLE IF NOT EXISTS "public"."portal_users" (
    "id" TEXT NOT NULL, "customer_id" TEXT NOT NULL, "email" TEXT NOT NULL, "password_hash" TEXT NOT NULL, "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true, "must_change_password" BOOLEAN NOT NULL DEFAULT true, "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMP(3), "last_login_at" TIMESTAMP(3), "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "portal_users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "portal_users_email_key" ON "public"."portal_users"("email");
CREATE INDEX IF NOT EXISTS "portal_users_customer_id_idx" ON "public"."portal_users"("customer_id");
CREATE TABLE IF NOT EXISTS "public"."order_templates" (
    "id" TEXT NOT NULL, "customer_id" TEXT NOT NULL, "name" TEXT NOT NULL, "items" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "order_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "order_templates_customer_id_idx" ON "public"."order_templates"("customer_id");
CREATE TABLE IF NOT EXISTS "public"."recurring_orders" (
    "id" TEXT NOT NULL, "customer_id" TEXT NOT NULL, "template_id" TEXT NOT NULL, "frequency" TEXT NOT NULL, "next_run_date" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true, "last_run_at" TIMESTAMP(3), "last_order_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "recurring_orders_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "recurring_orders_is_active_next_run_date_idx" ON "public"."recurring_orders"("is_active", "next_run_date");
CREATE TABLE IF NOT EXISTS "public"."portal_banners" (
    "id" TEXT NOT NULL, "title" TEXT NOT NULL, "body" TEXT, "customer_group" TEXT, "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "portal_banners_pkey" PRIMARY KEY ("id")
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'portal_users_customer_id_fkey') THEN
    ALTER TABLE "public"."portal_users" ADD CONSTRAINT "portal_users_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_templates_customer_id_fkey') THEN
    ALTER TABLE "public"."order_templates" ADD CONSTRAINT "order_templates_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_orders_customer_id_fkey') THEN
    ALTER TABLE "public"."recurring_orders" ADD CONSTRAINT "recurring_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_orders_template_id_fkey') THEN
    ALTER TABLE "public"."recurring_orders" ADD CONSTRAINT "recurring_orders_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "public"."order_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
