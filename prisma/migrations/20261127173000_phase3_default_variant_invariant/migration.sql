ALTER TABLE "ProductVariant"
ALTER COLUMN "isDefault" DROP NOT NULL,
ALTER COLUMN "isDefault" DROP DEFAULT;

UPDATE "ProductVariant"
SET "isDefault" = NULL
WHERE "isDefault" = false;

CREATE UNIQUE INDEX "ProductVariant_productId_isDefault_key"
ON "ProductVariant"("productId", "isDefault");
