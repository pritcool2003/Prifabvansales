-- M4 inventory conflict policy (additive): offline sales that would drive van stock negative are not accepted silently;
-- the pending operation is parked here for supervisor resolution (reject, or approve with a mandatory reason).
CREATE TABLE "stock_conflicts" (
    "id" TEXT NOT NULL,
    "client_request_id" TEXT NOT NULL,
    "entity" TEXT NOT NULL DEFAULT 'orders',
    "salesman_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "details" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "resolution_reason" TEXT,
    "resolved_by_id" TEXT,
    "resolved_at" TIMESTAMP(3),
    "resulting_order_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stock_conflicts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "stock_conflicts_client_request_id_salesman_id_key" ON "stock_conflicts"("client_request_id", "salesman_id");
CREATE INDEX "stock_conflicts_status_created_at_idx" ON "stock_conflicts"("status", "created_at");
