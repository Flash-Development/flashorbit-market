export type ReportingPreset = "today" | "7d" | "30d" | "90d";

export type ReportingStatus =
  | "all"
  | "out_of_stock"
  | "low_stock"
  | "healthy";

export type StockStatus =
  | "OUT_OF_STOCK"
  | "LOW_STOCK"
  | "HEALTHY"
  | "MISSING_BALANCE";

export type ReportingPeriod = {
  preset: ReportingPreset;
  timezone: string;
  timezoneFallback: boolean;
  from: Date;
  toExclusive: Date;
  dates: string[];
};

export type MissingBalanceItem = {
  variantId: string;
  productId: string;
  productName: string;
  variantName: string;
  sku: string;
};

export type CatalogReportingSnapshot = {
  activeProducts: number;
  draftProducts: number;
  archivedProducts: number;
  activeVariants: number;
  draftVariants: number;
  archivedVariants: number;
  byType: {
    physical: number;
    digital: number;
    service: number;
  };
};

export type InventoryReportingSnapshot = {
  trackedVariants: number;
  totalInventoryUnits: number;
  outOfStockVariants: number;
  lowStockVariants: number;
  healthyVariants: number;
  missingBalanceVariants: number;
};

export type ReportingOverview = {
  catalog: CatalogReportingSnapshot;
  inventory: InventoryReportingSnapshot;
  missingBalanceItems: MissingBalanceItem[];
  timezone: string;
  timezoneFallback: boolean;
};

export type InventoryReportingItem = {
  variantId: string;
  productId: string;
  productName: string;
  variantName: string;
  sku: string;
  quantity: number;
  reservedQuantity: number;
  reorderPoint: number;
  status: Exclude<StockStatus, "MISSING_BALANCE">;
};

export type InventoryReportingPage = {
  items: InventoryReportingItem[];
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
  summary: {
    matchedVariants: number;
    totalInventoryUnits: number;
  };
  integrity: {
    missingBalanceVariants: number;
    missingBalanceItems: MissingBalanceItem[];
  };
};

export type MovementType = "INITIAL" | "INBOUND" | "OUTBOUND" | "ADJUSTMENT";

export type MovementSummary = {
  movementCount: number;
  quantityAdded: number;
  quantityRemoved: number;
  netQuantityChange: number;
  initialMovementCount: number;
  initialQuantityAdded: number;
};

export type MovementTypeSummary = {
  type: MovementType;
  movementCount: number;
  quantityAdded: number;
  quantityRemoved: number;
  netQuantityChange: number;
};

export type DailyMovementSummary = {
  date: string;
  movementCount: number;
  quantityAdded: number;
  quantityRemoved: number;
  netQuantityChange: number;
};

export type MovementReportingPage = {
  period: {
    preset: ReportingPreset;
    timezone: string;
    timezoneFallback: boolean;
    from: string;
    toExclusive: string;
  };
  summary: MovementSummary;
  byType: MovementTypeSummary[];
  daily: DailyMovementSummary[];
};
