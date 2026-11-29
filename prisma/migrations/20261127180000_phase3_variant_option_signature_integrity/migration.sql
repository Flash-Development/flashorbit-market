CREATE FUNCTION catalog_variant_option_signature(target_variant_id TEXT)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
    signature JSONB;
BEGIN
    SELECT jsonb_agg(
        jsonb_build_array("optionId", LOWER(BTRIM("value")))
        ORDER BY "optionId"
    )
    INTO signature
    FROM "ProductVariantOption"
    WHERE "variantId" = target_variant_id;

    RETURN signature::TEXT;
END;
$$;

CREATE FUNCTION set_catalog_variant_option_signature()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW."optionSignature" := catalog_variant_option_signature(NEW."id");
    RETURN NEW;
END;
$$;

CREATE TRIGGER "ProductVariant_derive_option_signature"
BEFORE INSERT OR UPDATE ON "ProductVariant"
FOR EACH ROW
EXECUTE FUNCTION set_catalog_variant_option_signature();

CREATE FUNCTION refresh_catalog_variant_option_signature()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        UPDATE "ProductVariant"
        SET "optionSignature" = catalog_variant_option_signature(OLD."variantId")
        WHERE "id" = OLD."variantId";
    END IF;
    IF TG_OP <> 'DELETE' THEN
        UPDATE "ProductVariant"
        SET "optionSignature" = catalog_variant_option_signature(NEW."variantId")
        WHERE "id" = NEW."variantId";
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ProductVariantOption_refresh_signature"
AFTER INSERT OR UPDATE OR DELETE ON "ProductVariantOption"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION refresh_catalog_variant_option_signature();
