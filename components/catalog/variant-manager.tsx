"use client";

import { useState, type FormEvent } from "react";
import type {
  CatalogMutate,
  CatalogProduct,
  CatalogVariant,
} from "./catalog-types";

export function VariantManager({
  product,
  canManage,
  mutate,
  pending,
}: {
  product: CatalogProduct;
  canManage: boolean;
  mutate: CatalogMutate;
  pending: boolean;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);

  function optionValueMap(variant?: CatalogVariant) {
    return Object.fromEntries(
      product.options.map((option) => [
        option.id,
        variant?.optionValues.find((item) => item.optionId === option.id)?.value ?? "",
      ]),
    );
  }

  async function saveVariant(
    event: FormEvent<HTMLFormElement>,
    variant?: CatalogVariant,
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const payload: Record<string, unknown> = {
      name: data.get("name"),
      sku: data.get("sku"),
      price: data.get("price"),
    };
    if (product.options.length > 0) {
      payload.optionValues = Object.fromEntries(
        product.options.map((option) => [
          option.id,
          data.get(`option-${option.id}`),
        ]),
      );
    }
    const url = variant
      ? `/api/catalog/products/${product.id}/variants/${variant.id}`
      : `/api/catalog/products/${product.id}/variants`;
    const saved = await mutate(
      url,
      variant ? "PATCH" : "POST",
      payload,
      variant ? "Variant updated successfully." : "Variant created successfully.",
    );
    if (saved) {
      if (variant) setEditingId(null);
      else form.reset();
    }
  }

  function fields(variant?: CatalogVariant) {
    const values = optionValueMap(variant);
    return (
      <>
        <label><span>Variant name</span><input name="name" required maxLength={120} defaultValue={variant?.name} /></label>
        <label><span>SKU</span><input name="sku" required maxLength={64} defaultValue={variant?.sku} /></label>
        <label><span>Price (NGN)</span><input name="price" required inputMode="decimal" defaultValue={variant?.price} /></label>
        {product.options.map((option) => (
          <label key={option.id}>
            <span>{option.name}</span>
            <input
              name={`option-${option.id}`}
              required
              maxLength={120}
              defaultValue={values[option.id]}
            />
          </label>
        ))}
      </>
    );
  }

  return (
    <section className="catalog-variant-manager" aria-label={`${product.name} variants`}>
      <h3>Variants</h3>
      <div className="catalog-variant-list">
        {product.variants.map((variant) => {
          const isEditing = editingId === variant.id;
          return (
            <article className="catalog-variant" key={variant.id}>
              {isEditing ? (
                <form className="catalog-edit-form" onSubmit={(event) => saveVariant(event, variant)}>
                  {fields(variant)}
                  <div className="catalog-product-actions">
                    <button type="submit" disabled={pending}>Save variant</button>
                    <button type="button" className="catalog-secondary" onClick={() => setEditingId(null)}>Cancel</button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="catalog-variant-summary">
                    <div>
                      <strong>{variant.name}</strong>
                      {variant.isDefault ? <span className="catalog-default-badge">Default</span> : null}
                      <span>{variant.sku}</span>
                      {variant.optionValues.length > 0 ? (
                        <span>{variant.optionValues.map(({ option, value }) => `${option.name}: ${value}`).join(" · ")}</span>
                      ) : null}
                    </div>
                    <strong>NGN {variant.price}</strong>
                  </div>
                  {canManage
                    ? variant.status !== "ARCHIVED"
                      ? (
                          <button
                            type="button"
                            className="catalog-secondary"
                            disabled={pending}
                            onClick={() => setEditingId(variant.id)}
                          >
                            Edit variant
                          </button>
                        )
                      : <span className="catalog-help">Archived</span>
                    : null}
                </>
              )}
            </article>
          );
        })}
      </div>
      {canManage ? (
        <form className="catalog-edit-form catalog-new-variant" onSubmit={(event) => saveVariant(event)}>
          <h4>Add variant</h4>
          {fields()}
          <button type="submit" disabled={pending}>Add variant</button>
        </form>
      ) : null}
    </section>
  );
}
