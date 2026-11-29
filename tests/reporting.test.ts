import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import { testClient } from "./test-client";
import { createWorkspace } from "../lib/workspaces/service";
import { createProduct, createVariant, updateProduct } from "../lib/catalog/service";
import { adjustInventory } from "../lib/inventory/service";
import {
  getInventoryReporting,
  getMovementReporting,
  getReportingOverview,
} from "../lib/reporting/service";
import { resolveReportingPeriod } from "../lib/reporting/periods";
import { ReportingAuthorizationError, ReportingInputError } from "../lib/reporting/errors";

test("reporting overview aggregates catalog, stock health, and missing balances", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `reporting-owner-${suffix}`,
    email: `reporting-owner-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Reporting Store ${suffix}`, slug: `reporting-${suffix}` },
    prisma,
  );

  const physical = await createProduct(
    principal.userId,
    workspace.id,
    {
      name: "Tracked Rice",
      slug: `tracked-rice-${suffix}`,
      basePrice: "100",
      type: "PHYSICAL",
    },
    prisma,
  );
  const physicalVariant = await prisma.productVariant.findFirstOrThrow({
    where: { workspaceId: workspace.id, productId: physical.id },
  });
  await updateProduct(principal.userId, workspace.id, physical.id, { status: "ACTIVE" }, prisma);
  await adjustInventory(
    principal.userId,
    workspace.id,
    physicalVariant.id,
    { delta: 5, reorderPoint: 5 },
    prisma,
  );

  const missing = await createProduct(
    principal.userId,
    workspace.id,
    {
      name: "Missing Balance",
      slug: `missing-balance-${suffix}`,
      basePrice: "100",
      type: "PHYSICAL",
    },
    prisma,
  );
  const missingVariant = await prisma.productVariant.findFirstOrThrow({
    where: { workspaceId: workspace.id, productId: missing.id },
  });
  await updateProduct(principal.userId, workspace.id, missing.id, { status: "ACTIVE" }, prisma);

  const digital = await createProduct(
    principal.userId,
    workspace.id,
    {
      name: "Digital Guide",
      slug: `digital-${suffix}`,
      basePrice: "100",
      type: "DIGITAL",
    },
    prisma,
  );
  await updateProduct(principal.userId, workspace.id, digital.id, { status: "ACTIVE" }, prisma);
  const service = await createProduct(
    principal.userId,
    workspace.id,
    {
      name: "Consultation",
      slug: `consultation-${suffix}`,
      basePrice: "100",
      type: "SERVICE",
    },
    prisma,
  );
  await updateProduct(principal.userId, workspace.id, service.id, { status: "ACTIVE" }, prisma);

  const overview = await getReportingOverview(
    principal.userId,
    workspace.id,
    prisma,
  );
  assert.equal(overview.catalog.activeProducts, 4);
  assert.equal(overview.catalog.byType.physical, 2);
  assert.equal(overview.catalog.byType.digital, 1);
  assert.equal(overview.catalog.byType.service, 1);
  assert.equal(overview.inventory.trackedVariants, 1);
  assert.equal(overview.inventory.totalInventoryUnits, 5);
  assert.equal(overview.inventory.lowStockVariants, 1);
  assert.equal(overview.inventory.missingBalanceVariants, 1);
  assert.equal(overview.missingBalanceItems[0]?.variantId, missingVariant.id);

  await prisma.workspace.delete({ where: { id: workspace.id } });
});

test("reporting inventory report uses cursor ordering and full-result summaries", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `reporting-cursor-${suffix}`,
    email: `reporting-cursor-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Reporting Cursor ${suffix}`, slug: `reporting-cursor-${suffix}` },
    prisma,
  );
  const product = await createProduct(
    principal.userId,
    workspace.id,
    { name: "Cursor Product", slug: `cursor-product-${suffix}`, basePrice: "100" },
    prisma,
  );
  await updateProduct(principal.userId, workspace.id, product.id, { status: "ACTIVE" }, prisma);
  const variants = [];
  for (let index = 1; index <= 3; index += 1) {
    const variant = await createVariant(
      principal.userId,
      workspace.id,
      product.id,
      {
        name: `Variant ${String(index).padStart(2, "0")}`,
        sku: `CURSOR-${suffix}-${index}`,
        price: "100",
      },
      prisma,
    );
    await adjustInventory(
      principal.userId,
      workspace.id,
      variant.id,
      { delta: index, reorderPoint: 2 },
      prisma,
    );
    variants.push(variant);
  }

  const first = await getInventoryReporting(
    principal.userId,
    workspace.id,
    { status: "all", limit: 2 },
    prisma,
  );
  assert.equal(first.items.length, 2);
  assert.equal(first.summary.matchedVariants, 3);
  assert.equal(first.summary.totalInventoryUnits, 6);
  assert.equal(first.hasMore, true);
  assert.ok(first.nextCursor);

  const second = await getInventoryReporting(
    principal.userId,
    workspace.id,
    { status: "all", limit: 2, cursor: first.nextCursor ?? undefined },
    prisma,
  );
  assert.equal(second.items.length, 1);
  assert.equal(second.summary.matchedVariants, 3);
  assert.equal(second.summary.totalInventoryUnits, 6);
  assert.equal(second.hasMore, false);

  await prisma.productVariant.update({
    where: { id: variants[1].id },
    data: { name: "Renamed Variant" },
  });
  await assert.rejects(
    getInventoryReporting(
      principal.userId,
      workspace.id,
      { status: "all", limit: 2, cursor: first.nextCursor ?? undefined },
      prisma,
    ),
    ReportingInputError,
  );

  await assert.rejects(
    getInventoryReporting(
      principal.userId,
      workspace.id,
      { status: "all", limit: 2, cursor: "invalid-cursor" },
      prisma,
    ),
    ReportingInputError,
  );
  await assert.rejects(
    getInventoryReporting(
      principal.userId,
      workspace.id,
      { status: "all", limit: 101 },
      prisma,
    ),
    ReportingInputError,
  );

  await prisma.workspace.delete({ where: { id: workspace.id } });
});

