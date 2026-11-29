"use client";

import { Fragment, useState, type FormEvent } from "react";
import { getStockStatus } from "@/lib/inventory/stock-status";

type Balance = {
  quantity: number;
  reservedQuantity: number;
  reorderPoint: number;
};

type Variant = {
  id: string;
  name: string;
  sku: string;
  product: { name: string };
  inventoryBalance: Balance | null;
};

type Movement = {
  id: string;
  type: string;
  delta: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string | null;
  createdAt: string;
};

type MovementHistory = {
  movements: Movement[];
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  retryCursor: string | null;
  error: string;
};

const emptyHistory: MovementHistory = {
  movements: [],
  nextCursor: null,
  loading: false,
  loadingMore: false,
  loaded: false,
  retryCursor: null,
  error: "",
};

const statusLabels = {
  OUT_OF_STOCK: "Out of stock",
  LOW_STOCK: "Low stock",
  HEALTHY: "Healthy",
} as const;

export function InventoryManager({
  initial,
  canManage,
}: {
  initial: Variant[];
  canManage: boolean;
}) {
  const [variants, setVariants] = useState(initial);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [stockFilter, setStockFilter] = useState<"ALL" | "LOW_STOCK" | "OUT_OF_STOCK">("ALL");
  const [expandedVariantId, setExpandedVariantId] = useState<string | null>(null);
  const [histories, setHistories] = useState<Record<string, MovementHistory>>({});

  const statusCounts = variants.reduce(
    (counts, variant) => {
      const status = getStockStatus(
        variant.inventoryBalance?.quantity ?? 0,
        variant.inventoryBalance?.reorderPoint ?? 0,
      );
      counts[status] += 1;
      return counts;
    },
    { HEALTHY: 0, LOW_STOCK: 0, OUT_OF_STOCK: 0 },
  );
  const visibleVariants = variants.filter((variant) => {
    if (stockFilter === "ALL") return true;
    return getStockStatus(
      variant.inventoryBalance?.quantity ?? 0,
      variant.inventoryBalance?.reorderPoint ?? 0,
    ) === stockFilter;
  });

  async function loadMovements(variantId: string, cursor?: string) {
    setHistories((current) => ({
      ...current,
      [variantId]: {
        ...(current[variantId] ?? emptyHistory),
        loading: !cursor,
        loadingMore: Boolean(cursor),
        retryCursor: cursor ?? null,
        error: "",
      },
    }));
    try {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const response = await fetch(`/api/inventory/${variantId}/movements${query}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Movement history could not be loaded.");
      if (
        !Array.isArray(result.movements) ||
        (result.nextCursor !== null && typeof result.nextCursor !== "string")
      ) {
        throw new Error("Movement history returned an invalid response.");
      }
      setHistories((current) => {
        const history = current[variantId] ?? emptyHistory;
        return {
          ...current,
          [variantId]: {
            ...history,
            movements: cursor
              ? [...history.movements, ...result.movements]
              : result.movements,
            nextCursor: result.nextCursor,
            loading: false,
            loadingMore: false,
            loaded: true,
            retryCursor: null,
            error: "",
          },
        };
      });
    } catch (caught) {
      setHistories((current) => {
        const history = current[variantId] ?? emptyHistory;
        return {
          ...current,
          [variantId]: {
            ...history,
            loading: false,
            loadingMore: false,
            error: caught instanceof Error
              ? caught.message
              : "Movement history could not be loaded.",
          },
        };
      });
    }
  }

  function toggleHistory(variantId: string) {
    if (expandedVariantId === variantId) {
      setExpandedVariantId(null);
      return;
    }
    setExpandedVariantId(variantId);
    const history = histories[variantId];
    if (!history?.loaded && !history?.loading) void loadMovements(variantId);
  }

  async function adjust(event: FormEvent<HTMLFormElement>, variantId: string) {
    event.preventDefault();
    setPending(true);
    setError("");
    setNotice("");
    try {
      const data = Object.fromEntries(new FormData(event.currentTarget));
      const response = await fetch(`/api/inventory/${variantId}/movements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          delta: Number(data.delta),
          reason: String(data.reason || ""),
          reorderPoint: data.reorderPoint
            ? Number(data.reorderPoint)
            : undefined,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Stock adjustment failed.");
      setVariants((current) => current.map((variant) => variant.id === variantId
        ? {
            ...variant,
            inventoryBalance: {
              quantity: result.quantity,
              reservedQuantity: result.reservedQuantity,
              reorderPoint: result.reorderPoint,
            },
          }
        : variant));
      setNotice(`Adjustment applied. ${result.quantity} units on hand.`);
      if (expandedVariantId === variantId || histories[variantId]?.loaded) {
        void loadMovements(variantId);
      }
      event.currentTarget.reset();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Stock adjustment failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="inventory-page">
      <div className="catalog-head">
        <div><span className="app-eyebrow">Stock</span><h1>Inventory</h1></div>
        <span className="app-status">{variants.length} variants</span>
      </div>
      {error ? <p className="catalog-error" role="alert">{error}</p> : null}
      {notice ? <p className="inventory-success" role="status">{notice}</p> : null}
      {!canManage ? (
        <p className="catalog-read-only" role="status">
          You have read-only access. Contact a workspace administrator to adjust stock.
        </p>
      ) : null}
      {variants.length > 0 ? (
        <div className="inventory-filters" role="group" aria-label="Filter inventory by stock health">
          <button
            type="button"
            className={stockFilter === "ALL" ? "inventory-filter-button is-active" : "inventory-filter-button"}
            aria-pressed={stockFilter === "ALL"}
            onClick={() => setStockFilter("ALL")}
          >
            All <span>{variants.length}</span>
          </button>
          <button
            type="button"
            className={stockFilter === "LOW_STOCK" ? "inventory-filter-button is-active" : "inventory-filter-button"}
            aria-pressed={stockFilter === "LOW_STOCK"}
            onClick={() => setStockFilter("LOW_STOCK")}
          >
            Low stock <span>{statusCounts.LOW_STOCK}</span>
          </button>
          <button
            type="button"
            className={stockFilter === "OUT_OF_STOCK" ? "inventory-filter-button is-active" : "inventory-filter-button"}
            aria-pressed={stockFilter === "OUT_OF_STOCK"}
            onClick={() => setStockFilter("OUT_OF_STOCK")}
          >
            Out of stock <span>{statusCounts.OUT_OF_STOCK}</span>
          </button>
        </div>
      ) : null}
      {variants.length === 0 ? (
        <div className="catalog-empty">
          <h2>No inventory variants yet</h2>
          <p>{canManage
            ? "Add a variant to a product to begin tracking stock."
            : "Ask a workspace administrator to add a product variant."}</p>
        </div>
      ) : (
        <div className="inventory-table" role="table" aria-label="Inventory balances">
          <div className="inventory-row inventory-row--head" role="row">
            <span role="columnheader">Product / variant</span>
            <span role="columnheader">On hand</span>
            <span role="columnheader">Reserved</span>
            <span role="columnheader">Reorder at</span>
            <span role="columnheader">{canManage ? "Adjust" : "Access"}</span>
          </div>
          {visibleVariants.length === 0 ? (
            <div className="inventory-row inventory-filter-empty" role="row">
              <span role="cell">No variants match this stock-health filter.</span>
            </div>
          ) : visibleVariants.map((variant) => {
            const quantity = variant.inventoryBalance?.quantity ?? 0;
            const reorderPoint = variant.inventoryBalance?.reorderPoint ?? 0;
            const status = getStockStatus(quantity, reorderPoint);
            const history = histories[variant.id] ?? emptyHistory;
            const historyId = `inventory-history-${variant.id}`;
            return (
              <Fragment key={variant.id}>
                <div className={`inventory-row${canManage ? "" : " inventory-row--read-only"}`} role="row">
                  <div role="cell"><strong>{variant.product.name}</strong><small>{variant.name} · {variant.sku}</small></div>
                  <div className="inventory-value" role="cell">
                    <span className="inventory-mobile-label">On hand</span>
                    <strong>{quantity}</strong>
                    <span className={`inventory-stock-status inventory-stock-status--${status.toLowerCase().replace(/_/g, "-")}`}>
                      {statusLabels[status]}
                    </span>
                  </div>
                  <div className="inventory-value" role="cell">
                    <span className="inventory-mobile-label">Reserved</span>
                    <span>{variant.inventoryBalance?.reservedQuantity ?? 0}</span>
                  </div>
                  <div className="inventory-value" role="cell">
                    <span className="inventory-mobile-label">Reorder at</span>
                    <span>{reorderPoint}</span>
                  </div>
                  <div className="inventory-actions" role="cell">
                    {canManage ? (
                      <form onSubmit={(event) => adjust(event, variant.id)}>
                        <input name="delta" type="number" step="1" required aria-label={`Quantity change for ${variant.name}`} />
                        <input name="reason" maxLength={500} placeholder="Reason" aria-label={`Reason for ${variant.name}`} />
                        <input name="reorderPoint" type="number" min="0" step="1" placeholder="Reorder" aria-label={`Reorder point for ${variant.name}`} />
                        <button type="submit" disabled={pending}>Apply</button>
                      </form>
                    ) : <span>Read only</span>}
                    <button
                      type="button"
                      className="inventory-history-toggle"
                      aria-expanded={expandedVariantId === variant.id}
                      aria-controls={historyId}
                      onClick={() => toggleHistory(variant.id)}
                    >
                      {expandedVariantId === variant.id ? "Hide history" : "View history"}
                    </button>
                  </div>
                </div>
                {expandedVariantId === variant.id ? (
                  <div className="inventory-row inventory-history-row" role="row">
                    <section
                      className="inventory-history-panel"
                      id={historyId}
                      role="cell"
                      aria-label={`Movement history for ${variant.product.name}, ${variant.name}`}
                    >
                      <div className="inventory-history-heading">
                        <h2>Stock movement history</h2>
                        <p>{variant.product.name} · {variant.name}</p>
                      </div>
                      {history.loading ? <p role="status">Loading movement history...</p> : null}
                      {history.error ? (
                        <div className="inventory-history-error" role="alert">
                          <span>{history.error}</span>
                          <button
                            type="button"
                            onClick={() => void loadMovements(variant.id, history.retryCursor ?? undefined)}
                            disabled={history.loading || history.loadingMore}
                          >
                            Retry
                          </button>
                        </div>
                      ) : null}
                      {!history.loading && history.loaded && history.movements.length === 0 ? (
                        <p className="inventory-history-empty">No stock movements yet.</p>
                      ) : null}
                      {history.movements.length > 0 ? (
                        <ol className="inventory-history-list">
                          {history.movements.map((movement) => (
                            <li className="inventory-history-item" key={movement.id}>
                              <div>
                                <strong>{movement.type.replace(/_/g, " ")}</strong>
                                <time dateTime={movement.createdAt}>
                                  {new Date(movement.createdAt).toLocaleString()}
                                </time>
                              </div>
                              <span className={movement.delta < 0 ? "inventory-delta inventory-delta--negative" : "inventory-delta"}>
                                {movement.delta > 0 ? "+" : ""}{movement.delta}
                              </span>
                              <span>{movement.quantityBefore} -&gt; {movement.quantityAfter} on hand</span>
                              <p>{movement.reason || "No reason recorded"}</p>
                            </li>
                          ))}
                        </ol>
                      ) : null}
                      {history.nextCursor ? (
                        <button
                          type="button"
                          className="inventory-load-more"
                          onClick={() => void loadMovements(variant.id, history.nextCursor ?? undefined)}
                          disabled={history.loadingMore}
                        >
                          {history.loadingMore ? "Loading..." : "Load more movements"}
                        </button>
                      ) : null}
                    </section>
                  </div>
                ) : null}
              </Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
