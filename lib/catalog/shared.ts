import "server-only";
import { prisma } from "@/lib/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { roleCan, type Capability } from "@/lib/authz/permissions";
import { normalizeCatalogSlug } from "@/lib/catalog/slugs";
import {
  CatalogAuthorizationError,
  CatalogInputError,
} from "@/lib/catalog/errors";

export type CatalogClient = typeof prisma;
export type CatalogTransaction = Prisma.TransactionClient;

export async function requireCatalogAccess(
  userId: string,
  workspaceId: string,
  capability: Capability,
  client: CatalogClient | CatalogTransaction,
) {
  const membership = await client.membership.findFirst({
    where: { userId, workspaceId, status: "ACTIVE" },
  });
  if (!membership || !roleCan(membership.role, capability)) {
    throw new CatalogAuthorizationError();
  }
  const workspace = await client.workspace.findFirst({
    where: { id: workspaceId, status: "ACTIVE" },
  });
  if (!workspace) throw new CatalogAuthorizationError();
  return workspace;
}

export function nameAndSlug(name: string, slug?: string) {
  const cleanName = name.trim();
  if (cleanName.length < 2 || cleanName.length > 120) {
    throw new CatalogInputError("Name must be between 2 and 120 characters.");
  }
  const normalizedSlug = normalizeCatalogSlug(slug?.trim() || cleanName);
  if (!normalizedSlug) throw new CatalogInputError("Enter a valid catalog slug.");
  return { name: cleanName, slug: normalizedSlug };
}

export function priceValue(value: string | number) {
  const normalized = typeof value === "number" ? String(value) : value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(normalized)) {
    throw new CatalogInputError("Enter a valid price with up to 2 decimals.");
  }
  const price = Number(normalized);
  if (!Number.isFinite(price) || price < 0 || price > 9999999999.99) {
    throw new CatalogInputError("Price is outside the supported range.");
  }
  return normalized;
}

export function isCatalogUniqueConflict(error: unknown) {
  if (!(error instanceof Error)) return false;
  if ("code" in error && error.code === "P2002") return true;
  const cause = error.cause;
  if (typeof cause !== "object" || cause === null || !("originalCode" in cause)) {
    return false;
  }
  if (cause.originalCode !== "23505" || !("constraint" in cause)) return false;
  const constraint = cause.constraint;
  return (
    typeof constraint === "object" &&
    constraint !== null &&
    "index" in constraint &&
    constraint.index === "ProductVariant_productId_optionSignature_key"
  );
}
