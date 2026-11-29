import "server-only";
import { prisma } from "@/lib/db/prisma";
import { type ProductType } from "@/lib/catalog/types";
import { CatalogConflictError, CatalogInputError } from "@/lib/catalog/errors";
import {
  nameAndSlug,
  priceValue,
  requireCatalogAccess,
  type CatalogClient,
} from "@/lib/catalog/shared";
export { createProductOption, deleteProductOption, updateProductOption } from "@/lib/catalog/options";
export { createVariant, updateVariant } from "@/lib/catalog/variants";

export async function listCatalog(
  userId: string,
  workspaceId: string,
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:read", client);
  const [categories, products] = await Promise.all([
    client.category.findMany({
      where: { workspaceId, status: { not: "ARCHIVED" } },
      orderBy: { name: "asc" },
    }),
    client.product.findMany({
      where: { workspaceId, status: { not: "ARCHIVED" } },
      include: {
        category: true,
        options: { orderBy: { position: "asc" } },
        variants: {
          orderBy: { name: "asc" },
          include: {
            optionValues: {
              include: { option: true },
              orderBy: { option: { position: "asc" } },
            },
          },
        },
      },
      orderBy: { name: "asc" },
    }),
  ]);
  return { categories, products };
}

export async function createCategory(
  userId: string,
  workspaceId: string,
  input: { name: string; slug?: string; description?: string },
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:manage", client);
  const value = nameAndSlug(input.name, input.slug);
  const description = input.description?.trim();
  if (description && description.length > 500) {
    throw new CatalogInputError("Description must be 500 characters or fewer.");
  }
  try {
    return await client.$transaction(async (tx) => {
      const category = await tx.category.create({
        data: {
          workspaceId,
          name: value.name,
          slug: value.slug,
          description: description || null,
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId,
          actorUserId: userId,
          action: "catalog.category_created",
          targetType: "category",
          targetId: category.id,
        },
      });
      return category;
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      throw new CatalogConflictError("That category name or slug already exists.");
    }
    throw error;
  }
}

export async function createProduct(
  userId: string,
  workspaceId: string,
  input: {
    name: string;
    slug?: string;
    description?: string;
    basePrice: string | number;
    categoryId?: string;
    type?: ProductType;
  },
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:manage", client);
  const value = nameAndSlug(input.name, input.slug);
  const description = input.description?.trim();
  if (description && description.length > 1000) {
    throw new CatalogInputError("Description must be 1000 characters or fewer.");
  }
  if (input.categoryId) {
    const category = await client.category.findFirst({
      where: { id: input.categoryId, workspaceId, status: { not: "ARCHIVED" } },
    });
    if (!category) throw new CatalogInputError("Choose a valid category.");
  }
  try {
    return await client.$transaction(async (tx) => {
      const basePrice = priceValue(input.basePrice);
      const product = await tx.product.create({
        data: {
          workspaceId,
          categoryId: input.categoryId || null,
          type: input.type ?? "PHYSICAL",
          name: value.name,
          slug: value.slug,
          description: description || null,
          basePrice,
          currency: "NGN",
        },
      });
      const defaultVariant = await tx.productVariant.create({
        data: {
          workspaceId,
          productId: product.id,
          name: "Default",
          sku: `DEFAULT-${product.id.toUpperCase()}`,
          price: basePrice,
          isDefault: true,
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId,
          actorUserId: userId,
          action: "catalog.product_created",
          targetType: "product",
          targetId: product.id,
          metadata: { type: product.type, defaultVariantId: defaultVariant.id },
        },
      });
      return product;
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      throw new CatalogConflictError("That product name or slug already exists.");
    }
    throw error;
  }
}

export async function updateCategory(
  userId: string,
  workspaceId: string,
  categoryId: string,
  input: { name?: string; slug?: string; description?: string; status?: "ACTIVE" | "ARCHIVED" },
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:manage", client);
  const existing = await client.category.findFirst({
    where: { id: categoryId, workspaceId },
  });
  if (!existing) throw new CatalogInputError("Category not found.");
  const value = input.name || input.slug
    ? nameAndSlug(input.name || existing.name, input.slug || existing.slug)
    : null;
  const description = input.description?.trim();
  if (description && description.length > 500) {
    throw new CatalogInputError("Description must be 500 characters or fewer.");
  }
  try {
    return await client.$transaction(async (tx) => {
      const category = await tx.category.update({
        where: { id: categoryId },
        data: {
          ...(value ? { name: value.name, slug: value.slug } : {}),
          ...(input.description !== undefined ? { description: description || null } : {}),
          ...(input.status ? { status: input.status } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId,
          actorUserId: userId,
          action: "catalog.category_updated",
          targetType: "category",
          targetId: categoryId,
        },
      });
      return category;
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      throw new CatalogConflictError("That category name or slug already exists.");
    }
    throw error;
  }
}

export async function updateProduct(
  userId: string,
  workspaceId: string,
  productId: string,
  input: {
    name?: string;
    slug?: string;
    description?: string;
    basePrice?: string | number;
    categoryId?: string | null;
    type?: ProductType;
    status?: "DRAFT" | "ACTIVE" | "ARCHIVED";
  },
  client: CatalogClient = prisma,
) {
  await requireCatalogAccess(userId, workspaceId, "catalog:manage", client);
  const existing = await client.product.findFirst({
    where: { id: productId, workspaceId },
  });
  if (!existing) throw new CatalogInputError("Product not found.");
  const value = input.name || input.slug
    ? nameAndSlug(input.name || existing.name, input.slug || existing.slug)
    : null;
  const description = input.description?.trim();
  if (description && description.length > 1000) {
    throw new CatalogInputError("Description must be 1000 characters or fewer.");
  }
  if (input.categoryId) {
    const category = await client.category.findFirst({
      where: { id: input.categoryId, workspaceId, status: { not: "ARCHIVED" } },
    });
    if (!category) throw new CatalogInputError("Choose a valid category.");
  }
  try {
    return await client.$transaction(async (tx) => {
      if (input.type) {
        await tx.$queryRaw`
          SELECT "id" FROM "Product"
          WHERE "id" = ${productId} AND "workspaceId" = ${workspaceId}
          FOR UPDATE
        `;
        const current = await tx.product.findFirst({
          where: { id: productId, workspaceId },
        });
        if (!current) throw new CatalogInputError("Product not found.");
        if (input.type !== current.type) {
          const variants = await tx.productVariant.findMany({
            where: { productId, workspaceId },
            select: { id: true },
          });
          const variantIds = variants.map(({ id }) => id);
          if (variantIds.length > 0) {
            const [balanceCount, movementCount] = await Promise.all([
              tx.inventoryBalance.count({ where: { variantId: { in: variantIds } } }),
              tx.inventoryMovement.count({ where: { variantId: { in: variantIds } } }),
            ]);
            if (balanceCount > 0 || movementCount > 0) {
              throw new CatalogInputError(
                "Product type cannot change after inventory activity has been recorded.",
              );
            }
          }
        }
      }
      const product = await tx.product.update({
        where: { id: productId },
        data: {
          ...(value ? { name: value.name, slug: value.slug } : {}),
          ...(input.description !== undefined ? { description: description || null } : {}),
          ...(input.basePrice !== undefined ? { basePrice: priceValue(input.basePrice) } : {}),
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.type ? { type: input.type } : {}),
          ...(input.status ? { status: input.status } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId,
          actorUserId: userId,
          action: "catalog.product_updated",
          targetType: "product",
          targetId: productId,
          ...(input.type ? { metadata: { type: input.type } } : {}),
        },
      });
      return product;
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      throw new CatalogConflictError("That product name or slug already exists.");
    }
    throw error;
  }
}
