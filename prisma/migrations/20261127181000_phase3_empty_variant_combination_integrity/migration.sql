CREATE FUNCTION assert_unique_empty_variant_combination(target_product_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM 1
    FROM "Product"
    WHERE "id" = target_product_id
    FOR UPDATE;

    IF (
        SELECT COUNT(*)
        FROM "ProductVariant" AS variant
        WHERE variant."productId" = target_product_id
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

CREATE FUNCTION validate_empty_variant_combination()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM assert_unique_empty_variant_combination(OLD."productId");
    END IF;
    IF TG_OP <> 'DELETE' THEN
        PERFORM assert_unique_empty_variant_combination(NEW."productId");
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ProductVariant_validate_empty_combination"
AFTER INSERT OR UPDATE OR DELETE ON "ProductVariant"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION validate_empty_variant_combination();

CREATE CONSTRAINT TRIGGER "ProductVariantOption_validate_empty_combination"
AFTER INSERT OR UPDATE OR DELETE ON "ProductVariantOption"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION validate_empty_variant_combination();
