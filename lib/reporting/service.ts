import "server-only";
import { prisma } from "@/lib/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { requireCatalogAccess } from "@/lib/catalog/shared";
import { CatalogAuthorizationError } from "@/lib/catalog/errors";
import {
  ReportingAuthorizationError,
  ReportingInputError,
} from "@/lib/reporting/errors";
import { resolveReportingPeriod, validatePreset } from "@/lib/reporting/periods";
import type {
  DailyMovementSummary,
  InventoryReportingItem,
  InventoryReportingPage,
  MissingBalanceItem,
  MovementReportingPage,
  MovementSummary,
  MovementType,
  MovementTypeSummary,
  ReportingOverview,
  ReportingStatus,
} from "@/lib/reporting/types";

type ReportingClient = typeof prisma;
type ReportingDatabase = ReportingClient | Prisma.TransactionClient;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MISSING_BALANCE_SAMPLE_LIMIT = 20;

function authorizeReporting(
  userId: string,
  workspaceId: string,
  capability: "catalog:read" | "inventory:read",
  client: ReportingClient,
) {
  return requireCatalogAccess(userId, workspaceId, capability, client)
    .then(async (workspace) => {
      const user = await client.user.findUnique({
        where: { id: userId },
        select: { status: true },
      });
      if (!user || user.status !== "ACTIVE") {
        throw new ReportingAuthorizationError();
      }
      return workspace;
    })
    .catch((error) => {
      if (
        error instanceof CatalogAuthorizationError ||
        error instanceof ReportingAuthorizationError
      ) {
        throw new ReportingAuthorizationError();
      }
      throw error;
    });
}

function safeInteger(value: number | null | undefined, label: string) {
  if (value === null || value === undefined) return 0;
  if (!Number.isSafeInteger(value)) {
    throw new ReportingInputError(`${label} exceeds the supported integer range.`);
  }
  return value;
}

