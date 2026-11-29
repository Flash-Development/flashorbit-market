import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import { testClient } from "./test-client";
import { createWorkspace } from "../lib/workspaces/service";
import {
  createProduct,
  createVariant,
  updateProduct,
} from "../lib/catalog/service";
import {
  adjustInventory,
  listInventory,
  listInventoryMovements,
  listInventoryVariants,
} from "../lib/inventory/service";
import { getStockStatus } from "../lib/inventory/stock-status";
import {
  InventoryAuthorizationError,
  InventoryInputError,
} from "../lib/inventory/errors";

function hasDatabaseMessage(error: unknown, expected: string) {
  if (!(error instanceof Error)) return false;
  if (error.message.includes(expected)) return true;
  const cause = error.cause;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "originalMessage" in cause &&
    cause.originalMessage === expected
  );
}

test("stock health uses zero and reorder-point boundaries", () => {
  assert.equal(getStockStatus(0, 0), "OUT_OF_STOCK");
  assert.equal(getStockStatus(0, 5), "OUT_OF_STOCK");
  assert.equal(getStockStatus(1, 5), "LOW_STOCK");
  assert.equal(getStockStatus(5, 5), "LOW_STOCK");
  assert.equal(getStockStatus(6, 5), "HEALTHY");
});

test("inventory adjustment is atomic and records append-only movements", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `inventory-owner-${suffix}`,
    email: `inventory-owner-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Inventory Store ${suffix}`, slug: `inventory-${suffix}` },
    prisma,
  );
  const product = await createProduct(
    principal.userId,
    workspace.id,
    { name: "Stocked Rice", slug: `stocked-rice-${suffix}`, basePrice: "15000" },
    prisma,
  );
  const variant = await createVariant(
    principal.userId,
    workspace.id,
    product.id,
    { name: "50kg", sku: `RICE-${suffix.toUpperCase()}`, price: "15000" },
    prisma,
  );

  const initial = await adjustInventory(
    principal.userId,
    workspace.id,
    variant.id,
    { delta: 25, reason: "Opening stock", reorderPoint: 5 },
    prisma,
  );
  assert.equal(initial.quantity, 25);
  assert.equal(initial.reorderPoint, 5);

  const outbound = await adjustInventory(
    principal.userId,
    workspace.id,
    variant.id,
    { delta: -7, reason: "Cycle adjustment" },
    prisma,
  );
  assert.equal(outbound.quantity, 18);

  await assert.rejects(
    adjustInventory(
      principal.userId,
      workspace.id,
      variant.id,
      { delta: -19, reason: "Insufficient stock" },
      prisma,
    ),
    InventoryInputError,
  );
  const balances = await listInventory(principal.userId, workspace.id, prisma);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.quantity, 18);

  const firstPage = await listInventoryMovements(
    principal.userId,
    workspace.id,
    variant.id,
    prisma,
  );
  const movements = firstPage.movements;
  assert.equal(movements.length, 2);
  assert.equal(movements[0]?.quantityBefore, 25);
  assert.equal(movements[0]?.quantityAfter, 18);
  assert.equal(firstPage.nextCursor, null);
  const audit = await prisma.auditLog.findMany({ where: { workspaceId: workspace.id } });
  assert.equal(audit.filter((entry) => entry.action === "inventory.adjusted").length, 2);

  for (let index = 0; index < 49; index += 1) {
    await adjustInventory(
      principal.userId,
      workspace.id,
      variant.id,
      { delta: 1, reason: `Pagination movement ${index + 1}` },
      prisma,
    );
  }
  const pageOne = await listInventoryMovements(
    principal.userId,
    workspace.id,
    variant.id,
    prisma,
  );
  assert.equal(pageOne.movements.length, 50);
  assert.ok(pageOne.nextCursor);
  const pageTwo = await listInventoryMovements(
    principal.userId,
    workspace.id,
    variant.id,
    prisma,
    pageOne.nextCursor,
  );
  assert.equal(pageTwo.movements.length, 1);
  assert.equal(pageTwo.nextCursor, null);
  assert.equal(
    new Set([...pageOne.movements, ...pageTwo.movements].map(({ id }) => id)).size,
    51,
  );
  const pageMovements = [...pageOne.movements, ...pageTwo.movements];
  for (let index = 0; index < pageMovements.length - 1; index += 1) {
    const current = pageMovements[index];
    const next = pageMovements[index + 1];
    assert.ok(current && next);
    assert.ok(
      current.createdAt > next.createdAt ||
      (current.createdAt.getTime() === next.createdAt.getTime() && current.id > next.id),
    );
  }
  const otherProduct = await createProduct(
    principal.userId,
    workspace.id,
    { name: "Other Stock", slug: `other-stock-${suffix}`, basePrice: "300" },
    prisma,
  );
  const otherVariant = await prisma.productVariant.findFirstOrThrow({
    where: { workspaceId: workspace.id, productId: otherProduct.id },
  });
  await assert.rejects(
    listInventoryMovements(
      principal.userId,
      workspace.id,
      otherVariant.id,
      prisma,
      pageOne.nextCursor,
    ),
    InventoryInputError,
  );
  await assert.rejects(
    listInventoryMovements(principal.userId, workspace.id, variant.id, prisma, ""),
    InventoryInputError,
  );
  await assert.rejects(
    listInventoryMovements(
      principal.userId,
      workspace.id,
      variant.id,
      prisma,
      "x".repeat(129),
    ),
    InventoryInputError,
  );
  await assert.rejects(
    listInventoryMovements(
      principal.userId,
      workspace.id,
      variant.id,
      prisma,
      "unknown-movement-id",
    ),
    InventoryInputError,
  );

  await prisma.workspace.delete({ where: { id: workspace.id } });
});

