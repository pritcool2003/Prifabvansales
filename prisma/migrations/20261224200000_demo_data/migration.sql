-- Demo sample data (2026-12-24): one loaded batch at a time; every record it created is listed so it can be removed exactly,
-- or the batch can be kept (the list is cleared and the records become ordinary data). Additive only.
CREATE TABLE "demo_data_batches" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'LOADING',
    "loaded_by_id" TEXT,
    "loaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "summary" JSONB,
    "series_snapshot" JSONB,
    "error" TEXT,
    CONSTRAINT "demo_data_batches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "demo_data_batches_status_idx" ON "demo_data_batches"("status");

CREATE TABLE "demo_data_records" (
    "id" SERIAL NOT NULL,
    "batch_id" TEXT NOT NULL,
    "table_name" TEXT NOT NULL,
    "record_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "demo_data_records_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "demo_data_records_batch_id_table_name_record_id_key" ON "demo_data_records"("batch_id", "table_name", "record_id");
CREATE INDEX "demo_data_records_table_name_record_id_idx" ON "demo_data_records"("table_name", "record_id");
ALTER TABLE "demo_data_records" ADD CONSTRAINT "demo_data_records_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "demo_data_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