export async function getReportingOverview(
  userId: string,
  workspaceId: string,
  client: ReportingClient = prisma,
): Promise<ReportingOverview> {
  const workspace = await authorizeReporting(
    userId,
    workspaceId,
    "catalog:read",
    client,
  );
  await authorizeReporting(userId, workspaceId, "inventory:read", client);

  const activeVariantWhere = {
    workspaceId,
    status: "ACTIVE" as const,
    product: { is: { workspaceId, status: "ACTIVE" as const } },
  };
  const activePhysicalVariantWhere = {
    ...activeVariantWhere,
    product: {
      is: {
        workspaceId,
        status: "ACTIVE" as const,
        type: "PHYSICAL" as const,
      },
    },
  };
  const trackedBalanceWhere = {
    workspaceId,
    variant: { is: activePhysicalVariantWhere },
  };

  const [
    activeProducts,
    draftProducts,
    archivedProducts,
    activeVariants,
    draftVariants,
    archivedVariants,
    typeCounts,
    trackedVariants,
    totalInventory,
    missingBalanceVariants,
    missingBalanceItems,
  ] = await Promise.all([
    client.product.count({ where: { workspaceId, status: "ACTIVE" } }),
    client.product.count({ where: { workspaceId, status: "DRAFT" } }),
    client.product.count({ where: { workspaceId, status: "ARCHIVED" } }),
    client.productVariant.count({ where: activeVariantWhere }),
    client.productVariant.count({
      where: {
        workspaceId,
        status: "DRAFT",
        product: { is: { workspaceId, status: "ACTIVE" } },
      },
    }),
    client.productVariant.count({
      where: {
        workspaceId,
        status: "ARCHIVED",
        product: { is: { workspaceId, status: "ACTIVE" } },
      },
    }),
    client.product.groupBy({
      by: ["type"],
      where: { workspaceId, status: "ACTIVE" },
      _count: { _all: true },
    }),
    client.inventoryBalance.count({ where: trackedBalanceWhere }),
    client.inventoryBalance.aggregate({
      where: trackedBalanceWhere,
      _sum: { quantity: true },
    }),
    client.productVariant.count({
      where: {
        ...activePhysicalVariantWhere,
        inventoryBalance: { is: null },
      },
    }),
    client.productVariant.findMany({
      where: {
        ...activePhysicalVariantWhere,
        inventoryBalance: { is: null },
      },
      select: {
        id: true,
        sku: true,
        name: true,
        product: { select: { id: true, name: true } },
      },
      orderBy: [
        { product: { name: "asc" } },
        { name: "asc" },
        { id: "asc" },
      ],
      take: MISSING_BALANCE_SAMPLE_LIMIT,
    }),
  ]);

  const typeMap = new Map(
    typeCounts.map((row) => [row.type, row._count._all]),
  );
  const missingItems: MissingBalanceItem[] = missingBalanceItems.map((item) => ({
    variantId: item.id,
    productId: item.product.id,
    productName: item.product.name,
    variantName: item.name,
    sku: item.sku,
  }));
  const overviewPeriod = resolveReportingPeriod(workspace.timezone, "today");

  const stockHealth = await client.$queryRaw<
    Array<{
      outOfStockVariants: number;
      lowStockVariants: number;
      healthyVariants: number;
    }>
  >`
    SELECT
      COUNT(*) FILTER (WHERE balance."quantity" = 0)::int AS "outOfStockVariants",
      COUNT(*) FILTER (
        WHERE balance."quantity" > 0
          AND balance."quantity" <= balance."reorderPoint"
      )::int AS "lowStockVariants",
      COUNT(*) FILTER (
        WHERE balance."quantity" > balance."reorderPoint"
      )::int AS "healthyVariants"
    FROM "InventoryBalance" AS balance
    INNER JOIN "ProductVariant" AS variant
      ON variant."id" = balance."variantId"
     AND variant."workspaceId" = balance."workspaceId"
    INNER JOIN "Product" AS product
      ON product."id" = variant."productId"
     AND product."workspaceId" = balance."workspaceId"
    WHERE balance."workspaceId" = ${workspaceId}
      AND variant."status" = 'ACTIVE'
      AND product."status" = 'ACTIVE'
      AND product."type" = 'PHYSICAL'
  `;
  const health = stockHealth[0] ?? {
    outOfStockVariants: 0,
    lowStockVariants: 0,
    healthyVariants: 0,
  };

  return {
    catalog: {
      activeProducts,
      draftProducts,
      archivedProducts,
      activeVariants,
      draftVariants,
      archivedVariants,
      byType: {
        physical: typeMap.get("PHYSICAL") ?? 0,
        digital: typeMap.get("DIGITAL") ?? 0,
        service: typeMap.get("SERVICE") ?? 0,
      },
    },
    inventory: {
      trackedVariants,
      totalInventoryUnits: safeInteger(
        totalInventory._sum.quantity,
        "Total inventory units",
      ),
      outOfStockVariants: safeInteger(
        health.outOfStockVariants,
        "Out-of-stock variant count",
      ),
      lowStockVariants: safeInteger(
        health.lowStockVariants,
        "Low-stock variant count",
      ),
      healthyVariants: safeInteger(
        health.healthyVariants,
        "Healthy variant count",
      ),
      missingBalanceVariants,
    },
    missingBalanceItems: missingItems,
    timezone: overviewPeriod.timezone,
    timezoneFallback: overviewPeriod.timezoneFallback,
  };
}

type CursorPayload = {
  v: 1;
  workspaceId: string;
  status: ReportingStatus;
  sort: "productName_variantName_variantId";
  revision: string;
  tuple: [string, string, string];
};

function encodeCursor(payload: CursorPayload) {
  return Buffer.from(JSON.stringify(payload), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decodeCursor(
  value: string,
  workspaceId: string,
  status: ReportingStatus,
) {
  if (!value || value.length > 2048) {
    throw new ReportingInputError("Invalid inventory reporting cursor.");
  }
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - normalized.length % 4) % 4),
      "=",
    );
    const payload = JSON.parse(
      Buffer.from(padded, "base64").toString("utf8"),
    ) as Partial<CursorPayload>;
    if (
      payload.v !== 1 ||
      payload.workspaceId !== workspaceId ||
      payload.status !== status ||
      payload.sort !== "productName_variantName_variantId" ||
      typeof payload.revision !== "string" ||
      payload.revision.length > 64 ||
      !Array.isArray(payload.tuple) ||
      payload.tuple.length !== 3 ||
      payload.tuple.some((part) => typeof part !== "string")
    ) {
      throw new ReportingInputError("Invalid inventory reporting cursor.");
    }
    return {
      tuple: payload.tuple as [string, string, string],
      revision: payload.revision as string,
    };
  } catch (error) {
    if (error instanceof ReportingInputError) throw error;
    throw new ReportingInputError("Invalid inventory reporting cursor.");
  }
}

