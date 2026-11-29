CREATE OR REPLACE FUNCTION assert_unique_empty_variant_combination(target_product_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM 1
    FROM "Product"
    WHERE "id" = target_product_id
    FOR UPDATE;

    IF EXISTS (
        SELECT 1
        FROM "ProductOption"
        WHERE "productId" = target_product_id
    ) AND (
        SELECT COUNT(*)
        FROM "ProductVariant" AS variant
        WHERE variant."productId" = target_product_id
          AND variant."status" <> 'ARCHIVED'
          AND NOT EXISTS (
              SELECT 1
              FROM "ProductVariantOption" AS option_value
              WHERE option_value."variantId" = variant."id"
          )
    ) > 1 THEN
        RAISE EXCEPTION USING
            ERRCODE = '23505',
            CONSTRAINT = 'ProductVariant_productId_optionSignature_key',
            MESSAGE = 'duplicate empty variant option combination';
    END IF;
END;
$$;
