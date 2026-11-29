CREATE FUNCTION prevent_product_type_change_after_inventory_activity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."type" IS DISTINCT FROM OLD."type" AND (
        EXISTS (
            SELECT 1
            FROM "InventoryBalance" AS balance
            INNER JOIN "ProductVariant" AS variant
                ON variant."id" = balance."variantId"
            WHERE variant."productId" = OLD."id"
        )
        OR EXISTS (
            SELECT 1
            FROM "InventoryMovement" AS movement
            INNER JOIN "ProductVariant" AS variant
                ON variant."id" = movement."variantId"
            WHERE variant."productId" = OLD."id"
        )
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = '23514',
            MESSAGE = 'Product type cannot change after inventory activity has been recorded';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "Product_prevent_type_change_after_inventory_activity"
BEFORE UPDATE OF "type" ON "Product"
FOR EACH ROW
EXECUTE FUNCTION prevent_product_type_change_after_inventory_activity();
