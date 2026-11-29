import "server-only";
import { prisma } from "@/lib/db/prisma";
import { CatalogConflictError, CatalogInputError } from "@/lib/catalog/errors";
import {
  isCatalogUniqueConflict,
  requireCatalogAccess,
  type CatalogClient,
  type CatalogTransaction,
} from "@/lib/catalog/shared";

type OptionValueAssignment = { variantId: string; value: string };

function optionName(name: string) {
  const value = name.trim();
  if (!value || value.length > 80) {
    throw new CatalogInputError("Option name must be between 1 and 80 characters.");
  }
  return value;
}

async function lockProduct(tx: CatalogTransaction, workspaceId: string, productId: string) {
  await tx.$queryRaw`
    SELECT "id" FROM "Product"
    WHERE "id" = ${productId} AND "workspaceId" = ${workspaceId}
    FOR UPDATE
  `;
}

async function ensureUniqueOptionName(
  tx: CatalogTransaction,
  workspaceId: string,
  productId: string,
  name: string,
  exceptId?: string,
) {
  const existing = await tx.productOption.findFirst({
    where: {
      workspaceId,
      productId,
      name: { equals: name, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
  });
  if (existing) throw new CatalogConflictError("That option name already exists.");
}

export async function createProductOption(
  userId: string,
  workspaceId: string,
  productId: string,
  input: { name: string; values: OptionValueAssignment[] },
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:manage", client);
  const name = optionName(input.name);
  try {
    return await client.$transaction(async (tx) => {
      await lockProduct(tx, workspaceId, productId);
      const product = await tx.product.findFirst({
        where: { id: productId, workspaceId, status: { not: "ARCHIVED" } },
      });
      if (!product) throw new CatalogInputError("Product not found.");
      await ensureUniqueOptionName(tx, workspaceId, productId, name);
      const activeVariants = await tx.productVariant.findMany({
        where: { productId, workspaceId, status: "ACTIVE" },
        select: { id: true },
      });
      const expectedIds = new Set(activeVariants.map(({ id }) => id));
      const assignments = input.values.map(({ variantId, value }) => ({
        variantId,
        value: value.trim(),
      }));
      if (
        assignments.length !== expectedIds.size ||
        new Set(assignments.map(({ variantId }) => variantId)).size !== assignments.length ||
        assignments.some(({ variantId, value }) => !expectedIds.has(variantId) || !value || value.length > 120)
      ) {
        throw new CatalogInputError(
          "Provide one non-empty value for every active variant.",
        );
      }
      const position = await tx.productOption.count({ where: { productId, workspaceId } });
      const option = await tx.productOption.create({
        data: { workspaceId, productId, name, position },
      });
      if (assignments.length > 0) {
        await tx.productVariantOption.createMany({
          data: assignments.map(({ variantId, value }) => ({
            workspaceId,
            productId,
            variantId,
            optionId: option.id,
            value,
          })),
        });
      }
      await tx.auditLog.create({
        data: {
          workspaceId,
          actorUserId: userId,
          action: "catalog.option_created",
          targetType: "product_option",
          targetId: option.id,
        },
      });
      return option;
    });
  } catch (error) {
    if (isCatalogUniqueConflict(error)) {
      throw new CatalogConflictError(
        "That option name or variant combination already exists.",
      );
    }
    throw error;
  }
}

export async function updateProductOption(
  userId: string,
  workspaceId: string,
  productId: string,
  optionId: string,
  input: { name?: string; position?: number },
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:manage", client);
  const name = input.name === undefined ? undefined : optionName(input.name);
  if (input.position !== undefined && (!Number.isInteger(input.position) || input.position < 0)) {
    throw new CatalogInputError("Option position must be a non-negative integer.");
  }
  if (name === undefined && input.position === undefined) {
    throw new CatalogInputError("Provide an option name or position to update.");
  }
  try {
    return await client.$transaction(async (tx) => {
      await lockProduct(tx, workspaceId, productId);
      const existing = await tx.productOption.findFirst({
        where: { id: optionId, productId, workspaceId },
      });
      if (!existing) throw new CatalogInputError("Product option not found.");
      const product = await tx.product.findFirst({
        where: { id: productId, workspaceId, status: { not: "ARCHIVED" } },
      });
      if (!product) throw new CatalogInputError("Product not found.");
      if (name !== undefined) {
        await ensureUniqueOptionName(tx, workspaceId, productId, name, optionId);
      }
      const option = await tx.productOption.update({
        where: { id: optionId },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(input.position !== undefined ? { position: input.position } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId,
          actorUserId: userId,
          action: "catalog.option_updated",
          targetType: "product_option",
          targetId: option.id,
        },
      });
      return option;
    });
  } catch (error) {
    if (isCatalogUniqueConflict(error)) {
      throw new CatalogConflictError("That option name already exists.");
    }
    throw error;
  }
}

export async function deleteProductOption(
  userId: string,
  workspaceId: string,
  productId: string,
  optionId: string,
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:manage", client);
  try {
    return await client.$transaction(async (tx) => {
      await lockProduct(tx, workspaceId, productId);
      const existing = await tx.productOption.findFirst({
        where: { id: optionId, productId, workspaceId },
      });
      if (!existing) throw new CatalogInputError("Product option not found.");
      const product = await tx.product.findFirst({
        where: { id: productId, workspaceId, status: { not: "ARCHIVED" } },
      });
      if (!product) throw new CatalogInputError("Product not found.");
      await tx.productOption.delete({ where: { id: optionId } });
      await tx.auditLog.create({
        data: {
          workspaceId,
          actorUserId: userId,
          action: "catalog.option_deleted",
          targetType: "product_option",
          targetId: optionId,
        },
      });
      return { id: optionId };
    });
  } catch (error) {
    if (isCatalogUniqueConflict(error)) {
      throw new CatalogConflictError(
        "This option cannot be removed because it would create duplicate variants.",
      );
    }
    throw error;
  }
}
