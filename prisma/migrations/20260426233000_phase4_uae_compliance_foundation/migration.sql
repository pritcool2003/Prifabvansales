-- Phase 4: UAE / Dubai compliance foundation.
-- Adds print/report defaults and note approval/reference fields.

ALTER TABLE "settings_company" ADD COLUMN IF NOT EXISTS "timezone" TEXT NOT NULL DEFAULT 'Asia/Dubai';
ALTER TABLE "settings_company" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'AED';

ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "reason" TEXT;
ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "approved_by_id" TEXT;
ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3);

ALTER TABLE "debit_notes" ADD COLUMN IF NOT EXISTS "approved_by_id" TEXT;
ALTER TABLE "debit_notes" ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "credit_notes_approved_by_id_idx" ON "credit_notes"("approved_by_id");
CREATE INDEX IF NOT EXISTS "debit_notes_approved_by_id_idx" ON "debit_notes"("approved_by_id");

ALTER TABLE "credit_notes"
  ADD CONSTRAINT "credit_notes_original_invoice_id_fkey"
  FOREIGN KEY ("original_invoice_id") REFERENCES "invoices"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "credit_notes"
  ADD CONSTRAINT "credit_notes_approved_by_id_fkey"
  FOREIGN KEY ("approved_by_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "debit_notes"
  ADD CONSTRAINT "debit_notes_original_invoice_id_fkey"
  FOREIGN KEY ("original_invoice_id") REFERENCES "invoices"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "debit_notes"
  ADD CONSTRAINT "debit_notes_approved_by_id_fkey"
  FOREIGN KEY ("approved_by_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
