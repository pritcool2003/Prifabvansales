-- M4.1 (additive): quantity that a partially fulfilled order could not deliver is tracked, never silently dropped.
CREATE TABLE "order_backorders" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "qty_ordered" INTEGER NOT NULL,
    "qty_delivered" INTEGER NOT NULL DEFAULT 0,
    "qty_outstanding" INTEGER NOT NULL,
    "unit_price" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "child_order_id" TEXT,
    "resolution_reason" TEXT,
    "resolved_by_id" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "order_backorders_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "order_backorders_order_id_product_id_key" ON "order_backorders"("order_id", "product_id");
CREATE INDEX "order_backorders_status_idx" ON "order_backorders"("status");
ALTER TABLE "order_backorders" ADD CONSTRAINT "order_backorders_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_backorders" ADD CONSTRAINT "order_backorders_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
