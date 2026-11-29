"use client";

import type {
  CatalogCategory,
  CatalogMutate,
  CatalogProduct,
} from "./catalog-types";
import { ProductEditor } from "./product-editor";
import { ProductOptionManager } from "./product-option-manager";
import { VariantManager } from "./variant-manager";

export function ProductCard({
  product,
  categories,
  canManage,
  mutate,
  pending,
}: {
  product: CatalogProduct;
  categories: CatalogCategory[];
  canManage: boolean;
  mutate: CatalogMutate;
  pending: boolean;
}) {
  const activeVariants = product.variants.filter((variant) => variant.status === "ACTIVE");

  return (
    <article className="catalog-product">
      <div className="catalog-product-head">
        <div>
          <span>{product.category?.name || "Uncategorized"} · {product.type.toLowerCase()}</span>
          <h2>{product.name}</h2>
          <span className="catalog-product-status">{product.status.toLowerCase()}</span>
        </div>
        <div className="catalog-price-summary">
          <span>Base reference · prices are set per variant</span>
          <strong>NGN {product.basePrice}</strong>
        </div>
      </div>
      {canManage ? (
        <ProductEditor
          product={product}
          categories={categories}
          mutate={mutate}
          pending={pending}
        />
      ) : null}
      <ProductOptionManager
        product={product}
        activeVariants={activeVariants}
        canManage={canManage}
        mutate={mutate}
        pending={pending}
      />
      <VariantManager
        product={product}
        canManage={canManage}
        mutate={mutate}
        pending={pending}
      />
    </article>
  );
}
