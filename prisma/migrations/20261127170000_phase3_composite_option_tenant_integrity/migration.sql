CREATE UNIQUE INDEX "Product_workspaceId_id_key"
ON "Product"("workspaceId", "id");

CREATE UNIQUE INDEX "ProductVariant_workspaceId_productId_id_key"
ON "ProductVariant"("workspaceId", "productId", "id");

CREATE UNIQUE INDEX "ProductOption_workspaceId_productId_id_key"
ON "ProductOption"("workspaceId", "productId", "id");

ALTER TABLE "ProductVariant"
DROP CONSTRAINT "ProductVariant_productId_fkey";

ALTER TABLE "ProductVariant"
ADD CONSTRAINT "ProductVariant_workspaceId_productId_fkey"
FOREIGN KEY ("workspaceId", "productId")
REFERENCES "Product"("workspaceId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductOption"
DROP CONSTRAINT "ProductOption_productId_fkey";

ALTER TABLE "ProductOption"
ADD CONSTRAINT "ProductOption_workspaceId_productId_fkey"
FOREIGN KEY ("workspaceId", "productId")
REFERENCES "Product"("workspaceId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductVariantOption"
DROP CONSTRAINT "ProductVariantOption_productId_fkey",
DROP CONSTRAINT "ProductVariantOption_variantId_fkey",
DROP CONSTRAINT "ProductVariantOption_optionId_fkey";

ALTER TABLE "ProductVariantOption"
ADD CONSTRAINT "ProductVariantOption_workspaceId_productId_fkey"
FOREIGN KEY ("workspaceId", "productId")
REFERENCES "Product"("workspaceId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductVariantOption"
ADD CONSTRAINT "ProductVariantOption_workspaceId_productId_variantId_fkey"
FOREIGN KEY ("workspaceId", "productId", "variantId")
REFERENCES "ProductVariant"("workspaceId", "productId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductVariantOption"
ADD CONSTRAINT "ProductVariantOption_workspaceId_productId_optionId_fkey"
FOREIGN KEY ("workspaceId", "productId", "optionId")
REFERENCES "ProductOption"("workspaceId", "productId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;
