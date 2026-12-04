import { NextResponse } from "next/server";
import { requireSupplyChainAccess } from "@/lib/auth";
import { loadLandedCosts } from "@/lib/db/landed-cost";
import { errorMessage } from "@/lib/errors";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  try {
    const denied = await requireSupplyChainAccess();
    if (denied) return denied;
    const products = await loadLandedCosts(createAdminClient());
    return NextResponse.json({ products });
  } catch (error) {
    const message = errorMessage(error);
    const missing =
      /does not exist|schema cache/i.test(message)
        ? `${message} Apply the landed cost migration before opening this page.`
        : message;
    return NextResponse.json({ error: missing }, { status: 500 });
  }
}
