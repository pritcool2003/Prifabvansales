-- Monotonic ledger position used for reconciliation windows (clock independent). Adds a serial column; existing rows are numbered.
ALTER TABLE "public"."stock_ledger" ADD COLUMN "seq" SERIAL;
CREATE INDEX "stock_ledger_seq_idx" ON "public"."stock_ledger"("seq");
ALTER TABLE "public"."stock_reconciliations" ADD COLUMN "period_end_seq" INTEGER;
