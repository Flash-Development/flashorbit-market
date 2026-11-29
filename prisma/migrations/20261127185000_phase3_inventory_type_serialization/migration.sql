CREATE FUNCTION lock_physical_product_for_inventory_activity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    product_type "ProductType";
BEGIN
    SELECT product."type"
    INTO product_type
    FROM "ProductVariant" AS variant
    INNER JOIN "Product" AS product
        ON product."id" = variant."productId"
       AND product."workspaceId" = variant."workspaceId"
    WHERE variant."id" = NEW."variantId"
      AND variant."workspaceId" = NEW."workspaceId"
    FOR UPDATE OF product;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF product_type <> 'PHYSICAL' THEN
        RAISE EXCEPTION USING
            ERRCODE = '23514',
            MESSAGE = 'Inventory activity requires a physical product';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "InventoryBalance_lock_physical_product"
BEFORE INSERT OR UPDATE ON "InventoryBalance"
FOR EACH ROW
EXECUTE FUNCTION lock_physical_product_for_inventory_activity();

CREATE TRIGGER "InventoryMovement_lock_physical_product"
BEFORE INSERT OR UPDATE ON "InventoryMovement"
FOR EACH ROW
EXECUTE FUNCTION lock_physical_product_for_inventory_activity();
