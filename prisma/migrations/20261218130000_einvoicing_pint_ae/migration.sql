-- Takeover 2026-12-18: UAE e-invoicing (Peppol PINT AE). Additive only.
-- Seller address data the PINT AE invoice needs (emirate code, city) and the e-invoice log's document reference.
ALTER TABLE "public"."settings_company" ADD COLUMN IF NOT EXISTS "company_emirate" TEXT NOT NULL DEFAULT 'Dubai';
ALTER TABLE "public"."settings_company" ADD COLUMN IF NOT EXISTS "company_city" TEXT;
ALTER TABLE "public"."einvoice_logs" ADD COLUMN IF NOT EXISTS "document_type" TEXT NOT NULL DEFAULT 'INVOICE';
ALTER TABLE "public"."einvoice_logs" ADD COLUMN IF NOT EXISTS "credit_note_id" TEXT;
ALTER TABLE "public"."einvoice_logs" ADD COLUMN IF NOT EXISTS "transmission_id" TEXT;
ALTER TABLE "public"."einvoice_logs" ADD COLUMN IF NOT EXISTS "validation_errors" JSONB;
ALTER TABLE "public"."einvoice_logs" ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX IF NOT EXISTS "einvoice_logs_credit_note_id_idx" ON "public"."einvoice_logs" ("credit_note_id");
-- Credit-note e-invoice logs have no sales invoice of their own: invoice_id becomes optional.
ALTER TABLE "public"."einvoice_logs" ALTER COLUMN "invoice_id" DROP NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'einvoice_logs_credit_note_id_fkey') THEN
    ALTER TABLE "public"."einvoice_logs" ADD CONSTRAINT "einvoice_logs_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "public"."credit_notes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
