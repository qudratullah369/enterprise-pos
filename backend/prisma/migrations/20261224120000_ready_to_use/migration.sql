-- AlterTable
ALTER TABLE "users" ADD COLUMN "passwordChangedAt" TIMESTAMP(3);
ALTER TABLE "sales" ADD COLUMN "clientRef" TEXT;
ALTER TABLE "sale_payments" ADD COLUMN "cashRegisterId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "sales_clientRef_key" ON "sales"("clientRef");
CREATE INDEX "sale_payments_cashRegisterId_idx" ON "sale_payments"("cashRegisterId");

-- AddForeignKey
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_cashRegisterId_fkey"
  FOREIGN KEY ("cashRegisterId") REFERENCES "cash_registers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Stock can never go below zero
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_quantity_check" CHECK ("quantity" >= 0);

-- Older rows stored the money handed over; store the money kept (without change)
UPDATE "sale_payments" p SET "amount" = p."amount" - s."changeAmount"
FROM "sales" s WHERE p."saleId" = s."id" AND p."amount" > 0 AND s."changeAmount" > 0;

-- Link older payments to the drawer session they were taken in
UPDATE "sale_payments" p SET "cashRegisterId" = r."id"
FROM "sales" s, "cash_registers" r
WHERE p."saleId" = s."id" AND s."status" <> 'VOIDED'
  AND r."userId" = s."cashierId" AND r."branchId" = s."branchId"
  AND p."createdAt" >= r."openedAt" AND (r."closedAt" IS NULL OR p."createdAt" <= r."closedAt");
