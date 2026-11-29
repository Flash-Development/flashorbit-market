import { NextResponse } from "next/server";
import {
  deleteProductOption,
  updateProductOption,
} from "@/lib/catalog/service";
import {
  catalogError,
  getCatalogContext,
  parseCatalogBody,
} from "@/lib/catalog/api";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ productId: string; optionId: string }> },
) {
  const context = await getCatalogContext(request);
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const { productId, optionId } = await params;
    const body = await parseCatalogBody(request);
    if (
      (body.name !== undefined && typeof body.name !== "string") ||
      (body.position !== undefined &&
        (typeof body.position !== "number" || !Number.isInteger(body.position)))
    ) {
      return NextResponse.json({ error: "Invalid product option fields." }, { status: 400 });
    }
    const option = await updateProductOption(
      context.userId,
      context.workspace.id,
      productId,
      optionId,
      {
        name: typeof body.name === "string" ? body.name : undefined,
        position: typeof body.position === "number" ? body.position : undefined,
      },
    );
    return NextResponse.json(option);
  } catch (error) {
    return catalogError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ productId: string; optionId: string }> },
) {
  const context = await getCatalogContext(request);
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const { productId, optionId } = await params;
    const result = await deleteProductOption(
      context.userId,
      context.workspace.id,
      productId,
      optionId,
    );
    return NextResponse.json(result);
  } catch (error) {
    return catalogError(error);
  }
}
