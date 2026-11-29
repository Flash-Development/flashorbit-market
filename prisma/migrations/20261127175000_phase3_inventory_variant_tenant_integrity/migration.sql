CREATE UNIQUE INDEX "ProductVariant_workspaceId_id_key"
ON "ProductVariant"("workspaceId", "id");

ALTER TABLE "InventoryBalance"
DROP CONSTRAINT "InventoryBalance_variantId_fkey";

ALTER TABLE "InventoryBalance"
ADD CONSTRAINT "InventoryBalance_workspaceId_variantId_fkey"
FOREIGN KEY ("workspaceId", "variantId")
REFERENCES "ProductVariant"("workspaceId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "InventoryMovement"
DROP CONSTRAINT "InventoryMovement_variantId_fkey";

ALTER TABLE "InventoryMovement"
ADD CONSTRAINT "InventoryMovement_workspaceId_variantId_fkey"
FOREIGN KEY ("workspaceId", "variantId")
REFERENCES "ProductVariant"("workspaceId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;
