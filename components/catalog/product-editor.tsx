"use client";

import { useState, type FormEvent } from "react";
import type { CatalogCategory, CatalogMutate, CatalogProduct } from "./catalog-types";

export function ProductEditor({
  product,
  categories,
  mutate,
  pending,
}: {
  product: CatalogProduct;
  categories: CatalogCategory[];
  mutate: CatalogMutate;
  pending: boolean;
}) {
  const [editing, setEditing] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const saved = await mutate(
      `/api/catalog/products/${product.id}`,
      "PATCH",
      {
        ...data,
        categoryId: data.categoryId === product.categoryId
          ? undefined
          : data.categoryId || null,
      },
      "Product updated successfully.",
    );
    if (saved) setEditing(false);
  }

  async function archive() {
    if (!window.confirm(`Archive "${product.name}"? It will be removed from the active catalog.`)) return;
    await mutate(
      `/api/catalog/products/${product.id}`,
      "PATCH",
      { status: "ARCHIVED" },
      "Product archived successfully.",
    );
  }

  if (!editing) {
    return (
      <div className="catalog-product-actions">
        <button type="button" className="catalog-secondary" onClick={() => setEditing(true)}>
          Edit product
        </button>
        <button type="button" className="catalog-secondary" disabled={pending} onClick={archive}>
          Archive
        </button>
      </div>
    );
  }

  return (
    <form className="catalog-edit-form" onSubmit={save}>
      <label><span>Product name</span><input name="name" required minLength={2} maxLength={120} defaultValue={product.name} /></label>
      <label><span>Slug</span><input name="slug" required defaultValue={product.slug} /></label>
      <label>
        <span>Base price reference (NGN)</span>
        <input
          name="basePrice"
          required
          inputMode="decimal"
          defaultValue={product.basePrice}
        />
        <small className="catalog-help">Variant prices are managed separately and remain authoritative.</small>
      </label>
      <label><span>Description</span><textarea name="description" maxLength={1000} defaultValue={product.description ?? ""} /></label>
      <label>
        <span>Product type</span>
        <select name="type" defaultValue={product.type}>
          <option value="PHYSICAL">Physical</option>
          <option value="DIGITAL">Digital</option>
          <option value="SERVICE">Service</option>
        </select>
      </label>
      <label>
        <span>Category</span>
        <select name="categoryId" defaultValue={product.categoryId ?? ""}>
          <option value="">Uncategorized</option>
          {product.categoryId && !categories.some(({ id }) => id === product.categoryId) ? (
            <option value={product.categoryId} disabled>
              Archived: {product.category?.name || "Category"}
            </option>
          ) : null}
          {categories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
      </label>
      <label>
        <span>Status</span>
        <select name="status" defaultValue={product.status}>
          <option value="DRAFT">Draft</option>
          <option value="ACTIVE">Active</option>
        </select>
      </label>
      <div className="catalog-product-actions">
        <button type="submit" disabled={pending}>Save product</button>
        <button type="button" className="catalog-secondary" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </form>
  );
}
