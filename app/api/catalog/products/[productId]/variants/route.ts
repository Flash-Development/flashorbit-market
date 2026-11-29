import { NextResponse } from "next/server";
import { createVariant } from "@/lib/catalog/service";
import {
  catalogError,
  getCatalogContext,
  parseCatalogBody,
} from "@/lib/catalog/api";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ productId: string }> },
) {
  const context = await getCatalogContext(request);
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const { productId } = await params;
    const body = await parseCatalogBody(request) as Record<string, unknown>;
    if (
      typeof body.name !== "string" ||
      typeof body.sku !== "string" ||
      (typeof body.price !== "string" && typeof body.price !== "number")
    ) {
      return NextResponse.json(
        { error: "Variant name, SKU and price are required." },
        { status: 400 },
      );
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
    const variant = await createVariant(
      context.userId,
      context.workspace.id,
      productId,
      { name: body.name, sku: body.sku, price: body.price, optionValues },
    );
    return NextResponse.json({
      ...variant,
      price: variant.price.toString(),
    }, { status: 201 });
  } catch (error) {
    return catalogError(error);
  }
}
