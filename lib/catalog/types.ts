export type ProductType = "PHYSICAL" | "DIGITAL" | "SERVICE";

export function isProductType(value: unknown): value is ProductType {
  return value === "PHYSICAL" || value === "DIGITAL" || value === "SERVICE";
}