test("movement reporting aggregates periods, types, and zero-filled daily buckets", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `reporting-movement-${suffix}`,
    email: `reporting-movement-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Reporting Movement ${suffix}`, slug: `reporting-movement-${suffix}` },
    prisma,
  );
  const product = await createProduct(
    principal.userId,
    workspace.id,
    { name: "Movement Rice", slug: `movement-rice-${suffix}`, basePrice: "100" },
    prisma,
  );
  await updateProduct(principal.userId, workspace.id, product.id, { status: "ACTIVE" }, prisma);
  const variant = await prisma.productVariant.findFirstOrThrow({
    where: { workspaceId: workspace.id, productId: product.id },
  });
  await adjustInventory(
    principal.userId,
    workspace.id,
    variant.id,
    { delta: 10, reason: "Opening stock" },
    prisma,
  );
  await adjustInventory(
    principal.userId,
    workspace.id,
    variant.id,
    { delta: -3, reason: "Outbound" },
    prisma,
  );

  const report = await getMovementReporting(
    principal.userId,
    workspace.id,
    "7d",
    prisma,
  );
  assert.equal(report.summary.movementCount, 2);
  assert.equal(report.summary.quantityAdded, 10);
  assert.equal(report.summary.quantityRemoved, 3);
  assert.equal(report.summary.netQuantityChange, 7);
  assert.equal(report.summary.initialMovementCount, 1);
  assert.equal(report.summary.initialQuantityAdded, 10);
  assert.equal(report.daily.length, 7);
  assert.equal(
    report.daily.reduce((count, day) => count + day.movementCount, 0),
    2,
  );
  assert.ok(report.byType.some((row) => row.type === "INITIAL"));
  assert.ok(report.byType.some((row) => row.type === "ADJUSTMENT"));

  await updateProduct(
    principal.userId,
    workspace.id,
    product.id,
    { status: "ARCHIVED" },
    prisma,
  );
  const archivedReport = await getMovementReporting(
    principal.userId,
    workspace.id,
    "7d",
    prisma,
  );
  assert.equal(archivedReport.summary.movementCount, 0);
  assert.equal(archivedReport.summary.quantityAdded, 0);
  assert.equal(archivedReport.summary.quantityRemoved, 0);

  await prisma.workspace.delete({ where: { id: workspace.id } });
});

test("reporting periods and invalid timezones are observable", () => {
  const period = resolveReportingPeriod(
    "Africa/Lagos",
    "30d",
    new Date("2026-03-31T12:00:00.000Z"),
  );
  assert.equal(period.dates.length, 30);
  assert.equal(period.dates[0], "2026-03-02");
  assert.equal(period.dates[29], "2026-03-31");
  assert.ok(period.from < period.toExclusive);

  const fallback = resolveReportingPeriod(
    "Not/AZone",
    "today",
    new Date("2026-03-31T12:00:00.000Z"),
  );
  assert.equal(fallback.timezone, "UTC");
  assert.equal(fallback.timezoneFallback, true);

  const skippedMidnight = resolveReportingPeriod(
    "America/Santiago",
    "today",
    new Date("2026-09-06T12:00:00.000Z"),
  );
  assert.equal(skippedMidnight.timezone, "America/Santiago");
  assert.equal(skippedMidnight.timezoneFallback, false);
  assert.ok(skippedMidnight.from < skippedMidnight.toExclusive);
});

test("reporting rejects unauthorized and cross-workspace reads", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const owner = {
    userId: `reporting-owner-auth-${suffix}`,
    email: `reporting-owner-auth-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    owner,
    { name: `Reporting Auth ${suffix}`, slug: `reporting-auth-${suffix}` },
    prisma,
  );
  await assert.rejects(
    getReportingOverview(`unknown-user-${suffix}`, workspace.id, prisma),
    ReportingAuthorizationError,
  );
  await assert.rejects(
    getMovementReporting(
      `unknown-user-${suffix}`,
      workspace.id,
      "today",
      prisma,
    ),
    ReportingAuthorizationError,
  );
  await prisma.user.update({
    where: { id: owner.userId },
    data: { status: "SUSPENDED" },
  });
  await assert.rejects(
    getReportingOverview(owner.userId, workspace.id, prisma),
    ReportingAuthorizationError,
  );
  await prisma.workspace.delete({ where: { id: workspace.id } });
});