function validateLimit(value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new ReportingInputError("Limit must be a whole number.");
  }
  if (value < 1 || value > MAX_LIMIT) {
    throw new ReportingInputError(`Limit must be between 1 and ${MAX_LIMIT}.`);
  }
  return value;
}

async function getInventoryRevision(
  workspaceId: string,
  status: ReportingStatus,
  client: ReportingDatabase,
) {
  const activeVariant = {
    is: {
      workspaceId,
      status: "ACTIVE" as const,
      product: {
        is: {
          workspaceId,
          status: "ACTIVE" as const,
          type: "PHYSICAL" as const,
        },
      },
    },
  };
  const balanceWhere: Record<string, unknown> = {
    workspaceId,
    variant: activeVariant,
  };
  if (status === "out_of_stock") balanceWhere.quantity = 0;
  if (status === "low_stock") {
    balanceWhere.quantity = { gt: 0 };
  }
  if (status === "healthy") {
    balanceWhere.quantity = { gt: 0 };
  }

  const [product, variant, balance] = await Promise.all([
    client.product.aggregate({
      where: {
        workspaceId,
        status: "ACTIVE",
        type: "PHYSICAL",
      },
      _max: { updatedAt: true },
    }),
    client.productVariant.aggregate({
      where: {
        workspaceId,
        status: "ACTIVE",
        product: {
          is: {
            workspaceId,
            status: "ACTIVE",
            type: "PHYSICAL",
          },
        },
      },
      _max: { updatedAt: true },
    }),
    client.inventoryBalance.aggregate({
      where: balanceWhere as Parameters<
        typeof client.inventoryBalance.aggregate
      >[0]["where"],
      _max: { updatedAt: true },
    }),
  ]);

  const dates = [
    product._max.updatedAt,
    variant._max.updatedAt,
    balance._max.updatedAt,
  ].filter((date): date is Date => date !== null);
  const latest = dates.reduce(
    (maximum, date) => (date > maximum ? date : maximum),
    new Date(0),
  );
  return latest.toISOString();
}

async function findInventoryReportingPage(
  client: ReportingDatabase,
  workspaceId: string,
  status: ReportingStatus,
  limit: number,
  cursorTuple: [string, string, string] | null,
) {
  const cursorActive = cursorTuple !== null;
  const cursorProduct = cursorTuple?.[0] ?? "";
  const cursorVariant = cursorTuple?.[1] ?? "";
  const cursorId = cursorTuple?.[2] ?? "";
  return client.$queryRaw<
    Array<{
      variantId: string;
      productId: string;
      productName: string;
      variantName: string;
      sku: string;
      quantity: number;
      reservedQuantity: number;
      reorderPoint: number;
    }>
  >`
    SELECT
      variant."id" AS "variantId",
      product."id" AS "productId",
      product."name" AS "productName",
      variant."name" AS "variantName",
      variant."sku" AS "sku",
      balance."quantity" AS "quantity",
      balance."reservedQuantity" AS "reservedQuantity",
      balance."reorderPoint" AS "reorderPoint"
    FROM "InventoryBalance" AS balance
    INNER JOIN "ProductVariant" AS variant
      ON variant."id" = balance."variantId"
     AND variant."workspaceId" = balance."workspaceId"
    INNER JOIN "Product" AS product
      ON product."id" = variant."productId"
     AND product."workspaceId" = balance."workspaceId"
    WHERE balance."workspaceId" = ${workspaceId}
      AND variant."status" = 'ACTIVE'
      AND product."status" = 'ACTIVE'
      AND product."type" = 'PHYSICAL'
      AND (
        ${status} = 'all'
        OR (${status} = 'out_of_stock' AND balance."quantity" = 0)
        OR (
          ${status} = 'low_stock'
          AND balance."quantity" > 0
          AND balance."quantity" <= balance."reorderPoint"
        )
        OR (
          ${status} = 'healthy'
          AND balance."quantity" > balance."reorderPoint"
        )
      )
      AND (
        ${cursorActive} = false
        OR (
          product."name" > ${cursorProduct}
          OR (
            product."name" = ${cursorProduct}
            AND variant."name" > ${cursorVariant}
          )
          OR (
            product."name" = ${cursorProduct}
            AND variant."name" = ${cursorVariant}
            AND variant."id" > ${cursorId}
          )
        )
      )
    ORDER BY product."name" ASC, variant."name" ASC, variant."id" ASC
    LIMIT ${limit + 1}
  `;
}

