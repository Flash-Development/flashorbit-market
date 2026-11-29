import { NextResponse } from "next/server";
import { createProductOption } from "@/lib/catalog/service";
import {
  catalogError,
  getCatalogContext,
  parseCatalogBody,
} from "@/lib/catalog/api";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
    const body = await parseCatalogBody(request);
    if (typeof body.name !== "string" || !Array.isArray(body.values)) {
      return NextResponse.json(
        { error: "Option name and variant values are required." },
        { status: 400 },
      );
    }
    const values: { variantId: string; value: string }[] = [];
    for (const assignment of body.values) {
      if (
        !isRecord(assignment) ||
        typeof assignment.variantId !== "string" ||
        typeof assignment.value !== "string"
      ) {
        return NextResponse.json(
          { error: "Each option value must include a variant and value." },
          { status: 400 },
        );
      }
      values.push({ variantId: assignment.variantId, value: assignment.value });
    }
    const option = await createProductOption(
      context.userId,
      context.workspace.id,
      productId,
      { name: body.name, values },
    );
    return NextResponse.json(option, { status: 201 });
  } catch (error) {
    return catalogError(error);
  }
}
