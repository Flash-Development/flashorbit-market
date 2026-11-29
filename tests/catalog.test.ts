import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import { testClient } from "./test-client";
import { createWorkspace } from "../lib/workspaces/service";
import {
  createCategory,
  createProduct,
  createProductOption,
  createVariant,
  deleteProductOption,
  listCatalog,
  updateProduct,
  updateProductOption,
  updateVariant,
} from "../lib/catalog/service";
import {
  CatalogAuthorizationError,
  CatalogConflictError,
  CatalogInputError,
} from "../lib/catalog/errors";

test("catalog creates categories products variants within a workspace", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `catalog-owner-${suffix}`,
    email: `catalog-owner-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Catalog Store ${suffix}`, slug: `catalog-${suffix}` },
    prisma,
  );

  const category = await createCategory(
    principal.userId,
    workspace.id,
    { name: "Beverages", slug: `beverages-${suffix}` },
    prisma,
  );
  const product = await createProduct(
    principal.userId,
    workspace.id,
    {
      name: "Orange Drink",
      slug: `orange-drink-${suffix}`,
      basePrice: "2500.50",
      categoryId: category.id,
    },
    prisma,
  );
  const variant = await createVariant(
    principal.userId,
    workspace.id,
    product.id,
    { name: "Large", sku: `OD-${suffix.toUpperCase()}`, price: "3000" },
    prisma,
  );
  const catalog = await listCatalog(principal.userId, workspace.id, prisma);

  assert.equal(catalog.categories.length, 1);
  assert.equal(catalog.products.length, 1);
  assert.equal(catalog.products[0]?.type, "PHYSICAL");
  assert.equal(catalog.products[0]?.variants.length, 2);
  assert.equal(catalog.products[0]?.variants.find(({ id }) => id === variant.id)?.id, variant.id);
  const defaultVariant = catalog.products[0]?.variants.find(({ isDefault }) => isDefault);
  assert.ok(defaultVariant);
  assert.equal(defaultVariant.name, "Default");
  assert.equal(catalog.products[0]?.variants.filter(({ isDefault }) => isDefault).length, 1);
  assert.equal(defaultVariant.price.toString(), "2500.5");
  await assert.rejects(
    prisma.productVariant.update({
      where: { id: variant.id },
      data: { isDefault: true },
    }),
    (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "P2002",
  );
  assert.equal(catalog.products[0]?.category?.id, category.id);

  const colorOption = await prisma.productOption.create({
    data: {
      workspaceId: workspace.id,
      productId: product.id,
      name: "Color",
    },
  });
  await prisma.productVariantOption.create({
    data: {
      workspaceId: workspace.id,
      productId: product.id,
      variantId: defaultVariant.id,
      optionId: colorOption.id,
      value: "Orange",
    },
  });
  await prisma.productVariantOption.create({
    data: {
      workspaceId: workspace.id,
      productId: product.id,
      variantId: variant.id,
      optionId: colorOption.id,
      value: "Blue",
    },
  });
  await prisma.productVariant.update({
    where: { id: variant.id },
    data: { optionSignature: "client-controlled-signature" },
  });
  const signedVariant = await prisma.productVariant.findUniqueOrThrow({
    where: { id: variant.id },
  });
  assert.deepEqual(JSON.parse(signedVariant.optionSignature ?? "null"), [[colorOption.id, "blue"]]);
  await assert.rejects(
    createVariant(
      principal.userId,
      workspace.id,
      product.id,
      {
        name: "Blue Duplicate",
        sku: `ODE-${suffix.toUpperCase()}`,
        price: "3000",
        optionValues: { [colorOption.id]: "blue" },
      },
      prisma,
    ),
    /option combination already exists/,
  );
  await assert.rejects(
    prisma.$transaction(async (tx) => {
      const duplicateVariant = await tx.productVariant.create({
        data: {
          workspaceId: workspace.id,
          productId: product.id,
          name: "Large Blue Duplicate",
          sku: `ODB-${suffix.toUpperCase()}`,
          price: "3000",
        },
      });
      await tx.productVariantOption.create({
        data: {
          workspaceId: workspace.id,
          productId: product.id,
          variantId: duplicateVariant.id,
          optionId: colorOption.id,
          value: "BLUE",
        },
      });
    }),
    (error: unknown) =>
      error instanceof Error &&
      (error.message === "UniqueConstraintViolation" ||
        ("code" in error && error.code === "P2002")),
  );
  await assert.rejects(
    prisma.productVariantOption.create({
      data: {
        workspaceId: workspace.id,
        productId: product.id,
        variantId: variant.id,
        optionId: colorOption.id,
        value: "Azure",
      },
    }),
    (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "P2002",
  );
  await assert.rejects(
    prisma.productVariant.update({
      where: { id: defaultVariant.id },
      data: { isDefault: null },
    }),
    /Product must have exactly one default variant/,
  );
  await assert.rejects(
    prisma.productVariant.delete({ where: { id: defaultVariant.id } }),
    /Product must have exactly one default variant/,
  );
  await assert.rejects(
    prisma.$transaction((tx) =>
      tx.product.create({
        data: {
          workspaceId: workspace.id,
          name: "Missing Default",
          slug: `missing-default-${suffix}`,
          basePrice: "100",
        },
      }),
    ),
    /Product must have exactly one default variant/,
  );
  assert.equal(
    (await prisma.productVariant.findUnique({ where: { id: defaultVariant.id } }))?.isDefault,
    true,
  );
  await prisma.$transaction(async (tx) => {
    await tx.productVariant.update({
      where: { id: defaultVariant.id },
      data: { isDefault: null },
    });
    await tx.productVariant.update({
      where: { id: variant.id },
      data: { isDefault: true },
    });
  });
  assert.equal(
    await prisma.productVariant.count({
      where: { productId: product.id, isDefault: true },
    }),
    1,
  );

  const audit = await prisma.auditLog.findMany({ where: { workspaceId: workspace.id } });
  assert.deepEqual(
    audit.map((entry) => entry.action).filter((action) => action.startsWith("catalog.")).sort(),
    [
      "catalog.category_created",
      "catalog.product_created",
      "catalog.variant_created",
    ],
  );
  await prisma.workspace.delete({ where: { id: workspace.id } });
});

