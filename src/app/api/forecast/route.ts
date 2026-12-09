import { NextResponse } from "next/server";
import { requireReadRole } from "@/lib/auth";
import {
  DAYS_PER_MONTH,
  DEFAULT_LEAD_TIME_MONTHS,
  DEFAULT_SAFETY_STOCK_MONTHS,
  DEFAULT_TARGET_STOCK_MONTHS,
} from "@/lib/forecast/demand";
import { loadNpdStockSkus } from "@/lib/forecast/npd-stock";
import { loadPackagingByProduct } from "@/lib/forecast/packaging-by-product";
import { loadRestockRecommendations } from "@/lib/forecast/service";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorMessage } from "@/lib/errors";

export const maxDuration = 120;

export async function GET(request: Request) {
  try {
    const denied = await requireReadRole();
    if (denied) return denied;

    const { searchParams } = new URL(request.url);
    const leadTimeDays = Number(
      searchParams.get("lead_time_days") ??
        DEFAULT_LEAD_TIME_MONTHS * DAYS_PER_MONTH,
    );
    const safetyStockMonths = Number(
      searchParams.get("safety_stock_months") ?? DEFAULT_SAFETY_STOCK_MONTHS,
    );
    const targetStockMonths = Number(
      searchParams.get("target_stock_months") ?? DEFAULT_TARGET_STOCK_MONTHS,
    );
    const historyDays = Number(searchParams.get("history_days") ?? 90);
    const ewmaDays = Number(searchParams.get("ewma_days") ?? 30);

    const supabase = createAdminClient();
    // NPD stock does not depend on the restock plan, so start it while the
    // forecast query is in flight. Swallow a late rejection if the forecast
    // fails first, so it does not surface as an unhandled promise.
    const npdPromise = loadNpdStockSkus(supabase);
    const { recommendations, skuCount } = await loadRestockRecommendations(
      supabase,
      {
        leadTimeDays,
        safetyStockMonths,
        targetStockMonths,
        historyDays,
        ewmaDays,
      },
    ).catch((error: unknown) => {
      void npdPromise.catch(() => {});
      throw error;
    });

    const [npdSkus, packagingByProduct] = await Promise.all([
      npdPromise,
      loadPackagingByProduct(supabase, recommendations),
    ]);

    return NextResponse.json({
      recommendations,
      sku_count: skuCount,
      npd_skus: npdSkus,
      packaging_by_product: packagingByProduct,
    });
  } catch (error) {
    console.error("Forecast failed:", error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
