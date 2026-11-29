# Phase 3, Slice 4.0 — Analytics and Reporting Specification

Status: APPROVED IN PRINCIPLE; final specification closed pending review.

No implementation work is authorized by this document. Slice 4.1 requires
separate approval.

## Scope boundary

Slice 4 is read-only analytics and reporting derived from existing catalog,
inventory, and append-only stock movement records.

Included:

- Workspace-scoped dashboard overview metrics
- Active, draft, and archived catalog counts
- Physical, digital, and service product counts
- Variant-level stock-health counts
- Low-stock and out-of-stock inventory reports
- Workspace-local reporting periods
- Movement counts and quantity summaries
- Zero-filled movement trend buckets
- Loading, empty, error, retry, and responsive dashboard states

Explicitly excluded:

- Orders, checkout, payments, reservations, fulfillment, transfers, purchase
  orders, accounting, revenue, profit, billing, and quotas
- New inventory mutations or stock behaviors
- New reporting event collection or snapshot tables
- Historical stock reconstruction from periods before movement records existed
- Custom date ranges
- Period-comparison metrics unless supported by the first implementation

## Canonical metric definitions

All queries must include `workspaceId` and an active workspace/member boundary.

### Current-state catalog metrics

Current-state metrics describe the catalog now:

- `activeProducts`: active products in the workspace
- `draftProducts`: draft products in the workspace
- `archivedProducts`: archived products, reported explicitly
- `activeVariants`: active variants belonging to active products
- `draftVariants`: draft variants
- `archivedVariants`: archived variants, reported explicitly
- `physicalProducts`: active physical products
- `digitalProducts`: active digital products
- `serviceProducts`: active service products

Archived products and their variants are excluded from operational catalog
totals and stock-health calculations. Archived counts remain available as
separate audit/visibility counts.

Active variants are counted only when their parent product is active. Active
variants belonging to archived, draft, or unknown parent states must not inflate
operational totals.

### Active physical variants missing a balance

The reporting service must identify active physical variants that have no
`InventoryBalance` rather than silently excluding them.

The overview response must include:

- `missingBalanceVariants`: count of active, non-archived physical variants
  missing an inventory balance
- `missingBalanceItems`: optionally a bounded diagnostic list containing
  `variantId`, `productId`, `productName`, `variantName`, and `sku`

A variant missing a balance is not treated as healthy, low stock, or
out-of-stock for the stock-health distribution unless it is also explicitly
reported in `missingBalanceVariants`. This avoids converting a data-integrity
gap into a real stock state.

This report is diagnostic and read-only. It must not create an inventory
balance, create a movement, or imply that one unit is available.

Confirmed repository condition: an active physical variant can exist without
an `InventoryBalance`. The relation is optional (`InventoryBalance.variantId`
is unique but there is no product-variant-to-balance required invariant), and
inventory creation occurs only through an adjustment or direct balance creation.
Therefore this is a real, expected-to-be-detectable integrity state and must not
be silently interpreted as quantity zero.

### Variant-level inventory metrics

Only active physical variants with an inventory balance participate in
stock-health calculations:

- `trackedVariants`: count of active physical variants with a balance
- `totalInventoryUnits`: sum of `quantity` across tracked variants
- `outOfStockVariants`: quantity is exactly zero
- `lowStockVariants`: quantity is greater than zero and less than or equal to
  `reorderPoint`
- `healthyVariants`: quantity is greater than `reorderPoint`

The inventory distribution is variant-level, not product-level. A product-level
view must state the number of affected variants rather than presenting variant
counts as product counts.

Reserved quantity is displayed where available but is not included in
`totalInventoryUnits`. Total inventory means the sum of unreserved
`InventoryBalance.quantity` values.

## Reporting periods

Reporting periods use the workspace `timezone` field, with `Africa/Lagos` as
the existing default. The workspace timezone governs calendar-day boundaries;
the browser timezone and server timezone must not.

