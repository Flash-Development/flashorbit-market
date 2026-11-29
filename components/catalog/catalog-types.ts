import type { ProductType } from "@/lib/catalog/types";

export type CatalogCategory = {
  id: string;
  name: string;
  slug: string;
  status: string;
};

export type CatalogOption = {
  id: string;
  name: string;
  position: number;
};

export type CatalogVariantOptionValue = {
  id: string;
  optionId: string;
  value: string;
  option: CatalogOption;
};

export type CatalogVariant = {
  id: string;
  name: string;
  sku: string;
  price: string;
  status: string;
  isDefault: boolean | null;
  optionValues: CatalogVariantOptionValue[];
};

export type CatalogProduct = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  basePrice: string;
  type: ProductType;
  status: string;
  categoryId: string | null;
  category: CatalogCategory | null;
  options: CatalogOption[];
  variants: CatalogVariant[];
};

export type CatalogData = {
  categories: CatalogCategory[];
  products: CatalogProduct[];
};

export type CatalogMutate = (
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
  successMessage?: string,
) => Promise<boolean>;
