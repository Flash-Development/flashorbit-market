import { NextResponse } from "next/server";
import { updateVariant } from "@/lib/catalog/service";
import {
  catalogError,
  getCatalogContext,
  parseCatalogBody,
} from "@/lib/catalog/api";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ productId: string; variantId: string }> },
) {
  const context = await getCatalogContext(request);
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const { productId, variantId } = await params;
    const body = await parseCatalogBody(request);
    if (
      (body.name !== undefined && typeof body.name !== "string") ||
      (body.sku !== undefined && typeof body.sku !== "string") ||
      (body.price !== undefined &&
        typeof body.price !== "string" &&
        typeof body.price !== "number")
    ) {
      return NextResponse.json({ error: "Invalid variant fields." }, { status: 400 });
    }
    let optionValues: Record<string, string> | undefined;
    if (body.optionValues !== undefined) {
      if (
        typeof body.optionValues !== "object" ||
        body.optionValues === null ||
        Array.isArray(body.optionValues) ||
        !Object.values(body.optionValues).every((value) => typeof value === "string")
      ) {
        return NextResponse.json(
          { error: "Variant option values must be an object of strings." },
          { status: 400 },
        );
      }
      optionValues = body.optionValues as Record<string, string>;
    }
    const variant = await updateVariant(
      context.userId,
      context.workspace.id,
      productId,
      variantId,
      {
        name: typeof body.name === "string" ? body.name : undefined,
        sku: typeof body.sku === "string" ? body.sku : undefined,
        price: typeof body.price === "string" || typeof body.price === "number"
          ? body.price
          : undefined,
        optionValues,
      },
    );
    return NextResponse.json({
      ...variant,
      price: variant.price.toString(),
    });
  } catch (error) {
    return catalogError(error);
  }
}
