export type StockStatus = "OUT_OF_STOCK" | "LOW_STOCK" | "HEALTHY";

export function getStockStatus(quantity: number, reorderPoint: number): StockStatus {
  if (quantity <= 0) return "OUT_OF_STOCK";
  if (quantity <= reorderPoint) return "LOW_STOCK";
  return "HEALTHY";
}
