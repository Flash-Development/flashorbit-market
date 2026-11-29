import "server-only";
import { prisma } from "@/lib/db/prisma";
import { CatalogConflictError, CatalogInputError } from "@/lib/catalog/errors";
import {
  isCatalogUniqueConflict,
  priceValue,
  requireCatalogAccess,
  type CatalogClient,
  type CatalogTransaction,
} from "@/lib/catalog/shared";

type VariantInput = {
  name: string;
  sku: string;
  price: string | number;
  optionValues?: Record<string, string>;
};

async function lockProduct(tx: CatalogTransaction, workspaceId: string, productId: string) {
  await tx.$queryRaw`
    SELECT "id" FROM "Product"
    WHERE "id" = ${productId} AND "workspaceId" = ${workspaceId}
    FOR UPDATE
  `;
}

async function normalizeOptionValues(
  tx: CatalogTransaction,
  workspaceId: string,
  productId: string,
  input: Record<string, string> | undefined,
) {
  const options = await tx.productOption.findMany({
    where: { workspaceId, productId },
    orderBy: { position: "asc" },
    select: { id: true, name: true },
  });
  const values = input ?? {};
  const keys = Object.keys(values);
  if (keys.length !== options.length || options.some(({ id }) => !Object.hasOwn(values, id))) {
    if (options.length > 0) {
      throw new CatalogInputError("Provide a value for every product option.");
    }
    if (keys.length > 0) {
      throw new CatalogInputError("This product has no options to assign.");
    }
  }
  return options.map(({ id, name }) => {
    const value = values[id]?.trim();
    if (!value || value.length > 120) {
      throw new CatalogInputError(`Enter a value for ${name} (maximum 120 characters).`);
    }
    return { optionId: id, value };
  });
}

function normalizedName(name: string) {
  const value = name.trim();
  if (!value || value.length > 120) {
    throw new CatalogInputError("Variant name must be between 1 and 120 characters.");
  }
  return value;
}

function normalizedSku(sku: string) {
  const value = sku.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(value)) {
    throw new CatalogInputError("Enter a valid SKU.");
  }
  return value;
}

export async function createVariant(
  userId: string,
  workspaceId: string,
  productId: string,
  input: VariantInput,
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:manage", client);
  const name = normalizedName(input.name);
  const sku = normalizedSku(input.sku);
  try {
    return await client.$transaction(async (tx) => {
      await lockProduct(tx, workspaceId, productId);
      const product = await tx.product.findFirst({
        where: { id: productId, workspaceId, status: { not: "ARCHIVED" } },
      });
      if (!product) throw new CatalogInputError("Product not found.");
      const optionValues = await normalizeOptionValues(
        tx,
        workspaceId,
        productId,
        input.optionValues,
      );
      const variant = await tx.productVariant.create({
        data: {
          workspaceId,
          productId,
          name,
          sku,
          price: priceValue(input.price),
        },
      });
      if (optionValues.length > 0) {
        await tx.productVariantOption.createMany({
          data: optionValues.map(({ optionId, value }) => ({
            workspaceId,
            productId,
            variantId: variant.id,
            optionId,
            value,
          })),
        });
      }
      const result = await tx.productVariant.findUniqueOrThrow({
        where: { id: variant.id },
        include: { optionValues: { include: { option: true } } },
      });
      await tx.auditLog.create({
        data: {
          workspaceId,
          actorUserId: userId,
          action: "catalog.variant_created",
          targetType: "product_variant",
          targetId: variant.id,
        },
      });
      return result;
    });
  } catch (error) {
    if (isCatalogUniqueConflict(error)) {
      throw new CatalogConflictError("That variant name, SKU, or option combination already exists.");
    }
    throw error;
  }
}

export async function updateVariant(
  userId: string,
  workspaceId: string,
  productId: string,
  variantId: string,
  input: Partial<VariantInput>,
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:manage", client);
  const name = input.name === undefined ? undefined : normalizedName(input.name);
  const sku = input.sku === undefined ? undefined : normalizedSku(input.sku);
  try {
    return await client.$transaction(async (tx) => {
      await lockProduct(tx, workspaceId, productId);
      const existing = await tx.productVariant.findFirst({
        where: {
          id: variantId,
          productId,
          workspaceId,
          status: { not: "ARCHIVED" },
          product: { status: { not: "ARCHIVED" } },
        },
      });
      if (!existing) throw new CatalogInputError("Variant not found.");
      const optionValues = input.optionValues === undefined
        ? undefined
        : await normalizeOptionValues(tx, workspaceId, productId, input.optionValues);
      if (
        name === undefined &&
        sku === undefined &&
        input.price === undefined &&
        optionValues === undefined
      ) {
        throw new CatalogInputError("Provide at least one variant field to update.");
      }
      await tx.productVariant.update({
        where: { id: variantId },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(sku !== undefined ? { sku } : {}),
          ...(input.price !== undefined ? { price: priceValue(input.price) } : {}),
        },
      });
      if (optionValues !== undefined) {
        await tx.productVariantOption.deleteMany({ where: { variantId } });
        if (optionValues.length > 0) {
          await tx.productVariantOption.createMany({
            data: optionValues.map(({ optionId, value }) => ({
              workspaceId,
              productId,
              variantId,
              optionId,
              value,
            })),
          });
        }
      }
      const variant = await tx.productVariant.findUniqueOrThrow({
        where: { id: variantId },
        include: { optionValues: { include: { option: true } } },
      });
      await tx.auditLog.create({
        data: {
          workspaceId,
          actorUserId: userId,
          action: "catalog.variant_updated",
          targetType: "product_variant",
          targetId: variant.id,
        },
      });
      return variant;
    });
  } catch (error) {
    if (isCatalogUniqueConflict(error)) {
      throw new CatalogConflictError("That variant name, SKU, or option combination already exists.");
    }
    throw error;
  }
}