Only these presets are in scope:

- `today`: the workspace-local calendar day containing the current workspace
  local date
- `7d`: today plus the previous 6 workspace-local calendar days
- `30d`: today plus the previous 29 workspace-local calendar days
- `90d`: today plus the previous 89 workspace-local calendar days

Convert both boundaries to UTC for Prisma/PostgreSQL queries:

- Start boundary: local midnight, inclusive
- End boundary: local midnight after the final included day, exclusive
- Representation: half-open `[startUtc, endUtc)`

Examples:

| Period | Included local dates | Query |
|---|---|---|
| Today | `D` | `[D 00:00, D+1 00:00)` |
| 7d | `D-6` through `D` | `[D-6 00:00, D+1 00:00)` |
| 30d | `D-29` through `D` | `[D-29 00:00, D+1 00:00)` |
| 90d | `D-89` through `D` | `[D-89 00:00, D+1 00:00)` |

No custom date range parameter is included in the initial API contract.

If a workspace timezone is invalid or cannot be represented, reporting must
use `UTC` as the documented fallback. The response must make that fallback
observable by setting `timezone = "UTC"` and `timezoneFallback = true` in
period-bearing responses. The overview may expose `timezoneFallback` alongside
the resolved timezone. This must not silently replace or persist the workspace
setting.

## Current state versus historical movement metrics

The overview is a current-state response:

- Catalog counts describe current products and variants
- Stock-health counts describe current balances
- Missing-balance diagnostics describe the current integrity state

Movement metrics are historical activity metrics:

- They include only movements within the selected workspace-local period
- They do not reconstruct prior inventory quantities
- They must not be presented as current stock balances or financial results
- A movement period with no records is a period with zero activity, not
  evidence that historical opening stock existed

## Movement metric definitions

For every movement record in the selected workspace and period:

- `movementCount`: number of movement records
- `quantityAdded`: sum of positive `delta` values
- `quantityRemoved`: absolute sum of negative `delta` values
- `netQuantityChange`: sum of all `delta` values

For `INITIAL` movements:

- Their positive `delta` may contribute to `quantityAdded`
- Their movement count and quantity may also be reported separately as
  `initialMovementCount` and `initialQuantityAdded`
- They must not be grouped only as ordinary adjustments
- The separate breakdown must distinguish `INITIAL` from `ADJUSTMENT`,
  `INBOUND`, and `OUTBOUND`

For all movement types:

- `INBOUND` is a positive activity category
- `OUTBOUND` is a negative activity category
- `ADJUSTMENT` may be positive or negative
- `INITIAL` may be positive and records the starting balance

## Archived movement handling

Operational movement reports exclude movements whose parent product or variant
is archived. Movement records that point to non-operational variants must not
produce active stock-health or movement totals.

If a variant or parent product is archived after movement activity occurred,
that historical movement remains append-only and auditable but is excluded from
operational movement reports.

The API may expose explicit archived movement counts only behind a clearly
separate historical/audit section; this is deferred unless required during
reporting implementation review.

## API contracts

### `GET /api/reporting/overview`

No period parameter is required.

```json
{
  "catalog": {
    "activeProducts": 0,
    "draftProducts": 0,
    "archivedProducts": 0,
    "activeVariants": 0,
    "draftVariants": 0,
    "archivedVariants": 0,
    "byType": {
      "physical": 0,
      "digital": 0,
      "service": 0
    }
  },
  "inventory": {
    "trackedVariants": 0,
    "totalInventoryUnits": 0,
    "outOfStockVariants": 0,
    "lowStockVariants": 0,
    "healthyVariants": 0,
    "missingBalanceVariants": 0
  },
  "missingBalanceItems": [],
  "timezone": "Africa/Lagos",
  "timezoneFallback": false
}
```

Missing-balance diagnostics are limited to a deterministic bounded sample.
The count remains an exact workspace-wide count.

### `GET /api/reporting/inventory`

Supported query parameters:

