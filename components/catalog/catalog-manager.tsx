"use client";

import { useState, type FormEvent } from "react";
import { ProductCard } from "@/components/catalog/product-card";
import type {
  CatalogData,
  CatalogMutate,
} from "@/components/catalog/catalog-types";

export function CatalogManager({
  initial,
  canManage,
}: {
  initial: CatalogData;
  canManage: boolean;
}) {
  const [catalog, setCatalog] = useState(initial);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);

  async function refresh() {
    const response = await fetch("/api/catalog", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Catalog refresh failed.");
    setCatalog(result as CatalogData);
  }

  const mutate: CatalogMutate = async (url, method, body, successMessage) => {
    setPending(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(url, {
        method,
        ...(body !== undefined
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Request failed.");
      await refresh();
      setNotice(successMessage || "Catalog updated successfully.");
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed.");
      return false;
    } finally {
      setPending(false);
    }
  };

  async function submitForm(
    event: FormEvent<HTMLFormElement>,
    url: string,
    successMessage: string,
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    const saved = await mutate(
      url,
      "POST",
      Object.fromEntries(new FormData(form)),
      successMessage,
    );
    if (saved) form.reset();
  }

  return (
    <div className="catalog-page">
      <div className="catalog-head">
        <div><span className="app-eyebrow">Catalog</span><h1>Products</h1></div>
        <span className="app-status">{catalog.products.length} products</span>
      </div>
      {error ? <p className="catalog-error" role="alert">{error}</p> : null}
      {notice ? <p className="catalog-success" role="status">{notice}</p> : null}
      {canManage ? (
        <div className="catalog-grid">
          <form
            className="catalog-panel"
            onSubmit={(event) => submitForm(event, "/api/catalog/categories", "Category created successfully.")}
          >
            <h2>New category</h2>
            <label><span>Name</span><input name="name" required minLength={2} maxLength={120} /></label>
            <label><span>Slug <small>optional</small></span><input name="slug" /></label>
            <button type="submit" disabled={pending}>Add category</button>
            {catalog.categories.length > 0 ? (
              <div className="catalog-category-list">
                {catalog.categories.map((category) => <span key={category.id}>{category.name}</span>)}
              </div>
            ) : null}
          </form>
          <form
            className="catalog-panel"
            onSubmit={(event) => submitForm(event, "/api/catalog/products", "Product created successfully.")}
          >
            <h2>New product</h2>
            <label><span>Name</span><input name="name" required minLength={2} maxLength={120} /></label>
            <label><span>Base price (NGN)</span><input name="basePrice" required inputMode="decimal" placeholder="0.00" /></label>
            <label>
              <span>Product type</span>
              <select name="type" defaultValue="PHYSICAL">
                <option value="PHYSICAL">Physical</option>
                <option value="DIGITAL">Digital</option>
                <option value="SERVICE">Service</option>
              </select>
            </label>
            <label><span>Category</span><select name="categoryId" defaultValue=""><option value="">Uncategorized</option>{catalog.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
            <button type="submit" disabled={pending}>Add product</button>
          </form>
        </div>
      ) : (
        <p className="catalog-read-only" role="status">
          You have read-only access. Contact a workspace administrator to make changes.
        </p>
      )}
      <section className="catalog-products" aria-label="Products">
        {catalog.products.length === 0 ? (
          <div className="catalog-empty">
            <h2>No products yet</h2>
            <p>{canManage
              ? "Add your first product to start the catalog."
              : "Ask a workspace administrator to add the first product."}</p>
          </div>
        ) : catalog.products.map((product) => (
          <ProductCard
            key={product.id}
            product={product}
            categories={catalog.categories}
            canManage={canManage}
            mutate={mutate}
            pending={pending}
          />
        ))}
      </section>
    </div>
  );
}
