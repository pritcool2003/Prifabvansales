-- Prepared 2026-11-06 from `prisma migrate diff` (migrations-built DB -> schema.prisma). NOT part of prisma/migrations. NOT applied anywhere.
-- DO NOT RUN without approval: each statement drops data or tightens a constraint.
-- Review each against the real database before deciding.
DROP INDEX "public"."credit_notes_approved_by_id_idx";
DROP INDEX "public"."debit_notes_approved_by_id_idx";
ALTER TABLE "public"."credit_note_lines" ALTER COLUMN "qty" SET NOT NULL,
ALTER COLUMN "qty" SET DEFAULT 0;
ALTER TABLE "public"."debit_note_lines" ALTER COLUMN "qty" SET NOT NULL,
ALTER COLUMN "qty" SET DEFAULT 0;
ALTER TABLE "public"."debit_notes" DROP COLUMN "vat_breakdown_json",
ALTER COLUMN "date" SET DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "place_of_supply_emirate" SET DEFAULT 'Dubai';