- `status=all|out_of_stock|low_stock|healthy`
- `limit` with a positive integer default and server-defined maximum
- `cursor` as an opaque, workspace-scoped cursor

No custom date range parameter is accepted.

Stable sorting:

1. Product name ascending
2. Variant name ascending
3. Variant ID ascending

Cursor pagination must be scoped to the same workspace, status filter, and sort
order. A cursor from another workspace or filter must be rejected, not applied
silently.

```json
{
  "items": [
    {
      "variantId": "variant-id",
      "productId": "product-id",
      "productName": "Product",
      "variantName": "Variant",
      "sku": "SKU",
      "quantity": 0,
      "reservedQuantity": 0,
      "reorderPoint": 0,
      "status": "OUT_OF_STOCK"
    }
  ],
  "limit": 50,
  "nextCursor": "opaque-cursor-or-null",
  "hasMore": false,
  "summary": {
    "matchedVariants": 0,
    "totalInventoryUnits": 0
  },
  "integrity": {
    "missingBalanceVariants": 0,
    "missingBalanceItems": []
  }
}
```

`summary.matchedVariants` and `summary.totalInventoryUnits` represent every
matching record across the full result set, not only the current page.
Missing-balance variants are not accepted by the inventory status filter.
They are reported only through `integrity.missingBalanceVariants` and a bounded
`integrity.missingBalanceItems` diagnostic in the inventory response, never as
an all/low/healthy/out-of-stock item. The diagnostic items contain variant and
product identity and must not invent quantity or reorder-point values.

### `GET /api/reporting/movements`

Supported query parameters:

- `period=today|7d|30d|90d`

No custom date range parameter is accepted.

```json
{
  "period": {
    "preset": "7d",
    "timezone": "Africa/Lagos",
    "timezoneFallback": false,
    "from": "ISO-8601",
    "toExclusive": "ISO-8601"
  },
  "summary": {
    "movementCount": 0,
    "quantityAdded": 0,
    "quantityRemoved": 0,
    "netQuantityChange": 0,
    "initialMovementCount": 0,
    "initialQuantityAdded": 0
  },
  "byType": [
    {
      "type": "INITIAL",
      "movementCount": 0,
      "quantityAdded": 0,
      "quantityRemoved": 0,
      "netQuantityChange": 0
    }
  ],
  "daily": [
    {
      "date": "2026-11-29",
      "movementCount": 0,
      "quantityAdded": 0,
      "quantityRemoved": 0,
      "netQuantityChange": 0
    }
  ]
}
```

`daily` must contain one bucket for every calendar day in the selected period,
including days with no movements. Buckets use workspace-local ISO calendar
dates, sorted oldest to newest.

The period excludes movements exactly at `toExclusive` and includes movements
at or after `from`.

## UI architecture

The dashboard should communicate:

- Current catalog and inventory state
- Stock-health distribution
- Missing inventory-balance diagnostics
- Paginated inventory attention reports
- Historical movement summary cards
- Movement trend chart with zero-filled buckets
- Movement breakdown by type
- Workspace timezone and selected period

Implementation must include loading, empty, error, retry, stale-workspace,
readonly, and mobile states.

Recharts may be used for the chart surfaces, but no chart library, animation
library, or additional dependency is required by this specification.

## Authorization and tenant isolation

Reporting routes must use `requireAuthenticatedUser`, the existing active
workspace resolver, and the existing role/capability matrix. The active
workspace must be resolved from the authenticated user's selected workspace,
falling back according to existing workspace-selection behavior.

- Every catalog, inventory, and movement query must include the active
  `workspaceId`.
- Catalog and inventory overview access requires `catalog:read` or
  `inventory:read`, as appropriate. The full overview may require both
  capabilities.
- Movement reporting requires `inventory:read`.
- Owner, Admin, Manager, and Staff receive reporting read access under the
  existing permission matrix.