export async function getInventoryReporting(
  userId: string,
  workspaceId: string,
  input: {
    status: ReportingStatus;
    limit?: number;
    cursor?: string;
  },
  client: ReportingClient = prisma,
): Promise<InventoryReportingPage> {
  await authorizeReporting(userId, workspaceId, "inventory:read", client);
  if (
    input.status !== "all" &&
    input.status !== "out_of_stock" &&
    input.status !== "low_stock" &&
    input.status !== "healthy"
  ) {
    throw new ReportingInputError("Choose a valid inventory reporting status.");
  }
  const limit = validateLimit(input.limit ?? DEFAULT_LIMIT);
  const cursorData = input.cursor
    ? decodeCursor(input.cursor, workspaceId, input.status)
    : null;
  const cursorTuple = cursorData?.tuple ?? null;
  if (cursorTuple) {
    const cursorVariant = await client.productVariant.findFirst({
      where: {
        id: cursorTuple[2],
        workspaceId,
        status: "ACTIVE",
        product: {
          is: {
            workspaceId,
            status: "ACTIVE",
            type: "PHYSICAL",
          },
        },
      },
      select: {
        id: true,
        name: true,
        product: { select: { name: true } },
        inventoryBalance: {
          select: { quantity: true, reorderPoint: true },
        },
      },
    });
    if (
      !cursorVariant ||
      cursorVariant.name !== cursorTuple[1] ||
      cursorVariant.product.name !== cursorTuple[0]
    ) {
      throw new ReportingInputError(
        "Inventory reporting cursor is no longer valid.",
      );
    }
    if (input.status === "out_of_stock" && cursorVariant.inventoryBalance?.quantity !== 0) {
      throw new ReportingInputError("Inventory reporting cursor is no longer valid.");
    }
    if (
      input.status === "low_stock" &&
      (
        !cursorVariant.inventoryBalance ||
        cursorVariant.inventoryBalance.quantity <= 0 ||
        cursorVariant.inventoryBalance.quantity >
          cursorVariant.inventoryBalance.reorderPoint
      )
    ) {
      throw new ReportingInputError("Inventory reporting cursor is no longer valid.");
    }
    if (
      input.status === "healthy" &&
      (
        !cursorVariant.inventoryBalance ||
        cursorVariant.inventoryBalance.quantity <=
          cursorVariant.inventoryBalance.reorderPoint
      )
    ) {
      throw new ReportingInputError("Inventory reporting cursor is no longer valid.");
    }
  }
  const [missingBalanceVariants, missingBalanceItems, summary] =
    await Promise.all([
    client.productVariant.count({
      where: {
        workspaceId,
        status: "ACTIVE",
        inventoryBalance: { is: null },
        product: {
          is: {
            workspaceId,
            status: "ACTIVE",
            type: "PHYSICAL",
          },
        },
      },
    }),
    client.productVariant.findMany({
      where: {
        workspaceId,
        status: "ACTIVE",
        inventoryBalance: { is: null },
        product: {
          is: {
            workspaceId,
            status: "ACTIVE",
            type: "PHYSICAL",
          },
        },
      },
      select: {
        id: true,
        sku: true,
        name: true,
        product: { select: { id: true, name: true } },
      },
      orderBy: [
        { product: { name: "asc" } },
        { name: "asc" },
        { id: "asc" },
      ],
      take: MISSING_BALANCE_SAMPLE_LIMIT,
    }),
    client.$queryRaw<
      Array<{ matchedVariants: number; totalInventoryUnits: number | string }>
    >`
      SELECT
        COUNT(*)::int AS "matchedVariants",
        COALESCE(SUM(balance."quantity"), 0)::int8 AS "totalInventoryUnits"
      FROM "InventoryBalance" AS balance
      INNER JOIN "ProductVariant" AS variant
        ON variant."id" = balance."variantId"
       AND variant."workspaceId" = balance."workspaceId"
      INNER JOIN "Product" AS product
        ON product."id" = variant."productId"
       AND product."workspaceId" = balance."workspaceId"
      WHERE balance."workspaceId" = ${workspaceId}
        AND variant."status" = 'ACTIVE'
        AND product."status" = 'ACTIVE'
        AND product."type" = 'PHYSICAL'
        AND (
          ${input.status} = 'all'
          OR (${input.status} = 'out_of_stock' AND balance."quantity" = 0)
          OR (
            ${input.status} = 'low_stock'
            AND balance."quantity" > 0
            AND balance."quantity" <= balance."reorderPoint"
          )
          OR (
            ${input.status} = 'healthy'
            AND balance."quantity" > balance."reorderPoint"
          )
        )
    `,
  ]);

  const snapshotPage = await client.$transaction(
    async (tx) => {
      const revisionBefore = await getInventoryRevision(
        workspaceId,
        input.status,
        tx,
      );
      if (cursorData && revisionBefore !== cursorData.revision) {
        throw new ReportingInputError(
          "Inventory reporting cursor is no longer valid.",
        );
      }
      const pageRows = await findInventoryReportingPage(
        tx,
        workspaceId,
        input.status,
        limit,
        cursorTuple,
      );
      const revisionAfter = await getInventoryRevision(
        workspaceId,
        input.status,
        tx,
      );
      if (revisionBefore !== revisionAfter) {
        throw new ReportingInputError(
          "Inventory reporting data changed while the page was loaded.",
        );
      }
      return { pageRows, revision: revisionAfter };
    },
    { isolationLevel: "RepeatableRead" },
  );
  const pageRows = snapshotPage.pageRows;

  const summaryRow = summary[0] ?? {
    matchedVariants: 0,
    totalInventoryUnits: 0,
  };
  const hasMore = pageRows.length > limit;
  const page = pageRows.slice(0, limit);
  const items: InventoryReportingItem[] = page.map((row) => {
    let status: InventoryReportingItem["status"];
    if (row.quantity === 0) status = "OUT_OF_STOCK";
    else if (row.quantity <= row.reorderPoint) status = "LOW_STOCK";
    else status = "HEALTHY";
    return {
      variantId: row.variantId,
      productId: row.productId,
      productName: row.productName,
      variantName: row.variantName,
      sku: row.sku,
      quantity: safeInteger(row.quantity, "Inventory quantity"),
      reservedQuantity: safeInteger(
        row.reservedQuantity,
        "Reserved inventory quantity",
      ),
      reorderPoint: safeInteger(row.reorderPoint, "Reorder point"),
      status,
    };
  });

  let nextCursor: string | null = null;
  if (hasMore && page.length > 0) {
    const last = page[page.length - 1];
    nextCursor = encodeCursor({
      v: 1,
      workspaceId,
      status: input.status,
      sort: "productName_variantName_variantId",
      revision: snapshotPage.revision,
      tuple: [
        last.productName,
        last.variantName,
        last.variantId,
      ],
    });
  }

  return {
    items,
    limit,
    nextCursor,
    hasMore,
    summary: {
      matchedVariants: safeInteger(
        summaryRow.matchedVariants,
        "Matched inventory variant count",
      ),
      totalInventoryUnits: safeInteger(
        Number(summaryRow.totalInventoryUnits),
        "Total inventory units",
      ),
    },
    integrity: {
      missingBalanceVariants,
      missingBalanceItems: missingBalanceItems.map((item) => ({
        variantId: item.id,
        productId: item.product.id,
        productName: item.product.name,
        variantName: item.name,
        sku: item.sku,
      })),
    },
  };
}

