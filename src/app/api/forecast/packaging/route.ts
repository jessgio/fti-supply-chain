import { NextResponse } from "next/server";
import { requireReadRole } from "@/lib/auth";
import { getCachedPackagingByProduct } from "@/lib/forecast/cache";
import { errorMessage } from "@/lib/errors";

export const maxDuration = 120;

export async function GET() {
  try {
    const denied = await requireReadRole();
    if (denied) return denied;

    const packagingByProduct = await getCachedPackagingByProduct()();
    return NextResponse.json({ packaging_by_product: packagingByProduct });
  } catch (error) {
    console.error("Forecast packaging failed:", error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