- No reporting mutation capability or new role is introduced.
- Suspended users and inactive memberships must be rejected.
- Suspended or deleted workspaces must not resolve as active.
- Stale workspace selections must follow the existing fallback/remediation
  behavior and must not query the stale tenant.
- Workspace switching must cause a fresh workspace-scoped request or a
  workspace-keyed client cache entry.

Reporting is read-only and must not add a privileged shared cache. If caching
is introduced later, cache keys must include workspace ID, member/session
scope, report type, status/filter, period, and resolved timezone. Public,
cross-workspace, or user-independent caching is prohibited.

## Test cases

Required tests for Slice 4.1 and later gates:

1. Active, draft, and archived product counts are consistent.
2. Active variants of active, draft, and archived products are classified
   consistently.
3. Archived products and variants are excluded from operational totals.
4. Active physical variants missing balances are counted exactly and surfaced
   as integrity diagnostics.
5. Missing balances are not silently converted to zero stock.
6. Variant stock-health boundaries match zero, low, and healthy definitions.
7. Total inventory units equal the sum of tracked balances.
8. Today uses workspace-local midnight through the next local midnight.
9. 7d includes today and the previous six local calendar days.
10. 30d includes today and the previous 29 local calendar days.
11. 90d includes today and the previous 89 local calendar days.
12. Period boundaries are converted to UTC and use `[start, end)`.
13. DST and non-hour-offset workspace timezones do not introduce incorrect
    buckets.
14. Invalid or absent workspace timezone handling does not silently fall back.
15. Movement quantity added, removed, net change, and count reconcile.
16. `INITIAL` movements contribute to quantity-added but remain separately
    identified.
17. The movement breakdown distinguishes all movement types.
18. Daily movement buckets are zero-filled for every selected calendar day.
19. Archived parent products and variants do not contribute to operational
    movement reports.
20. Inventory cursor pagination is stable under concurrent product/variant
    updates.
21. Summary totals span all matching records rather than the current page.
22. Cross-workspace cursors and mismatched status filters are rejected.
23. Cursor limit validation rejects zero, negative, oversized, and malformed
    input.
24. Cross-tenant inventory and movement records are inaccessible.
25. Suspended users, inactive memberships, and stale workspace selections are
    denied.

## Confirmed repository findings

- Prisma 7 and PostgreSQL provide catalog, variant, inventory balance,
  append-only inventory movement, workspace, membership, and workspace timezone
  models.
- Movement types in the current schema are `INITIAL`, `INBOUND`, `OUTBOUND`,
  and `ADJUSTMENT`.
- Workspace timezone has an existing `Africa/Lagos` default.
- Existing movement and inventory services enforce active membership and
  workspace capability boundaries.
- Existing movement history uses stable workspace/variant scoping and cursor
  conventions that may inform reporting pagination.
- The dashboard currently loads catalog and inventory data server-side and uses
  Recharts-compatible chart patterns.
- A balance is optional on an active physical variant, so missing balances are
  possible and require explicit integrity reporting.

## Risks and open decisions

- Missing-balance diagnostics require a bounded deterministic sample; exact
  count and diagnostic sample size should remain consistent.
- Very long reporting periods may increase aggregation volume; Prisma aggregate
  queries must remain server-side and indexed where practical.
- Workspace timezone settings can change; period results should use the
  timezone resolved for the current request and identify fallback usage.
- Existing movement records do not establish historical stock snapshots.
- Cursor pagination for inventory reporting requires stable composite sorting
  and workspace/filter-scoped opaque cursor encoding.
- No remaining decision would materially alter Slice 4.1 scope.

## Implementation gates

- 4.1: Read-only reporting service foundations
- 4.2: Protected reporting API routes and cursor contracts
- 4.3: Dashboard cards, inventory report, charts, and movement report
- 4.4: Full QA, security review, responsive verification, and acceptance

Slice 4.0 closes only after this specification is reviewed and accepted.
Slice 4.1 remains unapproved until separately authorized.
