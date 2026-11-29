ALTER TABLE "ProductVariant"
ADD CONSTRAINT "ProductVariant_isDefault_true_or_null_check"
CHECK ("isDefault" IS NULL OR "isDefault" = true);

CREATE FUNCTION assert_product_has_default_variant(target_product_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "Product"
        WHERE "id" = target_product_id
    ) AND NOT EXISTS (
        SELECT 1
        FROM "ProductVariant"
        WHERE "productId" = target_product_id
          AND "isDefault" IS TRUE
    ) THEN
        RAISE EXCEPTION 'Product must have exactly one default variant'
            USING ERRCODE = '23514';
    END IF;
END;
$$;

CREATE FUNCTION enforce_product_default_variant()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM assert_product_has_default_variant(NEW."id");
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "Product_requires_default_variant"
AFTER INSERT ON "Product"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_product_default_variant();

CREATE FUNCTION enforce_variant_default_invariant()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM assert_product_has_default_variant(OLD."productId");
    END IF;
    IF TG_OP <> 'DELETE' THEN
        PERFORM assert_product_has_default_variant(NEW."productId");
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ProductVariant_requires_product_default_variant"
AFTER INSERT OR UPDATE OR DELETE ON "ProductVariant"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_variant_default_invariant();