test("inventory rejects non-physical products and protects recorded history from type changes", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `inventory-digital-${suffix}`,
    email: `inventory-digital-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Inventory Type ${suffix}`, slug: `inventory-type-${suffix}` },
    prisma,
  );
  const digital = await createProduct(
    principal.userId,
    workspace.id,
    {
      name: "Digital Guide",
      slug: `digital-guide-${suffix}`,
      basePrice: "500",
      type: "DIGITAL",
    },
    prisma,
  );
  const digitalVariant = await prisma.productVariant.findFirstOrThrow({
    where: { productId: digital.id, workspaceId: workspace.id },
  });

  await assert.rejects(
    adjustInventory(
      principal.userId,
      workspace.id,
      digitalVariant.id,
      { delta: 1 },
      prisma,
    ),
    InventoryInputError,
  );
  assert.equal((await listInventory(principal.userId, workspace.id, prisma)).length, 0);
  assert.equal((await listInventoryVariants(principal.userId, workspace.id, prisma)).length, 0);
  await assert.rejects(
    listInventoryMovements(principal.userId, workspace.id, digitalVariant.id, prisma),
    InventoryInputError,
  );
  await assert.rejects(
    prisma.inventoryBalance.create({
      data: {
        workspaceId: workspace.id,
        variantId: digitalVariant.id,
        updatedAt: new Date(),
      },
    }),
    (error: unknown) =>
      hasDatabaseMessage(error, "Inventory activity requires a physical product"),
  );
  await assert.rejects(
    prisma.inventoryMovement.create({
      data: {
        workspaceId: workspace.id,
        variantId: digitalVariant.id,
        type: "INBOUND",
        delta: 1,
        quantityBefore: 0,
        quantityAfter: 1,
        createdBy: principal.userId,
      },
    }),
    (error: unknown) =>
      hasDatabaseMessage(error, "Inventory activity requires a physical product"),
  );

  const service = await createProduct(
    principal.userId,
    workspace.id,
    {
      name: "Consultation",
      slug: `consultation-${suffix}`,
      basePrice: "2000",
      type: "SERVICE",
    },
    prisma,
  );
  const physicalService = await updateProduct(
    principal.userId,
    workspace.id,
    service.id,
    { type: "PHYSICAL" },
    prisma,
  );
  assert.equal(physicalService.type, "PHYSICAL");

  const physical = await createProduct(
    principal.userId,
    workspace.id,
    {
      name: "Physical Notebook",
      slug: `physical-notebook-${suffix}`,
      basePrice: "1200",
    },
    prisma,
  );
  const physicalVariant = await prisma.productVariant.findFirstOrThrow({
    where: { productId: physical.id, workspaceId: workspace.id },
  });
  await adjustInventory(
    principal.userId,
    workspace.id,
    physicalVariant.id,
    { delta: 3 },
    prisma,
  );
  await assert.rejects(
    prisma.product.update({
      where: { id: physical.id },
      data: { type: "SERVICE" },
    }),
    (error: unknown) =>
      hasDatabaseMessage(
        error,
        "Product type cannot change after inventory activity has been recorded",
      ),
  );
  await assert.rejects(
    updateProduct(
      principal.userId,
      workspace.id,
      physical.id,
      { type: "SERVICE" },
      prisma,
    ),
    /Product type cannot change after inventory activity has been recorded/,
  );
  await prisma.workspace.delete({ where: { id: workspace.id } });
});

