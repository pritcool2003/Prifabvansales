-- Competitor coverage (2026-12-24): exception approval codes, field integrity alerts, messaging; visit integrity columns. Additive and idempotent.
CREATE TABLE IF NOT EXISTS "public"."exception_approvals" ("id" TEXT NOT NULL, "type" TEXT NOT NULL, "code" TEXT NOT NULL, "salesman_id" TEXT NOT NULL, "customer_id" TEXT NOT NULL, "max_amount" DECIMAL(14,2), "valid_date" TEXT NOT NULL, "reason" TEXT, "status" TEXT NOT NULL DEFAULT 'ISSUED', "issued_by_id" TEXT NOT NULL, "redeemed_at" TIMESTAMP(3), "redeemed_ref" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "exception_approvals_pkey" PRIMARY KEY ("id"));
CREATE TABLE IF NOT EXISTS "public"."field_alerts" ("id" TEXT NOT NULL, "client_request_id" TEXT, "type" TEXT NOT NULL, "user_id" TEXT NOT NULL, "customer_id" TEXT, "latitude" DECIMAL(10,7), "longitude" DECIMAL(10,7), "distance_meters" INTEGER, "detail" TEXT, "occurred_at" TIMESTAMP(3) NOT NULL, "acknowledged_by_id" TEXT, "acknowledged_at" TIMESTAMP(3), "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "field_alerts_pkey" PRIMARY KEY ("id"));
CREATE TABLE IF NOT EXISTS "public"."messages" ("id" TEXT NOT NULL, "client_request_id" TEXT, "sender_id" TEXT NOT NULL, "recipient_id" TEXT, "broadcast_role" TEXT, "thread_id" TEXT, "body" TEXT NOT NULL, "priority" TEXT NOT NULL DEFAULT 'NORMAL', "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "messages_pkey" PRIMARY KEY ("id"));
CREATE TABLE IF NOT EXISTS "public"."message_reads" ("message_id" TEXT NOT NULL, "user_id" TEXT NOT NULL, "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "message_reads_pkey" PRIMARY KEY ("message_id","user_id"));
ALTER TABLE "public"."customer_visits" ADD COLUMN IF NOT EXISTS "is_mocked_location" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "public"."customer_visits" ADD COLUMN IF NOT EXISTS "geofence_approval_id" TEXT;
CREATE INDEX IF NOT EXISTS "exception_approvals_salesman_id_customer_id_type_status_idx" ON "public"."exception_approvals"("salesman_id", "customer_id", "type", "status");
CREATE UNIQUE INDEX IF NOT EXISTS "field_alerts_client_request_id_key" ON "public"."field_alerts"("client_request_id");
CREATE INDEX IF NOT EXISTS "field_alerts_occurred_at_idx" ON "public"."field_alerts"("occurred_at");
CREATE INDEX IF NOT EXISTS "field_alerts_user_id_occurred_at_idx" ON "public"."field_alerts"("user_id", "occurred_at");
CREATE UNIQUE INDEX IF NOT EXISTS "messages_client_request_id_key" ON "public"."messages"("client_request_id");
CREATE INDEX IF NOT EXISTS "messages_recipient_id_created_at_idx" ON "public"."messages"("recipient_id", "created_at");
CREATE INDEX IF NOT EXISTS "messages_broadcast_role_created_at_idx" ON "public"."messages"("broadcast_role", "created_at");
CREATE INDEX IF NOT EXISTS "messages_thread_id_idx" ON "public"."messages"("thread_id");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'exception_approvals_customer_id_fkey') THEN
    ALTER TABLE "public"."exception_approvals" ADD CONSTRAINT "exception_approvals_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'exception_approvals_salesman_id_fkey') THEN
    ALTER TABLE "public"."exception_approvals" ADD CONSTRAINT "exception_approvals_salesman_id_fkey" FOREIGN KEY ("salesman_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'exception_approvals_issued_by_id_fkey') THEN
    ALTER TABLE "public"."exception_approvals" ADD CONSTRAINT "exception_approvals_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'field_alerts_user_id_fkey') THEN
    ALTER TABLE "public"."field_alerts" ADD CONSTRAINT "field_alerts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'field_alerts_customer_id_fkey') THEN
    ALTER TABLE "public"."field_alerts" ADD CONSTRAINT "field_alerts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'field_alerts_acknowledged_by_id_fkey') THEN
    ALTER TABLE "public"."field_alerts" ADD CONSTRAINT "field_alerts_acknowledged_by_id_fkey" FOREIGN KEY ("acknowledged_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_sender_id_fkey') THEN
    ALTER TABLE "public"."messages" ADD CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_recipient_id_fkey') THEN
    ALTER TABLE "public"."messages" ADD CONSTRAINT "messages_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'message_reads_message_id_fkey') THEN
    ALTER TABLE "public"."message_reads" ADD CONSTRAINT "message_reads_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'message_reads_user_id_fkey') THEN
    ALTER TABLE "public"."message_reads" ADD CONSTRAINT "message_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
