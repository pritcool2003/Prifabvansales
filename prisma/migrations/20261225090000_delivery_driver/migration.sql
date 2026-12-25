-- Delivery driver (2026-12-25): the Assign Deliveries page had nowhere to store the driver. Additive, nullable.
ALTER TABLE "deliveries" ADD COLUMN "driver_id" TEXT;
ALTER TABLE "deliveries" ADD COLUMN "assigned_at" TIMESTAMP(3);
CREATE INDEX "deliveries_driver_id_status_idx" ON "deliveries"("driver_id", "status");
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
