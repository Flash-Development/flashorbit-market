CREATE TYPE "ProductType" AS ENUM ('PHYSICAL', 'DIGITAL', 'SERVICE');

ALTER TABLE "Product"
ADD COLUMN "type" "ProductType" NOT NULL DEFAULT 'PHYSICAL';

ALTER TABLE "ProductVariant"
ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "optionSignature" TEXT;

CREATE TABLE "ProductOption" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductOption_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProductVariantOption" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductVariantOption_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductVariant_productId_optionSignature_key"
ON "ProductVariant"("productId", "optionSignature");

CREATE INDEX "ProductOption_workspaceId_productId_position_idx"
ON "ProductOption"("workspaceId", "productId", "position");

CREATE UNIQUE INDEX "ProductOption_productId_name_key"
ON "ProductOption"("productId", "name");

CREATE UNIQUE INDEX "ProductVariantOption_variantId_optionId_key"
ON "ProductVariantOption"("variantId", "optionId");

CREATE INDEX "ProductVariantOption_workspaceId_productId_idx"
ON "ProductVariantOption"("workspaceId", "productId");

ALTER TABLE "ProductOption"
ADD CONSTRAINT "ProductOption_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductOption"
ADD CONSTRAINT "ProductOption_productId_fkey"
FOREIGN KEY ("productId") REFERENCES "Product"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductVariantOption"
ADD CONSTRAINT "ProductVariantOption_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductVariantOption"
ADD CONSTRAINT "ProductVariantOption_productId_fkey"
FOREIGN KEY ("productId") REFERENCES "Product"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductVariantOption"
ADD CONSTRAINT "ProductVariantOption_variantId_fkey"
FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductVariantOption"
ADD CONSTRAINT "ProductVariantOption_optionId_fkey"
FOREIGN KEY ("optionId") REFERENCES "ProductOption"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

WITH ranked_variants AS (
    SELECT
        "id",
        ROW_NUMBER() OVER (PARTITION BY "productId" ORDER BY "createdAt", "id") AS position
    FROM "ProductVariant"
)
UPDATE "ProductVariant" AS variant
SET "isDefault" = true
FROM ranked_variants
WHERE ranked_variants."id" = variant."id"
  AND ranked_variants.position = 1;

INSERT INTO "ProductVariant" (
    "id",
    "workspaceId",
    "productId",
    "name",
    "sku",
    "price",
    "status",
    "isDefault",
    "createdAt",
    "updatedAt"
)
SELECT
    'legacy-default-' || product."id",
    product."workspaceId",
    product."id",
    'Default',
    generated_sku."sku",
    product."basePrice",
    CASE
        WHEN product."status" = 'ARCHIVED' THEN 'ARCHIVED'::"CatalogStatus"
        ELSE 'ACTIVE'::"CatalogStatus"
    END,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "Product" AS product
CROSS JOIN LATERAL (
    SELECT
        'DEFAULT-' || UPPER(product."id") ||
        CASE WHEN candidates."suffix" = 0 THEN '' ELSE '-' || candidates."suffix"::TEXT END AS "sku"
    FROM generate_series(
        0::BIGINT,
        (
            SELECT COUNT(*)
            FROM "ProductVariant" AS existing
            WHERE existing."workspaceId" = product."workspaceId"
        )
    ) AS candidates("suffix")
    WHERE NOT EXISTS (
        SELECT 1
        FROM "ProductVariant" AS existing
        WHERE existing."workspaceId" = product."workspaceId"
          AND existing."sku" =
            'DEFAULT-' || UPPER(product."id") ||
            CASE WHEN candidates."suffix" = 0 THEN '' ELSE '-' || candidates."suffix"::TEXT END
    )
    ORDER BY candidates."suffix"
    LIMIT 1
) AS generated_sku
WHERE NOT EXISTS (
    SELECT 1
    FROM "ProductVariant" AS variant
    WHERE variant."productId" = product."id"
);
