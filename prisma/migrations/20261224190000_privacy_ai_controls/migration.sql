-- UAE data rules and AI controls (2026-12-24). Additive only.
CREATE TABLE "privacy_acceptances" (
    "id" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "language" TEXT,
    "channel" TEXT,
    "ip" TEXT,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "privacy_acceptances_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "privacy_acceptances_subject_audience_version_key" ON "privacy_acceptances"("subject_type", "subject_id", "audience", "version");

CREATE TABLE "consent_records" (
    "id" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "method" TEXT NOT NULL,
    "note" TEXT,
    "recorded_by_id" TEXT,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "consent_records_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "consent_records_subject_idx" ON "consent_records"("subject_type", "subject_id", "purpose", "recorded_at");

CREATE TABLE "data_requests" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" TEXT NOT NULL,
    "requester_name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "result" JSONB,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "completed_by_id" TEXT,
    CONSTRAINT "data_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "data_requests_status_idx" ON "data_requests"("status", "received_at");

CREATE TABLE "breach_incidents" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "detected_at" TIMESTAMP(3) NOT NULL,
    "data_categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "affected_count" INTEGER,
    "risk_level" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "actions_taken" TEXT,
    "office_notified_at" TIMESTAMP(3),
    "subjects_notified_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "breach_incidents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ai_call_logs" (
    "id" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "user_id" TEXT,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "data_location" TEXT,
    "status" TEXT NOT NULL,
    "input_summary" TEXT,
    "output" JSONB,
    "error" TEXT,
    "latency_ms" INTEGER,
    "accepted" BOOLEAN,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_call_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ai_call_logs_feature_created_idx" ON "ai_call_logs"("feature", "created_at");
CREATE INDEX "ai_call_logs_created_idx" ON "ai_call_logs"("created_at");

ALTER TABLE "ai_settings" ADD COLUMN "model" TEXT;
ALTER TABLE "ai_settings" ADD COLUMN "data_location" TEXT;
ALTER TABLE "ai_settings" ADD COLUMN "transfer_basis" TEXT;
ALTER TABLE "ai_settings" ADD COLUMN "no_training_confirmed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ai_settings" ADD COLUMN "enabled_features" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ai_settings" ADD COLUMN "confirmed_by_id" TEXT;
ALTER TABLE "ai_settings" ADD COLUMN "confirmed_at" TIMESTAMP(3);

ALTER TABLE "deliveries" ADD COLUMN "signature_lat" DECIMAL(10,7);
ALTER TABLE "deliveries" ADD COLUMN "signature_lng" DECIMAL(10,7);
ALTER TABLE "deliveries" ADD COLUMN "signature_device" TEXT;
ALTER TABLE "deliveries" ADD COLUMN "signature_doc_hash" TEXT;
ALTER TABLE "ai_settings" ALTER COLUMN "provider" SET DEFAULT 'NONE';
