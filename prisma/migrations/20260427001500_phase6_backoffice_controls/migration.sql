-- Phase 6: backoffice controls foundation.
-- Adds operational roles and a generic approval inbox for controlled exceptions.

ALTER TYPE "public"."UserRole" ADD VALUE IF NOT EXISTS 'SUPERVISOR';
ALTER TYPE "public"."UserRole" ADD VALUE IF NOT EXISTS 'WAREHOUSE';
ALTER TYPE "public"."UserRole" ADD VALUE IF NOT EXISTS 'AUDITOR';

CREATE TABLE IF NOT EXISTS "public"."backoffice_approvals" (
  "id" TEXT NOT NULL,
  "approval_no" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "target_type" TEXT NOT NULL,
  "target_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "requested_by_id" TEXT NOT NULL,
  "decided_by_id" TEXT,
  "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decided_at" TIMESTAMP(3),
  "reason" TEXT,
  "decision_notes" TEXT,
  "payload" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "backoffice_approvals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "backoffice_approvals_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "backoffice_approvals_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "backoffice_approvals_approval_no_key"
  ON "public"."backoffice_approvals"("approval_no");
CREATE INDEX IF NOT EXISTS "backoffice_approvals_type_status_idx"
  ON "public"."backoffice_approvals"("type", "status");
CREATE INDEX IF NOT EXISTS "backoffice_approvals_target_type_target_id_idx"
  ON "public"."backoffice_approvals"("target_type", "target_id");
CREATE INDEX IF NOT EXISTS "backoffice_approvals_requested_by_id_status_idx"
  ON "public"."backoffice_approvals"("requested_by_id", "status");
CREATE INDEX IF NOT EXISTS "backoffice_approvals_decided_by_id_idx"
  ON "public"."backoffice_approvals"("decided_by_id");

INSERT INTO "public"."document_series" ("type", "branch", "prefix", "next_no", "padding", "active")
SELECT 'APR', 'MAIN', 'APR-25-', 1, 5, true
WHERE NOT EXISTS (
  SELECT 1 FROM "public"."document_series"
  WHERE "type" = 'APR' AND "branch" = 'MAIN' AND "active" = true
);
