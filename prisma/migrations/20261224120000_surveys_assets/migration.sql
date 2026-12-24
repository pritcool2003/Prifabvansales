-- Competitor coverage (2026-12-24): surveys/audits and customer asset management. Additive and idempotent.
CREATE TABLE IF NOT EXISTS "public"."surveys" ("id" TEXT NOT NULL, "title" TEXT NOT NULL, "description" TEXT, "is_active" BOOLEAN NOT NULL DEFAULT true, "customer_group" TEXT, "valid_from" TIMESTAMP(3), "valid_to" TIMESTAMP(3), "created_by_id" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "surveys_pkey" PRIMARY KEY ("id"));
CREATE TABLE IF NOT EXISTS "public"."survey_questions" ("id" TEXT NOT NULL, "survey_id" TEXT NOT NULL, "position" INTEGER NOT NULL, "kind" TEXT NOT NULL, "prompt" TEXT NOT NULL, "options" JSONB, "required" BOOLEAN NOT NULL DEFAULT false, "min_value" DECIMAL(12,2), "max_value" DECIMAL(12,2), CONSTRAINT "survey_questions_pkey" PRIMARY KEY ("id"));
CREATE TABLE IF NOT EXISTS "public"."survey_responses" ("id" TEXT NOT NULL, "client_request_id" TEXT, "survey_id" TEXT NOT NULL, "customer_id" TEXT NOT NULL, "salesman_id" TEXT NOT NULL, "answers" JSONB NOT NULL, "latitude" DECIMAL(10,7), "longitude" DECIMAL(10,7), "captured_at" TIMESTAMP(3) NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "survey_responses_pkey" PRIMARY KEY ("id"));
CREATE TABLE IF NOT EXISTS "public"."assets" ("id" TEXT NOT NULL, "asset_code" TEXT NOT NULL, "type" TEXT NOT NULL, "name" TEXT NOT NULL, "serial_number" TEXT, "brand" TEXT, "status" TEXT NOT NULL DEFAULT 'IN_STORE', "customer_id" TEXT, "placed_at" TIMESTAMP(3), "notes" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "assets_pkey" PRIMARY KEY ("id"));
CREATE TABLE IF NOT EXISTS "public"."asset_movements" ("id" TEXT NOT NULL, "asset_id" TEXT NOT NULL, "action" TEXT NOT NULL, "from_customer_id" TEXT, "to_customer_id" TEXT, "moved_by_id" TEXT, "reason" TEXT, "moved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "asset_movements_pkey" PRIMARY KEY ("id"));
CREATE TABLE IF NOT EXISTS "public"."asset_verifications" ("id" TEXT NOT NULL, "client_request_id" TEXT, "asset_id" TEXT NOT NULL, "customer_id" TEXT NOT NULL, "salesman_id" TEXT NOT NULL, "present" BOOLEAN NOT NULL, "condition" TEXT NOT NULL, "purity_percent" INTEGER, "photo_url" TEXT, "notes" TEXT, "latitude" DECIMAL(10,7), "longitude" DECIMAL(10,7), "verified_at" TIMESTAMP(3) NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "asset_verifications_pkey" PRIMARY KEY ("id"));
CREATE TABLE IF NOT EXISTS "public"."asset_service_requests" ("id" TEXT NOT NULL, "client_request_id" TEXT, "request_number" TEXT NOT NULL, "asset_id" TEXT NOT NULL, "customer_id" TEXT, "raised_by_id" TEXT NOT NULL, "issue" TEXT NOT NULL, "priority" TEXT NOT NULL DEFAULT 'NORMAL', "status" TEXT NOT NULL DEFAULT 'OPEN', "resolution_notes" TEXT, "resolved_by_id" TEXT, "resolved_at" TIMESTAMP(3), "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "asset_service_requests_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX IF NOT EXISTS "survey_questions_survey_id_position_key" ON "public"."survey_questions"("survey_id", "position");
CREATE INDEX IF NOT EXISTS "surveys_is_active_idx" ON "public"."surveys"("is_active");
CREATE UNIQUE INDEX IF NOT EXISTS "survey_responses_client_request_id_key" ON "public"."survey_responses"("client_request_id");
CREATE INDEX IF NOT EXISTS "survey_responses_survey_id_captured_at_idx" ON "public"."survey_responses"("survey_id", "captured_at");
CREATE INDEX IF NOT EXISTS "survey_responses_customer_id_idx" ON "public"."survey_responses"("customer_id");
CREATE INDEX IF NOT EXISTS "survey_responses_salesman_id_captured_at_idx" ON "public"."survey_responses"("salesman_id", "captured_at");
CREATE UNIQUE INDEX IF NOT EXISTS "assets_asset_code_key" ON "public"."assets"("asset_code");
CREATE INDEX IF NOT EXISTS "assets_customer_id_idx" ON "public"."assets"("customer_id");
CREATE INDEX IF NOT EXISTS "assets_status_idx" ON "public"."assets"("status");
CREATE INDEX IF NOT EXISTS "asset_movements_asset_id_moved_at_idx" ON "public"."asset_movements"("asset_id", "moved_at");
CREATE UNIQUE INDEX IF NOT EXISTS "asset_verifications_client_request_id_key" ON "public"."asset_verifications"("client_request_id");
CREATE INDEX IF NOT EXISTS "asset_verifications_asset_id_verified_at_idx" ON "public"."asset_verifications"("asset_id", "verified_at");
CREATE INDEX IF NOT EXISTS "asset_verifications_customer_id_idx" ON "public"."asset_verifications"("customer_id");
CREATE UNIQUE INDEX IF NOT EXISTS "asset_service_requests_client_request_id_key" ON "public"."asset_service_requests"("client_request_id");
CREATE UNIQUE INDEX IF NOT EXISTS "asset_service_requests_request_number_key" ON "public"."asset_service_requests"("request_number");
CREATE INDEX IF NOT EXISTS "asset_service_requests_status_created_at_idx" ON "public"."asset_service_requests"("status", "created_at");
CREATE INDEX IF NOT EXISTS "asset_service_requests_asset_id_idx" ON "public"."asset_service_requests"("asset_id");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'surveys_created_by_id_fkey') THEN
    ALTER TABLE "public"."surveys" ADD CONSTRAINT "surveys_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'survey_questions_survey_id_fkey') THEN
    ALTER TABLE "public"."survey_questions" ADD CONSTRAINT "survey_questions_survey_id_fkey" FOREIGN KEY ("survey_id") REFERENCES "public"."surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'survey_responses_survey_id_fkey') THEN
    ALTER TABLE "public"."survey_responses" ADD CONSTRAINT "survey_responses_survey_id_fkey" FOREIGN KEY ("survey_id") REFERENCES "public"."surveys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'survey_responses_customer_id_fkey') THEN
    ALTER TABLE "public"."survey_responses" ADD CONSTRAINT "survey_responses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'survey_responses_salesman_id_fkey') THEN
    ALTER TABLE "public"."survey_responses" ADD CONSTRAINT "survey_responses_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assets_customer_id_fkey') THEN
    ALTER TABLE "public"."assets" ADD CONSTRAINT "assets_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_movements_asset_id_fkey') THEN
    ALTER TABLE "public"."asset_movements" ADD CONSTRAINT "asset_movements_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_movements_from_customer_id_fkey') THEN
    ALTER TABLE "public"."asset_movements" ADD CONSTRAINT "asset_movements_from_customer_id_fkey" FOREIGN KEY ("from_customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_movements_to_customer_id_fkey') THEN
    ALTER TABLE "public"."asset_movements" ADD CONSTRAINT "asset_movements_to_customer_id_fkey" FOREIGN KEY ("to_customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_movements_moved_by_id_fkey') THEN
    ALTER TABLE "public"."asset_movements" ADD CONSTRAINT "asset_movements_moved_by_id_fkey" FOREIGN KEY ("moved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_verifications_asset_id_fkey') THEN
    ALTER TABLE "public"."asset_verifications" ADD CONSTRAINT "asset_verifications_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_verifications_customer_id_fkey') THEN
    ALTER TABLE "public"."asset_verifications" ADD CONSTRAINT "asset_verifications_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_verifications_salesman_id_fkey') THEN
    ALTER TABLE "public"."asset_verifications" ADD CONSTRAINT "asset_verifications_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_service_requests_asset_id_fkey') THEN
    ALTER TABLE "public"."asset_service_requests" ADD CONSTRAINT "asset_service_requests_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_service_requests_customer_id_fkey') THEN
    ALTER TABLE "public"."asset_service_requests" ADD CONSTRAINT "asset_service_requests_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_service_requests_raised_by_id_fkey') THEN
    ALTER TABLE "public"."asset_service_requests" ADD CONSTRAINT "asset_service_requests_raised_by_id_fkey" FOREIGN KEY ("raised_by_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_service_requests_resolved_by_id_fkey') THEN
    ALTER TABLE "public"."asset_service_requests" ADD CONSTRAINT "asset_service_requests_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