export async function getMovementReporting(
  userId: string,
  workspaceId: string,
  presetValue: unknown,
  client: ReportingClient = prisma,
  now = new Date(),
): Promise<MovementReportingPage> {
  const workspace = await authorizeReporting(
    userId,
    workspaceId,
    "inventory:read",
    client,
  );
  const preset = validatePreset(presetValue);
  const period = resolveReportingPeriod(workspace.timezone, preset, now);

  const [summaryRows, typeRows, rows] = await Promise.all([
    client.$queryRaw<
      Array<{
        movementCount: number;
        quantityAdded: number | string;
        quantityRemoved: number | string;
        netQuantityChange: number | string;
        initialMovementCount: number;
        initialQuantityAdded: number | string;
      }>
    >`
      SELECT
        COUNT(*)::int AS "movementCount",
        COALESCE(SUM(CASE WHEN movement."delta" > 0 THEN movement."delta" ELSE 0 END), 0)::int8 AS "quantityAdded",
        COALESCE(SUM(CASE WHEN movement."delta" < 0 THEN -movement."delta" ELSE 0 END), 0)::int8 AS "quantityRemoved",
        COALESCE(SUM(movement."delta"), 0)::int8 AS "netQuantityChange",
        COUNT(*) FILTER (WHERE movement."type" = 'INITIAL')::int AS "initialMovementCount",
        COALESCE(SUM(CASE WHEN movement."type" = 'INITIAL' AND movement."delta" > 0 THEN movement."delta" ELSE 0 END), 0)::int8 AS "initialQuantityAdded"
      FROM "InventoryMovement" AS movement
      INNER JOIN "ProductVariant" AS variant
        ON variant."id" = movement."variantId"
       AND variant."workspaceId" = movement."workspaceId"
      INNER JOIN "Product" AS product
        ON product."id" = variant."productId"
       AND product."workspaceId" = movement."workspaceId"
      WHERE movement."workspaceId" = ${workspaceId}
        AND movement."createdAt" >= ${period.from}
        AND movement."createdAt" < ${period.toExclusive}
        AND variant."status" = 'ACTIVE'
        AND product."status" = 'ACTIVE'
        AND product."type" = 'PHYSICAL'
    `,
    client.$queryRaw<
      Array<{
        type: MovementType;
        movementCount: number;
        quantityAdded: number | string;
        quantityRemoved: number | string;
        netQuantityChange: number | string;
      }>
    >`
      SELECT
        movement."type" AS "type",
        COUNT(*)::int AS "movementCount",
        COALESCE(SUM(CASE WHEN movement."delta" > 0 THEN movement."delta" ELSE 0 END), 0)::int8 AS "quantityAdded",
        COALESCE(SUM(CASE WHEN movement."delta" < 0 THEN -movement."delta" ELSE 0 END), 0)::int8 AS "quantityRemoved",
        COALESCE(SUM(movement."delta"), 0)::int8 AS "netQuantityChange"
      FROM "InventoryMovement" AS movement
      INNER JOIN "ProductVariant" AS variant
        ON variant."id" = movement."variantId"
       AND variant."workspaceId" = movement."workspaceId"
      INNER JOIN "Product" AS product
        ON product."id" = variant."productId"
       AND product."workspaceId" = movement."workspaceId"
      WHERE movement."workspaceId" = ${workspaceId}
        AND movement."createdAt" >= ${period.from}
        AND movement."createdAt" < ${period.toExclusive}
        AND variant."status" = 'ACTIVE'
        AND product."status" = 'ACTIVE'
        AND product."type" = 'PHYSICAL'
      GROUP BY movement."type"
      ORDER BY movement."type" ASC
    `,
    client.$queryRaw<
      Array<{
        date: Date;
        movementCount: number;
        quantityAdded: number | string;
        quantityRemoved: number | string;
        netQuantityChange: number | string;
      }>
    >`
      SELECT
        (movement."createdAt" AT TIME ZONE ${period.timezone})::date AS "date",
        COUNT(*)::int AS "movementCount",
        COALESCE(SUM(CASE WHEN movement."delta" > 0 THEN movement."delta" ELSE 0 END), 0)::int8 AS "quantityAdded",
        COALESCE(SUM(CASE WHEN movement."delta" < 0 THEN -movement."delta" ELSE 0 END), 0)::int8 AS "quantityRemoved",
        COALESCE(SUM(movement."delta"), 0)::int8 AS "netQuantityChange"
      FROM "InventoryMovement" AS movement
      INNER JOIN "ProductVariant" AS variant
        ON variant."id" = movement."variantId"
       AND variant."workspaceId" = movement."workspaceId"
      INNER JOIN "Product" AS product
        ON product."id" = variant."productId"
       AND product."workspaceId" = movement."workspaceId"
      WHERE movement."workspaceId" = ${workspaceId}
        AND movement."createdAt" >= ${period.from}
        AND movement."createdAt" < ${period.toExclusive}
        AND variant."status" = 'ACTIVE'
        AND product."status" = 'ACTIVE'
        AND product."type" = 'PHYSICAL'
      GROUP BY 1
      ORDER BY 1 ASC
    `,
  ]);

  const summaryRow = summaryRows[0];
  const summary: MovementSummary = {
    movementCount: safeInteger(summaryRow?.movementCount, "Movement count"),
    quantityAdded: safeInteger(
      Number(summaryRow?.quantityAdded ?? 0),
      "Movement quantity added",
    ),
    quantityRemoved: safeInteger(
      Number(summaryRow?.quantityRemoved ?? 0),
      "Movement quantity removed",
    ),
    netQuantityChange: safeInteger(
      Number(summaryRow?.netQuantityChange ?? 0),
      "Movement net quantity change",
    ),
    initialMovementCount: safeInteger(
      summaryRow?.initialMovementCount,
      "Initial movement count",
    ),
    initialQuantityAdded: safeInteger(
      Number(summaryRow?.initialQuantityAdded ?? 0),
      "Initial quantity added",
    ),
  };

  const byType: MovementTypeSummary[] = typeRows.map((row) => {
    const quantityAdded = safeInteger(
      Number(row.quantityAdded),
      `${row.type} quantity added`,
    );
    const quantityRemoved = safeInteger(
      Number(row.quantityRemoved),
      `${row.type} quantity removed`,
    );
    const netQuantityChange = safeInteger(
      Number(row.netQuantityChange),
      `${row.type} net quantity change`,
    );
    return {
      type: row.type,
      movementCount: safeInteger(row.movementCount, `${row.type} movement count`),
      quantityAdded,
      quantityRemoved,
      netQuantityChange,
    };
  });

  const rowMap = new Map(
    rows.map((row) => {
      const date = row.date instanceof Date
        ? `${row.date.getUTCFullYear()}-${String(row.date.getUTCMonth() + 1).padStart(2, "0")}-${String(row.date.getUTCDate()).padStart(2, "0")}`
        : String(row.date).slice(0, 10);
      return [date, row];
    }),
  );
  const daily: DailyMovementSummary[] = period.dates.map((date) => {
    const row = rowMap.get(date);
    if (!row) {
      return {
        date,
        movementCount: 0,
        quantityAdded: 0,
        quantityRemoved: 0,
        netQuantityChange: 0,
      };
    }
    return {
      date,
      movementCount: safeInteger(Number(row.movementCount), "Daily movement count"),
      quantityAdded: safeInteger(Number(row.quantityAdded), "Daily quantity added"),
      quantityRemoved: safeInteger(Number(row.quantityRemoved), "Daily quantity removed"),
      netQuantityChange: safeInteger(
        Number(row.netQuantityChange),
        "Daily net quantity change",
      ),
    };
  });

  return {
    period: {
      preset,
      timezone: period.timezone,
      timezoneFallback: period.timezoneFallback,
      from: period.from.toISOString(),
      toExclusive: period.toExclusive.toISOString(),
    },
    summary,
    byType,
    daily,
  };
}
