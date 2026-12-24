-- Competitor coverage (2026-12-24): notification outbox and customer opt-in for SMS/WhatsApp notices. Additive and idempotent.
ALTER TABLE "public"."customers" ADD COLUMN IF NOT EXISTS "notify_opt_in" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS "public"."notification_logs" (
    "id" TEXT NOT NULL, "channel" TEXT NOT NULL, "recipient" TEXT NOT NULL, "subject" TEXT, "body" TEXT NOT NULL,
    "related_entity" TEXT, "related_id" TEXT, "status" TEXT NOT NULL, "error" TEXT, "provider_ref" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1, "created_by_id" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "sent_at" TIMESTAMP(3),
    CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "notification_logs_related_entity_related_id_idx" ON "public"."notification_logs"("related_entity", "related_id");
CREATE INDEX IF NOT EXISTS "notification_logs_status_created_at_idx" ON "public"."notification_logs"("status", "created_at");