test("catalog rejects cross-workspace and invalid mutations", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const owner = {
    userId: `catalog-owner-a-${suffix}`,
    email: `catalog-owner-a-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    owner,
    { name: `Catalog A ${suffix}`, slug: `catalog-a-${suffix}` },
    prisma,
  );
  const category = await createCategory(
    owner.userId,
    workspace.id,
    { name: "Groceries", slug: `groceries-${suffix}` },
    prisma,
  );

  await assert.rejects(
    createCategory(
      `catalog-other-${suffix}`,
      workspace.id,
      { name: "Other", slug: `other-${suffix}` },
      prisma,
    ),
    CatalogAuthorizationError,
  );
  await assert.rejects(
    createProduct(
      owner.userId,
      workspace.id,
      { name: "Invalid Price", slug: `invalid-${suffix}`, basePrice: "-10" },
      prisma,
    ),
    CatalogInputError,
  );
  await assert.rejects(
    createCategory(
      owner.userId,
      workspace.id,
      { name: "Groceries", slug: `different-${suffix}` },
      prisma,
    ),
    CatalogConflictError,
  );

  const rice = await createProduct(
    owner.userId,
    workspace.id,
    {
      name: "Rice",
      slug: `rice-${suffix}`,
      basePrice: "12000",
      categoryId: category.id,
    },
    prisma,
  );
  await updateProduct(
    owner.userId,
    workspace.id,
    rice.id,
    { status: "ACTIVE", basePrice: "12500" },
    prisma,
  );
  const editedRice = await prisma.product.findUniqueOrThrow({
    where: { id: rice.id },
    include: { variants: true },
  });
  assert.equal(editedRice.basePrice.toString(), "12500");
  assert.equal(editedRice.variants[0]?.price.toString(), "12000");
  await prisma.workspace.delete({ where: { id: workspace.id } });
});

test("catalog serializes duplicate option combinations for optioned products", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `catalog-race-${suffix}`,
    email: `catalog-race-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Catalog Race ${suffix}`, slug: `catalog-race-${suffix}` },
    prisma,
  );
  const product = await createProduct(
    principal.userId,
    workspace.id,
    { name: "Configured Product", slug: `configured-product-${suffix}`, basePrice: "100" },
    prisma,
  );
  const option = await prisma.productOption.create({
    data: { workspaceId: workspace.id, productId: product.id, name: "Size" },
  });
  const defaultVariant = await prisma.productVariant.findFirstOrThrow({
    where: { workspaceId: workspace.id, productId: product.id, isDefault: true },
  });
  await prisma.productVariantOption.create({
    data: {
      workspaceId: workspace.id,
      productId: product.id,
      variantId: defaultVariant.id,
      optionId: option.id,
      value: "Standard",
    },
  });

  const results = await Promise.all([
    createVariant(
      principal.userId,
      workspace.id,
      product.id,
      {
        name: "First Medium",
        sku: `RACE-A-${suffix.toUpperCase()}`,
        price: "100",
        optionValues: { [option.id]: "Medium" },
      },
      prisma,
    ),
    createVariant(
      principal.userId,
      workspace.id,
      product.id,
      {
        name: "Second Medium",
        sku: `RACE-B-${suffix.toUpperCase()}`,
        price: "100",
        optionValues: { [option.id]: "medium" },
      },
      prisma,
    ),
  ].map((promise) => promise.then(
    (value) => ({ status: "fulfilled" as const, value }),
    (reason: unknown) => ({ status: "rejected" as const, reason }),
  )));
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  const rejected = results.find(({ status }) => status === "rejected");
  assert.ok(rejected && rejected.status === "rejected");
  assert.match(String(rejected.reason), /option combination already exists/);

  await prisma.workspace.delete({ where: { id: workspace.id } });
});

test("variant option rows cannot reference another product or workspace", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const firstOwner = {
    userId: `catalog-option-a-${suffix}`,
    email: `catalog-option-a-${suffix}@flash-orbit.test`,
  };
  const secondOwner = {
    userId: `catalog-option-b-${suffix}`,
    email: `catalog-option-b-${suffix}@flash-orbit.test`,
  };
  const firstWorkspace = await createWorkspace(
    firstOwner,
    { name: `Catalog Option A ${suffix}`, slug: `catalog-option-a-${suffix}` },
    prisma,
  );
  const secondWorkspace = await createWorkspace(
    secondOwner,
    { name: `Catalog Option B ${suffix}`, slug: `catalog-option-b-${suffix}` },
    prisma,
  );
  const firstProduct = await createProduct(
    firstOwner.userId,
    firstWorkspace.id,
    { name: "First Product", slug: `first-product-${suffix}`, basePrice: "100" },
    prisma,
  );
  const secondProduct = await createProduct(
    secondOwner.userId,
    secondWorkspace.id,
    { name: "Second Product", slug: `second-product-${suffix}`, basePrice: "100" },
    prisma,
  );
  const firstOption = await prisma.productOption.create({
    data: { workspaceId: firstWorkspace.id, productId: firstProduct.id, name: "Color" },
  });
  const secondOption = await prisma.productOption.create({
    data: { workspaceId: secondWorkspace.id, productId: secondProduct.id, name: "Color" },
  });
  const firstVariant = await prisma.productVariant.findFirstOrThrow({
    where: { productId: firstProduct.id, workspaceId: firstWorkspace.id },
  });
  const secondVariant = await prisma.productVariant.findFirstOrThrow({
    where: { productId: secondProduct.id, workspaceId: secondWorkspace.id },
  });

  await assert.rejects(
    prisma.productVariantOption.create({
      data: {
        workspaceId: firstWorkspace.id,
        productId: firstProduct.id,
        variantId: secondVariant.id,
        optionId: firstOption.id,
        value: "Blue",
      },
    }),
    (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "P2003",
  );
  await assert.rejects(
    prisma.productVariantOption.create({
      data: {
        workspaceId: firstWorkspace.id,
        productId: firstProduct.id,
        variantId: firstVariant.id,
        optionId: secondOption.id,
        value: "Blue",
      },
    }),
    (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "P2003",
  );

  await prisma.product.delete({ where: { id: firstProduct.id } });
  assert.equal(await prisma.productVariant.count({ where: { productId: firstProduct.id } }), 0);
  assert.equal(await prisma.productOption.count({ where: { productId: firstProduct.id } }), 0);

  await prisma.workspace.deleteMany({
    where: { id: { in: [firstWorkspace.id, secondWorkspace.id] } },
  });
});

test("catalog option setup maps active variants transactionally and supports variant editing", async (context) => {
  const prisma = testClient();
  context.after(() => prisma.$disconnect());
  const suffix = crypto.randomUUID().slice(0, 8);
  const principal = {
    userId: `catalog-operations-${suffix}`,
    email: `catalog-operations-${suffix}@flash-orbit.test`,
  };
  const workspace = await createWorkspace(
    principal,
    { name: `Catalog Operations ${suffix}`, slug: `catalog-operations-${suffix}` },
    prisma,
  );
  const product = await createProduct(
    principal.userId,
    workspace.id,
    {
      name: "Everyday Shirt",
      slug: `everyday-shirt-${suffix}`,
      basePrice: "1000",
      type: "PHYSICAL",
    },
    prisma,
  );
  const small = await createVariant(
    principal.userId,
    workspace.id,
    product.id,
    { name: "Small", sku: `SHIRT-S-${suffix.toUpperCase()}`, price: "1100" },
    prisma,
  );
  const archived = await createVariant(
    principal.userId,
    workspace.id,
    product.id,
    { name: "Legacy", sku: `SHIRT-L-${suffix.toUpperCase()}`, price: "900" },
    prisma,
  );
  const draft = await createVariant(
    principal.userId,
    workspace.id,
    product.id,
    { name: "Prelaunch", sku: `SHIRT-D-${suffix.toUpperCase()}`, price: "950" },
    prisma,
  );
  await prisma.productVariant.update({
    where: { id: archived.id },
    data: { status: "ARCHIVED" },
  });
  await prisma.productVariant.update({
    where: { id: draft.id },
    data: { status: "DRAFT" },
  });
  const defaultVariant = await prisma.productVariant.findFirstOrThrow({
    where: { productId: product.id, workspaceId: workspace.id, isDefault: true },
  });

  await assert.rejects(
    createProductOption(
      principal.userId,
      workspace.id,
      product.id,
      { name: "Size", values: [{ variantId: defaultVariant.id, value: "Medium" }] },
      prisma,
    ),
    CatalogInputError,
  );

  const size = await createProductOption(
    principal.userId,
    workspace.id,
    product.id,
    {
      name: "Size",
      values: [
        { variantId: defaultVariant.id, value: "Medium" },
        { variantId: small.id, value: "Small" },
      ],
    },
    prisma,
  );
  assert.equal(
    await prisma.productVariantOption.count({ where: { variantId: archived.id } }),
    0,
  );
  assert.equal(
    await prisma.productVariantOption.count({ where: { variantId: draft.id } }),
    0,
  );
  await assert.rejects(
    createVariant(
      principal.userId,
      workspace.id,
      product.id,
      { name: "Large", sku: `SHIRT-XL-${suffix.toUpperCase()}`, price: "1300" },
      prisma,
    ),
    CatalogInputError,
  );
  const large = await createVariant(
    principal.userId,
    workspace.id,
    product.id,
    {
      name: "Large",
      sku: `SHIRT-XL-${suffix.toUpperCase()}`,
      price: "1300",
      optionValues: { [size.id]: "Large" },
    },
    prisma,
  );
  await assert.rejects(
    createVariant(
      principal.userId,
      workspace.id,
      product.id,
      {
        name: "Large duplicate",
        sku: `SHIRT-XXL-${suffix.toUpperCase()}`,
        price: "1400",
        optionValues: { [size.id]: "large" },
      },
      prisma,
    ),
    CatalogConflictError,
  );
  const updated = await updateVariant(
    principal.userId,
    workspace.id,
    product.id,
    large.id,
    {
      name: "Extra Large",
      sku: `SHIRT-XXL-${suffix.toUpperCase()}`,
      price: "1450",
      optionValues: { [size.id]: "Extra Large" },
    },
    prisma,
  );
  assert.equal(updated.name, "Extra Large");
  assert.equal(updated.price.toString(), "1450");
  assert.equal(updated.optionValues[0]?.value, "Extra Large");

  const color = await createProductOption(
    principal.userId,
    workspace.id,
    product.id,
    {
      name: "Color",
      values: [
        { variantId: defaultVariant.id, value: "Black" },
        { variantId: small.id, value: "Blue" },
        { variantId: large.id, value: "Green" },
      ],
    },
    prisma,
  );
  const renamed = await updateProductOption(
    principal.userId,
    workspace.id,
    product.id,
    color.id,
    { name: "Colour" },
    prisma,
  );
  assert.equal(renamed.name, "Colour");
  await deleteProductOption(
    principal.userId,
    workspace.id,
    product.id,
    color.id,
    prisma,
  );
  assert.equal(
    await prisma.productVariantOption.count({ where: { optionId: color.id } }),
    0,
  );
  const fabric = await createProductOption(
    principal.userId,
    workspace.id,
    product.id,
    {
      name: "Fabric",
      values: [
        { variantId: defaultVariant.id, value: "Cotton" },
        { variantId: small.id, value: "Cotton" },
        { variantId: large.id, value: "Cotton" },
      ],
    },
    prisma,
  );
  await assert.rejects(
    deleteProductOption(
      principal.userId,
      workspace.id,
      product.id,
      size.id,
      prisma,
    ),
    CatalogConflictError,
  );
  assert.equal(await prisma.productOption.count({ where: { id: size.id } }), 1);
  await deleteProductOption(
    principal.userId,
    workspace.id,
    product.id,
    fabric.id,
    prisma,
  );
  const catalog = await listCatalog(principal.userId, workspace.id, prisma);
  assert.equal(catalog.products[0]?.options.length, 1);
  assert.equal(catalog.products[0]?.variants.find(({ id }) => id === large.id)?.optionValues.length, 1);
  const auditActions = await prisma.auditLog.findMany({
    where: { workspaceId: workspace.id, action: { startsWith: "catalog.option_" } },
    select: { action: true },
  });
  assert.deepEqual(
    auditActions.map(({ action }) => action).sort(),
    [
      "catalog.option_created",
      "catalog.option_created",
      "catalog.option_created",
      "catalog.option_deleted",
      "catalog.option_deleted",
      "catalog.option_updated",
    ],
  );
  await updateProduct(
    principal.userId,
    workspace.id,
    product.id,
    { status: "ARCHIVED" },
    prisma,
  );
  assert.equal((await listCatalog(principal.userId, workspace.id, prisma)).products.length, 0);
  await prisma.workspace.delete({ where: { id: workspace.id } });
});
