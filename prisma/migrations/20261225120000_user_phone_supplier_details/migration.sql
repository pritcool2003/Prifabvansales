-- Additive only. The forms asked for these details but there was nowhere to keep them.
ALTER TABLE "users" ADD COLUMN "phone" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "contact_person" TEXT, ADD COLUMN "trn" TEXT;