test("inventory insertion and product type changes serialize at the database layer", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `inventory-race-${suffix}`,
    email: `inventory-race-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Inventory Race ${suffix}`, slug: `inventory-race-${suffix}` },
    prisma,
  );
  const product = await createProduct(
    principal.userId,
    workspace.id,
    { name: "Race Product", slug: `race-product-${suffix}`, basePrice: "100" },
    prisma,
  );
  const variant = await prisma.productVariant.findFirstOrThrow({
    where: { workspaceId: workspace.id, productId: product.id },
  });

  const results = await Promise.all([
    prisma.product.update({
      where: { id: product.id },
      data: { type: "SERVICE" },
    }),
    prisma.inventoryBalance.create({
      data: {
        workspaceId: workspace.id,
        variantId: variant.id,
        updatedAt: new Date(),
      },
    }),
  ].map((promise) => promise.then(
    (value) => ({ status: "fulfilled" as const, value }),
    (reason: unknown) => ({ status: "rejected" as const, reason }),
  )));
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(results.filter(({ status }) => status === "rejected").length, 1);
  const [savedProduct, balance] = await Promise.all([
    prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    prisma.inventoryBalance.findUnique({ where: { variantId: variant.id } }),
  ]);
  assert.equal(savedProduct.type === "PHYSICAL", Boolean(balance));

  await prisma.workspace.delete({ where: { id: workspace.id } });
});

test("inventory denies cross-tenant adjustment and invalid quantities", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `inventory-owner-a-${suffix}`,
    email: `inventory-owner-a-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Inventory A ${suffix}`, slug: `inventory-a-${suffix}` },
    prisma,
  );
  const product = await createProduct(
    principal.userId,
    workspace.id,
    { name: "Soap", slug: `soap-${suffix}`, basePrice: "900" },
    prisma,
  );
  const variant = await createVariant(
    principal.userId,
    workspace.id,
    product.id,
    { name: "Pack", sku: `SOAP-${suffix.toUpperCase()}`, price: "900" },
    prisma,
  );
  const otherOwner = {
    userId: `inventory-owner-b-${suffix}`,
    email: `inventory-owner-b-${suffix}@flash-orbit.test`,
  };
  const otherWorkspace = await createWorkspace(
    otherOwner,
    { name: `Inventory B ${suffix}`, slug: `inventory-b-${suffix}` },
    prisma,
  );

  await assert.rejects(
    adjustInventory(
      `inventory-other-${suffix}`,
      workspace.id,
      variant.id,
      { delta: 10 },
      prisma,
    ),
    InventoryAuthorizationError,
  );
  await assert.rejects(
    listInventoryMovements(
      `inventory-other-${suffix}`,
      workspace.id,
      variant.id,
      prisma,
    ),
    InventoryAuthorizationError,
  );
  await assert.rejects(
    adjustInventory(
      principal.userId,
      workspace.id,
      variant.id,
      { delta: 1.5 },
      prisma,
    ),
    InventoryInputError,
  );
  await assert.rejects(
    adjustInventory(
      principal.userId,
      workspace.id,
      variant.id,
      { delta: 0 },
      prisma,
    ),
    InventoryInputError,
  );
  await assert.rejects(
    prisma.inventoryBalance.create({
      data: {
        workspaceId: otherWorkspace.id,
        variantId: variant.id,
        updatedAt: new Date(),
      },
    }),
    (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "P2003",
  );
  await assert.rejects(
    prisma.inventoryMovement.create({
      data: {
        workspaceId: otherWorkspace.id,
        variantId: variant.id,
        type: "INBOUND",
        delta: 1,
        quantityBefore: 0,
        quantityAfter: 1,
        createdBy: principal.userId,
      },
    }),
    (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "P2003",
  );
  await adjustInventory(
    principal.userId,
    workspace.id,
    variant.id,
    { delta: 1 },
    prisma,
  );
  const sourcePage = await listInventoryMovements(
    principal.userId,
    workspace.id,
    variant.id,
    prisma,
  );
  const otherProduct = await createProduct(
    otherOwner.userId,
    otherWorkspace.id,
    { name: "Other Soap", slug: `other-soap-${suffix}`, basePrice: "900" },
    prisma,
  );
  const otherVariant = await prisma.productVariant.findFirstOrThrow({
    where: { workspaceId: otherWorkspace.id, productId: otherProduct.id },
  });
  const sourceMovementId = sourcePage.movements[0]?.id;
  assert.ok(sourceMovementId);
  await assert.rejects(
    listInventoryMovements(
      otherOwner.userId,
      otherWorkspace.id,
      otherVariant.id,
      prisma,
      sourceMovementId,
    ),
    InventoryInputError,
  );

  await prisma.workspace.deleteMany({
    where: { id: { in: [workspace.id, otherWorkspace.id] } },
  });
});
