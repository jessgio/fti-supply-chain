import { revalidateTag, unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  DAYS_PER_MONTH,
  DEFAULT_LEAD_TIME_MONTHS,
  DEFAULT_SAFETY_STOCK_MONTHS,
  DEFAULT_TARGET_STOCK_MONTHS,
} from "@/lib/forecast/demand";
import { loadNpdStockSkus } from "@/lib/forecast/npd-stock";
import { loadPackagingByProduct } from "@/lib/forecast/packaging-by-product";
import {
  loadRestockRecommendations,
  loadRestockRecommendationsUncached,
  type ForecastParams,
} from "@/lib/forecast/service";
import type { NpdStockRow, ProductLinkedPackagingRow } from "@/types/database";

export const FORECAST_CACHE_TAG = "forecast";
const REVALIDATE_SECONDS = 600;

function paramsCacheKey(params: ForecastParams): string {
  return JSON.stringify({
    leadTimeDays: params.leadTimeDays ?? null,
    safetyStockMonths: params.safetyStockMonths ?? null,
    targetStockMonths: params.targetStockMonths ?? null,
    historyDays: params.historyDays ?? null,
    ewmaDays: params.ewmaDays ?? null,
  });
}

export function invalidateForecastCache(): void {
  revalidateTag(FORECAST_CACHE_TAG, { expire: 0 });
}

export function getCachedRestockRecommendations(params: ForecastParams = {}) {
  const key = paramsCacheKey(params);
  return unstable_cache(
    async () => {
      const supabase = createAdminClient();
      return loadRestockRecommendationsUncached(supabase, params);
    },
    ["restock-recommendations", key],
    { revalidate: REVALIDATE_SECONDS, tags: [FORECAST_CACHE_TAG] },
  );
}

/** NPD rows are independent of forecast parameters and share the forecast cache tag. */
export function getCachedNpdStockSkus() {
  return unstable_cache(
    async (): Promise<NpdStockRow[]> => {
      const supabase = createAdminClient();
      return loadNpdStockSkus(supabase);
    },
    ["npd-stock-skus"],
    { revalidate: REVALIDATE_SECONDS, tags: [FORECAST_CACHE_TAG] },
  );
}

/**
 * Packaging rows are only needed when an inventory row is expanded or exported.
 * They stay off the forecast response so the table can paint first.
 */
export function getCachedPackagingByProduct() {
  return unstable_cache(
    async (): Promise<Record<string, ProductLinkedPackagingRow[]>> => {
      const supabase = createAdminClient();
      // Same defaults as GET /api/forecast so this reuses that cache entry.
      const { recommendations } = await loadRestockRecommendations(supabase, {
        leadTimeDays: DEFAULT_LEAD_TIME_MONTHS * DAYS_PER_MONTH,
        safetyStockMonths: DEFAULT_SAFETY_STOCK_MONTHS,
        targetStockMonths: DEFAULT_TARGET_STOCK_MONTHS,
        historyDays: 90,
        ewmaDays: 30,
      });
      return loadPackagingByProduct(supabase, recommendations);
    },
    ["packaging-by-product"],
    { revalidate: REVALIDATE_SECONDS, tags: [FORECAST_CACHE_TAG] },
  );
}
