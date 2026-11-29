"use client";

import { useState, type FormEvent } from "react";
import type { CatalogMutate, CatalogProduct, CatalogVariant } from "./catalog-types";

export function ProductOptionManager({
  product,
  activeVariants,
  canManage,
  mutate,
  pending,
}: {
  product: CatalogProduct;
  activeVariants: CatalogVariant[];
  canManage: boolean;
  mutate: CatalogMutate;
  pending: boolean;
}) {
  const [adding, setAdding] = useState(false);

  async function addOption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const saved = await mutate(
      `/api/catalog/products/${product.id}/options`,
      "POST",
      {
        name: data.get("name"),
        values: activeVariants.map((variant) => ({
          variantId: variant.id,
          value: data.get(`value-${variant.id}`),
        })),
      },
      "Product option created and assigned to all active variants.",
    );
    if (saved) {
      form.reset();
      setAdding(false);
    }
  }

  async function renameOption(
    event: FormEvent<HTMLFormElement>,
    optionId: string,
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get("name");
    const saved = await mutate(
      `/api/catalog/products/${product.id}/options/${optionId}`,
      "PATCH",
      { name },
      "Product option updated successfully.",
    );
    if (saved) form.reset();
  }

  async function removeOption(optionId: string, name: string) {
    if (!window.confirm(`Remove the ${name} option and its values from every variant?`)) return;
    await mutate(
      `/api/catalog/products/${product.id}/options/${optionId}`,
      "DELETE",
      undefined,
      "Product option removed successfully.",
    );
  }

  return (
    <section className="catalog-option-manager" aria-label={`${product.name} options`}>
      <div className="catalog-section-heading">
        <h3>Options</h3>
        {canManage && !adding ? (
          <button type="button" className="catalog-secondary" onClick={() => setAdding(true)}>
            Add option
          </button>
        ) : null}
      </div>
      {product.options.map((option) => (
        <div className="catalog-option-row" key={option.id}>
          {canManage ? (
            <>
              <form onSubmit={(event) => renameOption(event, option.id)}>
                <label>
                  <span className="sr-only">Option name</span>
                  <input name="name" required maxLength={80} defaultValue={option.name} />
                </label>
                <button type="submit" className="catalog-secondary" disabled={pending}>Save name</button>
              </form>
              <button
                type="button"
                className="catalog-secondary"
                disabled={pending}
                onClick={() => removeOption(option.id, option.name)}
              >
                Remove
              </button>
            </>
          ) : <strong>{option.name}</strong>}
        </div>
      ))}
      {canManage && adding ? (
        <form className="catalog-option-form" onSubmit={addOption}>
          <label><span>Option name</span><input name="name" required maxLength={80} placeholder="e.g. Color" /></label>
          {activeVariants.map((variant) => (
            <label key={variant.id}>
              <span>{variant.name} value</span>
              <input name={`value-${variant.id}`} required maxLength={120} placeholder="e.g. Blue" />
            </label>
          ))}
          {activeVariants.length === 0 ? (
            <p className="catalog-help">No active variants are available to assign.</p>
          ) : null}
          <div className="catalog-product-actions">
            <button type="submit" disabled={pending}>Add option</button>
            <button type="button" className="catalog-secondary" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
