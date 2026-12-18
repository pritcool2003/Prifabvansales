-- Phase 7: integration readiness foundation.
-- Keeps ERP coupling shallow by recording outbound events and mapping codes for export APIs/files.

CREATE TABLE IF NOT EXISTS "public"."integration_outbox_events" (
  "id" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "aggregate_type" TEXT NOT NULL,
  "aggregate_id" TEXT NOT NULL,
  "source_system" TEXT NOT NULL DEFAULT 'VANSALES',
  "destination_system" TEXT NOT NULL DEFAULT 'ERP_EXPORT',
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 3,
  "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_attempt_at" TIMESTAMP(3),
  "processed_at" TIMESTAMP(3),
  "dead_lettered_at" TIMESTAMP(3),
  "error_code" TEXT,
  "error_message" TEXT,
  "idempotency_key" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "integration_outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "integration_outbox_events_idempotency_key_key"
  ON "public"."integration_outbox_events"("idempotency_key");
CREATE INDEX IF NOT EXISTS "integration_outbox_events_status_next_attempt_at_idx"
  ON "public"."integration_outbox_events"("status", "next_attempt_at");
CREATE INDEX IF NOT EXISTS "integration_outbox_events_event_type_aggregate_id_idx"
  ON "public"."integration_outbox_events"("event_type", "aggregate_id");
CREATE INDEX IF NOT EXISTS "integration_outbox_events_destination_system_status_idx"
  ON "public"."integration_outbox_events"("destination_system", "status");
CREATE INDEX IF NOT EXISTS "integration_outbox_events_dead_lettered_at_idx"
  ON "public"."integration_outbox_events"("dead_lettered_at");

CREATE TABLE IF NOT EXISTS "public"."erp_mappings" (
  "id" TEXT NOT NULL,
  "mapping_type" TEXT NOT NULL,
  "internal_id" TEXT,
  "internal_code" TEXT,
  "external_code" TEXT NOT NULL,
  "external_name" TEXT,
  "destination_system" TEXT NOT NULL DEFAULT 'ERP_EXPORT',
  "metadata" JSONB,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "erp_mappings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "erp_mappings_mapping_type_destination_system_internal_id_key"
  ON "public"."erp_mappings"("mapping_type", "destination_system", "internal_id");
CREATE UNIQUE INDEX IF NOT EXISTS "erp_mappings_mapping_type_destination_system_internal_code_key"
  ON "public"."erp_mappings"("mapping_type", "destination_system", "internal_code");
CREATE INDEX IF NOT EXISTS "erp_mappings_mapping_type_active_idx"
  ON "public"."erp_mappings"("mapping_type", "active");
CREATE INDEX IF NOT EXISTS "erp_mappings_destination_system_active_idx"
  ON "public"."erp_mappings"("destination_system", "active");
