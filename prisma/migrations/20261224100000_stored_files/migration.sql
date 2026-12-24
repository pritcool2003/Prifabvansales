-- Launch readiness (group A), 2026-12-24: record who uploaded each file served by GET /api/files/:filename, so downloads can be
-- limited to the uploader and back-office roles. Additive only; files uploaded before this migration have no row and stay
-- readable by back-office roles (see server/index.js, file route).
CREATE TABLE IF NOT EXISTS "public"."stored_files" (
    "filename" TEXT NOT NULL,
    "uploaded_by_id" TEXT,
    "purpose" TEXT,
    "mime_type" TEXT,
    "size_bytes" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("filename")
);
CREATE INDEX IF NOT EXISTS "stored_files_uploaded_by_id_idx" ON "public"."stored_files" ("uploaded_by_id");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stored_files_uploaded_by_id_fkey') THEN
    ALTER TABLE "public"."stored_files" ADD CONSTRAINT "stored_files_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
